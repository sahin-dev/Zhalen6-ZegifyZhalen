import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { FirebaseMessagingProvider } from '../../common/providers/firebase-messaging.provider';
import { PrismaService } from '../../prisma/prisma.service';
import { createHmac, timingSafeEqual } from 'crypto';
import { StripeAccountRemovalService } from '../stripe-config/stripe-account-removal.service';
import { StripeClientService } from '../stripe-config/stripe-client.service';
import {
  ReviewSellerDto,
  UpsertBusinessProfileDto,
} from './dto/upsert-business-profile.dto';

@Injectable()
export class SellerService {
  private static readonly ONBOARDING_STATE_TTL_MS = 30 * 60 * 1000;
  constructor(
    private readonly prisma: PrismaService,
    private readonly stripeClients: StripeClientService,
    private readonly stripeRemovals: StripeAccountRemovalService,
    @Optional()
    private readonly firebaseMessaging?: FirebaseMessagingProvider,
  ) {}

  async getBusinessProfile(sellerId: string) {
    const profile = await this.prisma.businessProfile.findUnique({
      where: { seller_id: sellerId },
      include: {
        seller: { select: { id: true, full_name: true, email: true } },
      },
    });
    const documents = await this.prisma.sellerDocument.findMany({
      where: { seller_id: sellerId },
      orderBy: { createdAt: 'desc' },
    });
    return { profile, documents };
  }

  async stripeStatus(sellerId: string) {
    const seller = await this.prisma.user.findUnique({
      where: { id: sellerId },
      select: { stripe_account_id: true, stripe_config_id: true },
    });
    if (!seller?.stripe_account_id) {
      const removed = await this.prisma.stripeAccountRemoval.count({
        where: { seller_id: sellerId },
      });
      return {
        connected: false,
        account_id: null,
        requires_reconnect: removed > 0,
      };
    }
    const { config, stripe } = await this.stripeClients.getActive();
    if (this.stripeClients.resolveId(seller.stripe_config_id) !== config.id) {
      // Created under a previous platform: unusable until the seller onboards
      // again, which also pays out and disconnects the old account.
      return {
        connected: false,
        account_id: seller.stripe_account_id,
        requires_reconnect: true,
        details_submitted: false,
        charges_enabled: false,
        payouts_enabled: false,
      };
    }
    const account = await stripe.accounts.retrieve(seller.stripe_account_id);
    return {
      requires_reconnect: false,
      connected: Boolean(
        account.details_submitted &&
        account.charges_enabled &&
        account.payouts_enabled,
      ),
      account_id: account.id,
      details_submitted: account.details_submitted,
      charges_enabled: account.charges_enabled,
      payouts_enabled: account.payouts_enabled,
    };
  }

  async stripeOnboarding(sellerId: string) {
    const { config, stripe } = await this.stripeClients.getActive();
    const origin = this.stripeCallbackOrigin();
    let seller = await this.prisma.user.findUnique({
      where: { id: sellerId },
      select: { email: true, stripe_account_id: true, stripe_config_id: true },
    });
    if (!seller) throw new NotFoundException('Seller not found');
    if (
      seller.stripe_account_id &&
      this.stripeClients.resolveId(seller.stripe_config_id) !== config.id
    ) {
      // Move the old platform's balance to the seller's bank and disconnect
      // that account before creating one on the active platform.
      await this.stripeRemovals.removeSeller(sellerId, {
        reason: 'Seller reconnected after the Stripe platform changed',
        requestedBy: sellerId,
      });
      seller = { ...seller, stripe_account_id: null, stripe_config_id: null };
    }
    let accountId = seller.stripe_account_id;
    if (!accountId) {
      // A seller whose account was removed gets a fresh account, not the
      // removed one that Stripe would replay for the same idempotency key.
      const removed = await this.prisma.stripeAccountRemoval.count({
        where: { seller_id: sellerId, stripe_config_id: config.id },
      });
      const account = await stripe.accounts.create(
        {
          type: 'express',
          email: seller.email,
          capabilities: {
            card_payments: { requested: true },
            transfers: { requested: true },
          },
          metadata: { seller_id: sellerId },
        },
        {
          idempotencyKey: `seller-connect-${sellerId}-${config.id}-${removed}`,
        },
      );
      accountId = account.id;
      await this.prisma.user.update({
        where: { id: sellerId },
        data: { stripe_account_id: accountId, stripe_config_id: config.id },
      });
    }
    const state = this.signOnboardingState(sellerId, accountId);
    const link = await stripe.accountLinks.create({
      account: accountId,
      type: 'account_onboarding',
      refresh_url: `${origin}/api/v1/sellers/stripe/refresh?state=${encodeURIComponent(state)}`,
      return_url: `${origin}/api/v1/sellers/stripe/return`,
    });
    return { url: link.url, account_id: accountId };
  }

