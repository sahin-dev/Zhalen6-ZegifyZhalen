import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { CreatePromotionDto } from './dto/create-promotion.dto';

const PLANS = {
  STARTER: {
    id: 'STARTER',
    name: 'Starter',
    price: 9.99,
    duration_months: 2,
    max_products: 1,
    priority: 1,
  },
  PREMIUM: {
    id: 'PREMIUM',
    name: 'Premium',
    price: 19.99,
    duration_months: 4,
    max_products: 1,
    priority: 2,
  },
  PRO: {
    id: 'PRO',
    name: 'Pro',
    price: 39.99,
    duration_months: 5,
    max_products: -1,
    priority: 3,
  },
} as const;

const EXPIRY_SWEEP_INTERVAL_MS = 5 * 60 * 1000;
const promotionDetails = {
  products: { include: { product: true } },
  payment: true,
} as const;

/**
 * A pending promotion may only be cancelled while nothing was paid: no
 * payment row, or a failed one. A PENDING row is a store purchase that was
 * verified and is being fulfilled, so it must never be cancelled.
 */
const UNPAID = [
  { payment: { is: null } },
  { payment: { is: { status: 'FAILED' as const } } },
];

@Injectable()
export class PromotionService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PromotionService.name);
  private expiryTimer?: NodeJS.Timeout;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test' || this.paymentTimeoutMinutes() <= 0) {
      return;
    }
    this.expiryTimer = setInterval(() => {
      this.expireUnpaidPromotions().catch((error: unknown) =>
        this.logger.error('Unpaid promotion expiry sweep failed', error),
      );
    }, EXPIRY_SWEEP_INTERVAL_MS);
    this.expiryTimer.unref();
  }

  onModuleDestroy() {
    if (this.expiryTimer) clearInterval(this.expiryTimer);
  }

  plans() {
    return Object.values(PLANS);
  }

  async create(sellerId: string, dto: CreatePromotionDto) {
    const plan = PLANS[dto.plan];
    const selectedIds =
      dto.plan === 'PRO'
        ? (
            await this.prisma.product.findMany({
              where: { seller_id: sellerId, is_published: true },
              select: { id: true },
            })
          ).map((p) => p.id)
        : dto.product_ids;
    if (dto.plan !== 'PRO' && selectedIds.length !== 1) {
      throw new BadRequestException(
        `${plan.name} requires exactly one product`,
      );
    }
    if (!selectedIds.length)
      throw new BadRequestException('No products are available to promote');
    await this.expireStalePromotions();
    const ownedCount = await this.prisma.product.count({
      where: {
        id: { in: selectedIds },
        seller_id: sellerId,
        is_published: true,
      },
    });
    if (ownedCount !== selectedIds.length)
      throw new BadRequestException(
        'One or more products are unavailable or do not belong to this seller',
      );

    // Only a running promotion blocks; CANCELLED/EXPIRED/unpaid ones never do.
    const alreadyPromoted = await this.prisma.promotionProduct.count({
      where: {
        product_id: { in: selectedIds },
        promotion: { status: 'ACTIVE', endsAt: { gt: new Date() } },
      },
    });
    if (alreadyPromoted) {
      throw new BadRequestException(
        'One or more products already have an active promotion',
      );
    }

    return this.prisma.promotionSubscription.create({
      data: {
        seller_id: sellerId,
        plan: dto.plan,
        price: plan.price,
        duration_months: plan.duration_months,
        products: { create: selectedIds.map((product_id) => ({ product_id })) },
      },
      include: { products: { include: { product: true } } },
    });
  }

  async mine(sellerId: string) {
    await this.expireStalePromotions();
    return this.prisma.promotionSubscription.findMany({
      where: { seller_id: sellerId },
      include: promotionDetails,
      orderBy: { createdAt: 'desc' },
    });
  }

  /** Lets a seller abandon a promotion they have not paid for. */
  async cancel(sellerId: string, id: string) {
    const promotion = await this.prisma.promotionSubscription.findFirst({
      where: { id, seller_id: sellerId },
      include: { payment: true },
    });
    if (!promotion) throw new NotFoundException('Promotion not found');
    const unpaid = !promotion.payment || promotion.payment.status === 'FAILED';
    // Already cancelled while unpaid (e.g. by the payment timeout): no-op.
    if (promotion.status === 'CANCELLED' && unpaid && !promotion.startsAt) {
      return this.findWithDetails(id);
    }
    if (promotion.status !== 'PENDING_PAYMENT' || !unpaid) {
      throw new BadRequestException(
        'Only unpaid pending promotions can be cancelled',
      );
    }
    const cancelled = await this.prisma.promotionSubscription.updateMany({
      where: { id, seller_id: sellerId, status: 'PENDING_PAYMENT', OR: UNPAID },
      data: { status: 'CANCELLED' },
    });
    if (cancelled.count !== 1) {
      throw new BadRequestException(
        'Only unpaid pending promotions can be cancelled',
      );
    }
    return this.findWithDetails(id);
  }

  async activate(id: string) {
    await this.expireStalePromotions();
    const promotion = await this.prisma.promotionSubscription.findUnique({
      where: { id },
      include: { payment: true },
    });
    if (!promotion) throw new BadRequestException('Promotion not found');
    if (
      promotion.status === 'ACTIVE' &&
      promotion.endsAt &&
      promotion.endsAt > new Date()
    ) {
      return promotion;
    }
    if (promotion.status !== 'PENDING_PAYMENT') {
      throw new BadRequestException('Only pending promotions can be activated');
    }
    if (promotion.payment?.status !== 'SUCCEEDED') {
      throw new BadRequestException(
        'Promotion can only be activated after successful payment',
      );
    }
    const startsAt = new Date();
    const endsAt = new Date(startsAt);
    endsAt.setMonth(endsAt.getMonth() + promotion.duration_months);
    return this.prisma.promotionSubscription.update({
      where: { id },
      data: { status: 'ACTIVE', startsAt, endsAt },
    });
  }

  async promoted() {
    await this.expireStalePromotions();
    return this.prisma.promotionSubscription.findMany({
      where: { status: 'ACTIVE', endsAt: { gt: new Date() } },
      include: {
        seller: { select: { id: true, full_name: true, avatar_url: true } },
        products: {
          include: { product: { include: { brand: true, category: true } } },
        },
      },
      orderBy: [{ plan: 'desc' }, { startsAt: 'desc' }],
    });
  }

  /**
   * Cancels promotions that stayed in PENDING_PAYMENT longer than
   * PROMOTION_PAYMENT_TIMEOUT_MINUTES with nothing paid, so abandoned store
   * checkouts do not linger. A late store purchase can still activate them
   * (see PaymentService).
   */
  async expireUnpaidPromotions(now = new Date()) {
    const minutes = this.paymentTimeoutMinutes();
    if (minutes <= 0) return { cancelled: 0 };
    const cutoff = new Date(now.getTime() - minutes * 60_000);
    const result = await this.prisma.promotionSubscription.updateMany({
      where: {
        status: 'PENDING_PAYMENT',
        createdAt: { lt: cutoff },
        OR: UNPAID,
      },
      data: { status: 'CANCELLED' },
    });
    return { cancelled: result.count };
  }

  private async expireStalePromotions() {
    await this.expireEndedPromotions();
    await this.expireUnpaidPromotions();
  }

  private findWithDetails(id: string) {
    return this.prisma.promotionSubscription.findUniqueOrThrow({
      where: { id },
      include: promotionDetails,
    });
  }

  private paymentTimeoutMinutes() {
    const minutes = Number(process.env.PROMOTION_PAYMENT_TIMEOUT_MINUTES ?? 30);
    return Number.isFinite(minutes) ? minutes : 30;
  }

  private expireEndedPromotions() {
    return this.prisma.promotionSubscription.updateMany({
      where: { status: 'ACTIVE', endsAt: { lte: new Date() } },
      data: { status: 'EXPIRED' },
    });
  }
}