  async refreshStripeOnboarding(state: string) {
    const { config, stripe } = await this.stripeClients.getActive();
    const { sellerId, accountId } = this.verifyOnboardingState(state);
    const seller = await this.prisma.user.findFirst({
      where: { id: sellerId, role: 'SELLER', deletedAt: null },
      select: { stripe_account_id: true, stripe_config_id: true },
    });
    if (
      seller?.stripe_account_id !== accountId ||
      this.stripeClients.resolveId(seller.stripe_config_id) !== config.id
    ) {
      throw new BadRequestException(
        'Stripe onboarding link is no longer valid',
      );
    }
    const origin = this.stripeCallbackOrigin();
    const link = await stripe.accountLinks.create({
      account: accountId,
      type: 'account_onboarding',
      refresh_url: `${origin}/api/v1/sellers/stripe/refresh?state=${encodeURIComponent(state)}`,
      return_url: `${origin}/api/v1/sellers/stripe/return`,
    });
    return link.url;
  }

  private stripeCallbackOrigin() {
    try {
      const url = new URL(process.env.APP_PUBLIC_URL || '');
      if (
        url.protocol === 'https:' &&
        url.hostname &&
        url.pathname === '/' &&
        !url.username &&
        !url.password &&
        !url.search &&
        !url.hash
      ) {
        return url.origin;
      }
    } catch {
      // Show the same configuration error for a malformed URL.
    }
    throw new BadRequestException(
      'APP_PUBLIC_URL must be a public HTTPS origin',
    );
  }

  private onboardingStateSecret() {
    const secret =
      process.env.STRIPE_ONBOARDING_STATE_SECRET ||
      process.env.JWT_SECRET ||
      process.env.STRIPE_SECRET_KEY;
    if (!secret || secret.length < 32) {
      throw new BadRequestException(
        'Stripe onboarding state secret is not configured',
      );
    }
    return secret;
  }

  private signOnboardingState(sellerId: string, accountId: string) {
    const payload = Buffer.from(
      JSON.stringify({
        sellerId,
        accountId,
        expiresAt: Date.now() + SellerService.ONBOARDING_STATE_TTL_MS,
      }),
    ).toString('base64url');
    const signature = createHmac('sha256', this.onboardingStateSecret())
      .update(payload)
      .digest('base64url');
    return `${payload}.${signature}`;
  }

  private verifyOnboardingState(state: string): {
    sellerId: string;
    accountId: string;
  } {
    if (
      !state ||
      state.length > 1024 ||
      !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(state)
    ) {
      throw new BadRequestException('Invalid Stripe onboarding link');
    }
    const [payload, signature] = state.split('.');
    const expected = createHmac('sha256', this.onboardingStateSecret())
      .update(payload)
      .digest();
    const actual = Buffer.from(signature, 'base64url');
    if (
      actual.length !== expected.length ||
      !timingSafeEqual(actual, expected)
    ) {
      throw new BadRequestException('Invalid Stripe onboarding link');
    }
    try {
      const parsed = JSON.parse(
        Buffer.from(payload, 'base64url').toString('utf8'),
      ) as {
        sellerId?: unknown;
        accountId?: unknown;
        expiresAt?: unknown;
      };
      if (
        typeof parsed.sellerId !== 'string' ||
        typeof parsed.accountId !== 'string' ||
        typeof parsed.expiresAt !== 'number' ||
        parsed.expiresAt < Date.now() ||
        parsed.expiresAt > Date.now() + SellerService.ONBOARDING_STATE_TTL_MS
      ) {
        throw new Error('Expired');
      }
      return { sellerId: parsed.sellerId, accountId: parsed.accountId };
    } catch {
      throw new BadRequestException(
        'Stripe onboarding link has expired. Start again from the app',
      );
    }
  }

  async getTopDeals(sellerId: string, page: number = 1, limit: number = 5) {
    // Accepted orders are always paid; the others are legacy/terminal states.
    const includedStatuses = [
      'accepted',
      'on_the_way',
      'waiting_for_admin_approval',
      'approved',
      'completed',
    ] as const;
    const items = await this.prisma.orderItem.findMany({
      where: {
        seller_id: sellerId,
        product_id: { not: null },
        order: { status: { in: [...includedStatuses] } },
      },
      include: {
        order: { select: { id: true } },
        product: {
          include: {
            brand: true,
            category: true,
            seller: {
              select: {
                id: true,
                full_name: true,
                avatar_url: true,
                address: true,
              },
            },
          },
        },
      },
    });

    const grouped = new Map<
      string,
      {
        product: NonNullable<(typeof items)[number]['product']>;
        units_sold: number;
        order_ids: Set<string>;
        gross_revenue: number;
      }
    >();
    for (const item of items) {
      if (!item.product) continue;
      const quantity = Number(item.item_quantity);
      const units = Number.isFinite(quantity) ? quantity : 0;
      const current = grouped.get(item.product.id) ?? {
        product: item.product,
        units_sold: 0,
        order_ids: new Set<string>(),
        gross_revenue: 0,
      };
      current.units_sold += units;
      current.order_ids.add(item.order.id);
      current.gross_revenue += item.item_unit_price * units;
      grouped.set(item.product.id, current);
    }

    const rankedDeals = [...grouped.values()]
      .sort(
        (left, right) =>
          right.gross_revenue - left.gross_revenue ||
          right.units_sold - left.units_sold,
      )
      .map((deal, index) => ({
        rank: index + 1,
        product: deal.product,
        units_sold: deal.units_sold,
        order_count: deal.order_ids.size,
        order_value: Number(deal.gross_revenue.toFixed(2)),
        gross_revenue: Number(deal.gross_revenue.toFixed(2)),
      }));
    const safePage = Math.max(1, page);
    const safeLimit = Math.max(1, Math.min(100, limit));
    const total = rankedDeals.length;
    const totalPages = Math.ceil(total / safeLimit);
    const skip = (safePage - 1) * safeLimit;
    const data = rankedDeals.slice(skip, skip + safeLimit);

    return {
      data,
      meta: {
        total,
        total_products: total,
        page: safePage,
        limit: safeLimit,
        totalPages,
        hasNextPage: safePage < totalPages,
        hasPreviousPage: safePage > 1,
        sorted_by: 'order_value_desc',
        included_order_statuses: includedStatuses,
      },
    };
  }

  async getEarnings(sellerId: string) {
    const paidItems = await this.prisma.orderItem.findMany({
      where: {
        seller_id: sellerId,
        order: {
          status: { notIn: ['cancelled', 'rejected'] },
          payment: { is: { status: { in: ['SUCCEEDED', 'REFUND_PENDING'] } } },
        },
      },
      include: {
        order: {
          select: {
            id: true,
            status: true,
            total: true,
            delivery_fee: true,
            createdAt: true,
            payment: { select: { status: true } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    const completedStatuses = new Set(['completed']);
    const processingStatuses = new Set([
      'pending',
      'accepted',
      'on_the_way',
      'waiting_for_admin_approval',
      'approved',
    ]);
    const monthly = new Map<string, number>();
    const recentOrders = new Map<
      string,
      {
        id: string;
        status: string;
        total: number;
        item_total: number;
        createdAt: Date;
        payment_status?: string;
      }
    >();

    let gross = 0;
    let available = 0;
    let pending = 0;
    let refundedOrHeld = 0;
    let unitsSold = 0;

    for (const item of paidItems) {
      const quantity = Number(item.item_quantity);
      const units = Number.isFinite(quantity) && quantity > 0 ? quantity : 0;
      const itemTotal = item.item_unit_price * units;
      gross += itemTotal;
      unitsSold += units;
      if (completedStatuses.has(item.order.status)) {
        available += itemTotal;
      } else if (processingStatuses.has(item.order.status)) {
        pending += itemTotal;
      } else {
        refundedOrHeld += itemTotal;
      }

      const monthKey = item.order.createdAt.toISOString().slice(0, 7);
      monthly.set(monthKey, (monthly.get(monthKey) ?? 0) + itemTotal);

      const current = recentOrders.get(item.order.id) ?? {
        id: item.order.id,
        status: item.order.status,
        total: item.order.total,
        item_total: 0,
        createdAt: item.order.createdAt,
        payment_status: item.order.payment?.status,
      };
      current.item_total += itemTotal;
      recentOrders.set(item.order.id, current);
    }

    const round = (value: number) => Number(value.toFixed(2));
    return {
      gross_earnings: round(gross),
      available_earnings: round(available),
      pending_earnings: round(pending),
      held_or_refunded_earnings: round(refundedOrHeld),
      paid_order_count: recentOrders.size,
      units_sold: unitsSold,
      monthly: [...monthly.entries()]
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([month, amount]) => ({ month, amount: round(amount) })),
      recent_orders: [...recentOrders.values()]
        .sort(
          (left, right) => right.createdAt.getTime() - left.createdAt.getTime(),
        )
        .slice(0, 10)
        .map((order) => ({ ...order, item_total: round(order.item_total) })),
    };
  }

  async getBusinessProfileForReview(sellerId: string) {
    const result = await this.getBusinessProfile(sellerId);
    if (!result.profile) {
      throw new NotFoundException('Seller business profile not found');
    }
    return result;
  }

  async upsertBusinessProfile(sellerId: string, dto: UpsertBusinessProfileDto) {
    const user = await this.prisma.user.findUnique({ where: { id: sellerId } });
    if (!user) throw new NotFoundException('Seller not found');
    if (user.role !== 'SELLER')
      throw new ForbiddenException('Only sellers can submit business details');

    const { documents = [], ...profileData } = dto;
    if (!documents.some((document) => document.type === 'BUSINESS_LICENSE')) {
      const existingLicense = await this.prisma.sellerDocument.count({
        where: { seller_id: sellerId, type: 'BUSINESS_LICENSE' },
      });
      if (!existingLicense)
        throw new BadRequestException(
          'A business license document is required',
        );
    }

    return this.prisma.$transaction(async (tx) => {
      const profile = await tx.businessProfile.upsert({
        where: { seller_id: sellerId },
        create: { seller_id: sellerId, ...profileData },
        update: { ...profileData, status: 'PENDING', rejection_reason: null },
      });
      if (documents.length) {
        await tx.sellerDocument.deleteMany({ where: { seller_id: sellerId } });
        await tx.sellerDocument.createMany({
          data: documents.map((document) => ({
            ...document,
            seller_id: sellerId,
          })),
        });
      } else {
        await tx.sellerDocument.updateMany({
          where: { seller_id: sellerId },
          data: { status: 'PENDING', rejection_reason: null },
        });
      }
      const savedDocuments = await tx.sellerDocument.findMany({
        where: { seller_id: sellerId },
      });
      return { profile, documents: savedDocuments };
    });
  }

  async listPending() {
    return this.prisma.businessProfile.findMany({
      where: { status: 'PENDING' },
      include: {
        seller: {
          select: {
            id: true,
            full_name: true,
            email: true,
            phone: true,
            avatar_url: true,
            address: true,
            seller_documents: {
              select: {
                id: true,
                type: true,
                file_url: true,
                status: true,
                rejection_reason: true,
                createdAt: true,
                updatedAt: true,
              },
              orderBy: { createdAt: 'desc' },
            },
          },
        },
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  async review(sellerId: string, dto: ReviewSellerDto) {
    const rejectionReason = dto.rejection_reason?.trim() || null;
    if (dto.status === 'REJECTED' && !rejectionReason) {
      throw new BadRequestException('A rejection reason is required');
    }
    const existingProfile = await this.prisma.businessProfile.findUnique({
      where: { seller_id: sellerId },
      select: { id: true },
    });
    if (!existingProfile) {
      throw new NotFoundException('Seller business profile not found');
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const profile = await tx.businessProfile.update({
        where: { seller_id: sellerId },
        data: {
          status: dto.status,
          rejection_reason: rejectionReason,
        },
      });
      await tx.sellerDocument.updateMany({
        where: { seller_id: sellerId },
        data: {
          status: dto.status,
          rejection_reason: rejectionReason,
        },
      });
      const notification = await tx.notification.create({
        data: {
          user_id: sellerId,
          title: `Seller verification ${dto.status.toLowerCase()}`,
          text:
            dto.status === 'APPROVED'
              ? 'Your seller business details have been approved.'
              : `Your seller business details were rejected: ${rejectionReason}`,
          type: 'seller_verification_updated',
          channels: ['Firebase'],
          level: 'Critical',
        },
      });
      const documents = await tx.sellerDocument.findMany({
        where: { seller_id: sellerId },
        orderBy: { createdAt: 'desc' },
      });
      return { profile, documents, notification };
    });
    await this.firebaseMessaging?.sendToUser(
      sellerId,
      {
        title: result.notification.title,
        body: result.notification.text,
      },
      {
        notification_id: result.notification.id,
        type: result.notification.type,
      },
    );
    return { profile: result.profile, documents: result.documents };
  }
}
