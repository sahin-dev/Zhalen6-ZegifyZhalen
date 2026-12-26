import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { FirebaseMessagingProvider } from '../../common/providers/firebase-messaging.provider';
import Stripe from 'stripe';
import {
  AppStoreServerAPIClient,
  Environment,
  SignedDataVerifier,
} from '@apple/app-store-server-library';
import type { JWSTransactionDecodedPayload } from '@apple/app-store-server-library';
import { GoogleAuth, OAuth2Client } from 'google-auth-library';
import { PrismaService } from '../../prisma/prisma.service';
import { Prisma } from '../../../generated/prisma/client';
import type { PromotionPlan } from '../../../generated/prisma/enums';
import { notifyOrderUpdate, shortOrderId } from '../order/order-notifications';
import { StripeClientService } from '../stripe-config/stripe-client.service';

const ZERO_DECIMAL_CURRENCIES = new Set([
  'bif',
  'clp',
  'djf',
  'gnf',
  'jpy',
  'kmf',
  'krw',
  'mga',
  'pyg',
  'rwf',
  'ugx',
  'vnd',
  'vuv',
  'xaf',
  'xof',
  'xpf',
]);

type PaymentTarget = { orderId: string };

/** Play Console product IDs; both naming schemes map to the same plans. */
const GOOGLE_PRODUCT_PLANS: Record<string, string> = {
  promo_starter: 'STARTER',
  promo_premium: 'PREMIUM',
  promo_pro: 'PRO',
  'com.zhalen.zegify.promo.starter': 'STARTER',
  'com.zhalen.zegify.promo.premium': 'PREMIUM',
  'com.zhalen.zegify.promo.pro': 'PRO',
};

const APPLE_PRODUCT_PLANS: Record<string, string> = {
  'com.zhalen.zegify.promo.starter': 'STARTER',
  'com.zhalen.zegify.promo.premium': 'PREMIUM',
  'com.zhalen.zegify.promo.pro': 'PRO',
};

/** Normalized result of the Play Developer API purchase lookup. */
type GooglePurchase = {
  state?: string;
  productIds: string[];
  obfuscatedAccountId?: string;
  obfuscatedProfileId?: string;
};

type GoogleProductPurchaseV2 = {
  purchaseStateContext?: { purchaseState?: string };
  productLineItem?: Array<{ productId?: string }>;
  obfuscatedExternalAccountId?: string;
  obfuscatedExternalProfileId?: string;
};

type GoogleProductPurchaseV1 = {
  purchaseState?: number;
  obfuscatedExternalAccountId?: string;
  obfuscatedExternalProfileId?: string;
};

const GOOGLE_V1_PURCHASE_STATES = ['PURCHASED', 'CANCELLED', 'PENDING'];

function googleErrorStatus(error: unknown): number | undefined {
  const failure = error as { response?: { status?: number }; status?: number };
  return failure?.response?.status ?? failure?.status;
}

/** Network failures, throttling and Google 5xx responses are worth a retry. */
function isTransientGoogleError(error: unknown) {
  const status = googleErrorStatus(error);
  return status === undefined || status === 429 || status >= 500;
}

/**
 * Promotions a verified store purchase may still activate: pending ones, and
 * unpaid ones that were cancelled (payment timeout or by the seller) before
 * they ever started. A store charge that lands late must not be lost.
 */
const STORE_PAYABLE_PROMOTION: Prisma.PromotionSubscriptionWhereInput = {
  OR: [
    { status: 'PENDING_PAYMENT' },
    { status: 'CANCELLED', startsAt: null },
    { status: 'CANCELLED', startsAt: { isSet: false } },
  ],
};

function awaitsStorePayment(promotion: {
  status: string;
  startsAt?: Date | null;
}) {
  return (
    promotion.status === 'PENDING_PAYMENT' ||
    (promotion.status === 'CANCELLED' && !promotion.startsAt)
  );
}

function productIdsForPlan(table: Record<string, string>, plan: string) {
  return Object.keys(table).filter((productId) => table[productId] === plan);
}

@Injectable()
export class PaymentService {
  private readonly logger = new Logger(PaymentService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly stripeClients: StripeClientService,
    @Optional()
    private readonly firebaseMessaging?: FirebaseMessagingProvider,
  ) {}

  /** What the apps need to show Stripe's payment sheet for new payments. */
  async publicStripeConfig() {
    const config = await this.stripeClients.findActiveConfig();
    return {
      enabled: Boolean(config),
      publishable_key: config?.publishable_key ?? null,
      currency: config?.currency ?? null,
      livemode: config?.livemode ?? null,
    };
  }

  async createOrderIntent(userId: string, orderId: string) {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId, user_id: userId },
    });
    if (!order) throw new NotFoundException('Order not found');
    if (!['pending', 'accepted'].includes(order.status)) {
      throw new BadRequestException(
        'Order cannot be paid in its current state',
      );
    }

    return this.createIntent(userId, order.total, 'ORDER', { orderId });
  }

  async confirmApplePromotion(
    userId: string,
    promotionId: string,
    transactionId: string,
  ) {
    const promotion = await this.prisma.promotionSubscription.findFirst({
      where: { id: promotionId, seller_id: userId },
    });
    if (!promotion) throw new NotFoundException('Promotion not found');
    const confirmed = await this.confirmedStorePromotion(
      promotion,
      'apple',
      transactionId,
    );
    if (confirmed) return confirmed;
    if (!awaitsStorePayment(promotion))
      throw new BadRequestException('Promotion is not awaiting payment');
    const verified = await this.getAppleTransaction(transactionId);
    if (
      !verified ||
      verified.transactionId !== transactionId ||
      !verified.productId ||
      APPLE_PRODUCT_PLANS[verified.productId] !== promotion.plan ||
      verified.revocationDate
    ) {
      this.logger.warn(
        `Apple purchase for promotion ${promotionId} rejected: transaction=${transactionId}, product=${verified?.productId}, plan=${promotion.plan}, revoked=${Boolean(verified?.revocationDate)}`,
      );
      throw new BadRequestException('Apple purchase could not be verified');
    }
    await this.linkStorePayment('apple', userId, promotion, transactionId, {
      amount: verified.price == null ? promotion.price : verified.price / 1000,
      currency: verified.currency?.toLowerCase() ?? 'usd',
    });
    // StoreKit has already charged the buyer: activate now instead of waiting
    // for an App Store Server Notification that may never be configured.
    await this.fulfillStorePromotion(
      'apple',
      transactionId,
      verified.productId,
    );
    return this.promotionPaymentResult(promotionId);
  }

  async confirmGooglePromotion(
    userId: string,
    promotionId: string,
    token: string,
  ) {
    const promotion = await this.prisma.promotionSubscription.findFirst({
      where: { id: promotionId, seller_id: userId },
    });
    if (!promotion) throw new NotFoundException('Promotion not found');
    const tokenKey = `google:${token}`;
    const confirmed = await this.confirmedStorePromotion(
      promotion,
      'google',
      tokenKey,
    );
    if (confirmed) return confirmed;
    if (!awaitsStorePayment(promotion))
      throw new BadRequestException('Promotion is not awaiting payment');
    const packageName = process.env.GOOGLE_PLAY_PACKAGE_NAME;
    if (!packageName || !process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON)
      throw new BadRequestException(
        'Google Play purchase verification is not configured',
      );
    let verified: Awaited<ReturnType<PaymentService['getGooglePurchase']>>;
    try {
      verified = await this.getGooglePurchase(
        packageName,
        token,
        productIdsForPlan(GOOGLE_PRODUCT_PLANS, promotion.plan),
      );
    } catch (error) {
      this.logger.warn(
        `Google purchase lookup failed for promotion ${promotionId}: ${this.describeGoogleError(error)}`,
      );
      throw new BadRequestException(
        'Google Play purchase could not be verified',
      );
    }
    const { client, purchase } = verified;
    const productId = purchase.productIds.find(
      (id) => GOOGLE_PRODUCT_PLANS[id] === promotion.plan,
    );
    if (purchase.state !== 'PURCHASED' || !productId) {
      this.logger.warn(
        `Google purchase for promotion ${promotionId} rejected: state=${purchase.state}, products=${purchase.productIds.join(',')}, plan=${promotion.plan}`,
      );
      throw new BadRequestException(
        purchase.state === 'PENDING'
          ? 'Google Play purchase is still pending'
          : 'Google Play purchase is unavailable',
      );
    }
    // The app tags each purchase with the promotion id; a token bought for a
    // different seller or promotion must not be redeemed here.
    const tags = [purchase.obfuscatedAccountId, purchase.obfuscatedProfileId];
    if (
      tags.some(Boolean) &&
      !tags.some((tag) => tag === promotionId || tag === userId)
    ) {
      throw new BadRequestException(
        'Google Play purchase belongs to another promotion',
      );
    }
    await this.linkStorePayment('google', userId, promotion, tokenKey, {
      amount: promotion.price,
      currency: 'usd',
    });
    await this.fulfillStorePromotion('google', tokenKey, productId);
    await this.consumeGoogleProduct(client, packageName, productId, token);
    return this.promotionPaymentResult(promotionId);
  }

  /** Repeated confirmations of an already fulfilled purchase are a no-op. */
  private async confirmedStorePromotion(
    promotion: { id: string },
    provider: 'apple' | 'google',
    providerPaymentId: string,
  ) {
    const payment = await this.prisma.payment.findUnique({
      where: { promotion_id: promotion.id },
    });
    if (
      payment?.provider === provider &&
      payment.provider_payment_id === providerPaymentId &&
      payment.status === 'SUCCEEDED'
    ) {
      return this.promotionPaymentResult(promotion.id);
    }
    return undefined;
  }

  private async promotionPaymentResult(promotionId: string) {
    const [promotion, payment] = await Promise.all([
      this.prisma.promotionSubscription.findUnique({
        where: { id: promotionId },
      }),
      this.prisma.payment.findUnique({
        where: { promotion_id: promotionId },
      }),
    ]);
    return { promotion, payment_status: payment?.status };
  }

  /** Attaches a verified store purchase to a pending promotion. */
  private async linkStorePayment(
    provider: 'apple' | 'google',
    userId: string,
    promotion: { id: string },
    providerPaymentId: string,
    charge: { amount: number; currency: string },
  ) {
    const reused = await this.prisma.payment.findUnique({
      where: { provider_payment_id: providerPaymentId },
    });
    if (reused && reused.promotion_id !== promotion.id)
      throw new BadRequestException('Purchase already used');
    const previous = await this.prisma.payment.findUnique({
      where: { promotion_id: promotion.id },
    });
    if (previous && previous.provider !== provider)
      throw new BadRequestException(
        'Promotion has a different payment provider',
      );
    if (previous?.status === 'SUCCEEDED') {
      if (previous.provider_payment_id === providerPaymentId) return;
      throw new BadRequestException('Promotion has already been paid');
    }
    try {
      await this.prisma.payment.upsert({
        where: { promotion_id: promotion.id },
        create: {
          user_id: userId,
          promotion_id: promotion.id,
          purpose: 'PROMOTION',
          provider,
          provider_payment_id: providerPaymentId,
          amount: charge.amount,
          currency: charge.currency,
          status: 'PENDING',
        },
        update: { provider_payment_id: providerPaymentId, status: 'PENDING' },
      });
    } catch (error) {
      // The app confirmation and the store notification can link the same
      // purchase concurrently; the loser of that race finds the winner's row.
      if ((error as { code?: string }).code !== 'P2002') throw error;
      const winner = await this.prisma.payment.findUnique({
        where: { provider_payment_id: providerPaymentId },
      });
      if (winner?.promotion_id !== promotion.id) throw error;
    }
  }

  /** Looks a transaction up in production first, then in the sandbox. */
  private async getAppleTransaction(transactionId: string) {
    const key = process.env.APPLE_IAP_PRIVATE_KEY?.replace(/\\n/g, '\n');
    const keyId = process.env.APPLE_IAP_KEY_ID;
    const issuerId = process.env.APPLE_IAP_ISSUER_ID;
    const bundleId = process.env.APPLE_BUNDLE_ID;
    const rootCa = process.env.APPLE_ROOT_CA_BASE64;
    const appAppleId = Number(process.env.APPLE_APP_ID);
    if (!key || !keyId || !issuerId || !bundleId || !rootCa || !appAppleId) {
      throw new BadRequestException(
        'Apple purchase verification is not configured',
      );
    }
    const roots = rootCa
      .split(',')
      .map((certificate) => Buffer.from(certificate.trim(), 'base64'));
    const failures: string[] = [];
    for (const environment of [Environment.PRODUCTION, Environment.SANDBOX]) {
      try {
        const client = new AppStoreServerAPIClient(
          key,
          keyId,
          issuerId,
          bundleId,
          environment,
        );
        const response = await client.getTransactionInfo(transactionId);
        if (!response.signedTransactionInfo) continue;
        const verifier = new SignedDataVerifier(
          roots,
          true,
          environment,
          bundleId,
          environment === Environment.PRODUCTION ? appAppleId : undefined,
        );
        const transaction = await verifier.verifyAndDecodeTransaction(
          response.signedTransactionInfo,
        );
        if (transaction.bundleId === bundleId) return transaction;
      } catch (error) {
        // The transaction may belong to the other Apple environment.
        failures.push(`${environment}: ${(error as Error).message}`);
      }
    }
    this.logger.warn(
      `Apple transaction ${transactionId} lookup failed (${failures.join('; ') || 'not found'})`,
    );
    return undefined;
  }

  /**
   * Prefers purchases.productsv2 (no product id needed) and falls back to the
   * per-product v1 endpoint, which every Play Developer API project supports.
   */
  private async getGooglePurchase(
    packageName: string,
    token: string,
    productIds: string[],
  ): Promise<{
    client: Awaited<ReturnType<GoogleAuth['getClient']>>;
    purchase: GooglePurchase;
  }> {
    const auth = new GoogleAuth({
      credentials: JSON.parse(process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON!),
      scopes: ['https://www.googleapis.com/auth/androidpublisher'],
    });
    const client = await auth.getClient();
    const base = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${encodeURIComponent(packageName)}/purchases`;
    let lastError: unknown;
    try {
      const { data } = await client.request<GoogleProductPurchaseV2>({
        url: `${base}/productsv2/tokens/${encodeURIComponent(token)}`,
      });
      return {
        client,
        purchase: {
          state: data.purchaseStateContext?.purchaseState,
          productIds: (data.productLineItem ?? [])
            .map((item) => item.productId)
            .filter((id): id is string => Boolean(id)),
          obfuscatedAccountId: data.obfuscatedExternalAccountId,
          obfuscatedProfileId: data.obfuscatedExternalProfileId,
        },
      };
    } catch (error) {
      if (isTransientGoogleError(error) || googleErrorStatus(error) === 401)
        throw error;
      lastError = error;
    }
    for (const productId of productIds) {
      try {
        const { data } = await client.request<GoogleProductPurchaseV1>({
          url: `${base}/products/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(token)}`,
        });
        return {
          client,
          purchase: {
            state: GOOGLE_V1_PURCHASE_STATES[data.purchaseState ?? -1],
            productIds: [productId],
            obfuscatedAccountId: data.obfuscatedExternalAccountId,
            obfuscatedProfileId: data.obfuscatedExternalProfileId,
          },
        };
      } catch (error) {
        if (isTransientGoogleError(error)) throw error;
        lastError = error;
      }
    }
    throw lastError;
  }

  private describeGoogleError(error: unknown) {
    const status = googleErrorStatus(error);
    const hint =
      status === 401 || status === 403
        ? ' (grant the service account "View financial data" and "Manage orders" in Play Console > Users and permissions, and link it under Setup > API access)'
        : '';
    return `${status ?? 'network error'}: ${(error as Error)?.message}${hint}`;
  }

  async handleAppleNotification(signedPayload?: string) {
    if (!signedPayload || signedPayload.length > 100000)
      throw new BadRequestException('Invalid Apple notification');
    const bundleId = process.env.APPLE_BUNDLE_ID;
    const rootCa = process.env.APPLE_ROOT_CA_BASE64;
    const appAppleId = Number(process.env.APPLE_APP_ID);
    if (!bundleId || !rootCa || !appAppleId)
      throw new BadRequestException('Apple notifications are not configured');
    const roots = rootCa
      .split(',')
      .map((certificate) => Buffer.from(certificate.trim(), 'base64'));
    let accepted = false;
    let revokedTransactionId: string | undefined;
    let purchased: JWSTransactionDecodedPayload | undefined;
    for (const environment of [Environment.PRODUCTION, Environment.SANDBOX]) {
      try {
        const verifier = new SignedDataVerifier(
          roots,
          true,
          environment,
          bundleId,
          environment === Environment.PRODUCTION ? appAppleId : undefined,
        );
        const notification =
          await verifier.verifyAndDecodeNotification(signedPayload);
        const transactionInfo = notification.data?.signedTransactionInfo;
        if (transactionInfo) {
          const transaction =
            await verifier.verifyAndDecodeTransaction(transactionInfo);
          if (
            transaction.transactionId &&
            (notification.notificationType === 'REFUND' ||
              notification.notificationType === 'REVOKE' ||
              transaction.revocationDate)
          ) {
            revokedTransactionId = transaction.transactionId;
          } else if (
            notification.notificationType === 'ONE_TIME_CHARGE' &&
            transaction.transactionId &&
            transaction.productId
          ) {
            purchased = transaction;
          }
        }
        accepted = true;
        break;
      } catch {
        /* Try the other Apple environment. */
      }
    }
    if (!accepted)
      throw new BadRequestException('Apple notification signature is invalid');
    if (purchased) {
      const transactionId = purchased.transactionId!;
      try {
        const linked = await this.prisma.payment.findUnique({
          where: { provider_payment_id: transactionId },
        });
        const plan = APPLE_PRODUCT_PLANS[purchased.productId!];
        // StoreKit copies the UUID passed as applicationUserName (the
        // promotion id) into appAccountToken, so the notification can link
        // itself when the app never reached promotions/:id/apple/confirm.
        const promotionId = purchased.appAccountToken?.toLowerCase();
        if (!linked && plan && promotionId) {
          const promotion = await this.prisma.promotionSubscription.findFirst({
            where: {
              id: promotionId,
              plan: plan as PromotionPlan,
              ...STORE_PAYABLE_PROMOTION,
            },
          });
          if (promotion) {
            await this.linkStorePayment(
              'apple',
              promotion.seller_id,
              promotion,
              transactionId,
              {
                amount:
                  purchased.price == null
                    ? promotion.price
                    : purchased.price / 1000,
                currency: purchased.currency?.toLowerCase() ?? 'usd',
              },
            );
          }
        }
        await this.fulfillStorePromotion(
          'apple',
          transactionId,
          purchased.productId!,
        );
      } catch (error) {
        if (
          !(error instanceof BadRequestException) &&
          !(error instanceof NotFoundException)
        ) {
          throw error;
        }
        this.logger.warn(
          `Apple notification for transaction ${transactionId} acknowledged: ${error.message}`,
        );
      }
    }
    if (revokedTransactionId)
      await this.revokeStorePromotion('apple', revokedTransactionId);
    return { received: true };
  }

  /**
   * Pub/Sub redelivers every non-2xx response for up to 7 days, so only
   * transient failures (network, Google 5xx, database) are thrown. Anything
   * that can never succeed is logged and acknowledged; the app confirmation
   * remains a second, independent activation path.
   */
  async handleGoogleNotification(
    authorization?: string,
    envelope?: { message?: { data?: string; messageId?: string } },
  ) {
    const audience = process.env.GOOGLE_RTDN_AUDIENCE;
    const expectedEmail = process.env.GOOGLE_RTDN_SERVICE_ACCOUNT_EMAIL;
    const token = authorization?.match(/^Bearer (.+)$/i)?.[1];
    if (!audience || !expectedEmail || !token) {
      this.logger.error(
        `Google RTDN rejected: ${!token ? 'no Bearer token (enable authentication on the Pub/Sub push subscription)' : 'GOOGLE_RTDN_AUDIENCE / GOOGLE_RTDN_SERVICE_ACCOUNT_EMAIL not set'}`,
      );
      throw new UnauthorizedException('Google notification auth unavailable');
    }
    try {
      const ticket = await new OAuth2Client().verifyIdToken({
        idToken: token,
        audience,
      });
      const identity = ticket.getPayload();
      if (!identity?.email_verified || identity.email !== expectedEmail) {
        throw new Error(
          `sender ${identity?.email} does not match GOOGLE_RTDN_SERVICE_ACCOUNT_EMAIL`,
        );
      }
    } catch (error) {
      this.logger.error(
        `Google RTDN signature rejected (${(error as Error).message}); token claims ${JSON.stringify(this.peekJwtClaims(token))}, expected aud=${audience} email=${expectedEmail}`,
      );
      throw new UnauthorizedException(
        'Google notification signature is invalid',
      );
    }
    const messageId = envelope?.message?.messageId ?? 'unknown';
    const ack = (reason: string) => {
      this.logger.warn(`Google RTDN ${messageId} acknowledged: ${reason}`);
      return { received: true };
    };
    const encoded = envelope?.message?.data;
    if (!encoded || encoded.length > 100000) return ack('empty message data');
    let payload: {
      packageName?: string;
      testNotification?: unknown;
      oneTimeProductNotification?: {
        purchaseToken?: string;
        sku?: string;
        notificationType?: number;
      };
      voidedPurchaseNotification?: {
        purchaseToken?: string;
        productType?: number;
        refundType?: number;
      };
    };
    try {
      payload = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8'));
    } catch {
      return ack('payload is not base64 JSON');
    }
    if (payload.testNotification) return ack('Play Console test notification');
    const packageName = payload.packageName;
    if (!packageName || packageName !== process.env.GOOGLE_PLAY_PACKAGE_NAME) {
      return ack(
        `package ${packageName} does not match GOOGLE_PLAY_PACKAGE_NAME`,
      );
    }
    const notice = payload.oneTimeProductNotification;
    if (notice?.notificationType === 1 && notice.purchaseToken && notice.sku) {
      const plan = GOOGLE_PRODUCT_PLANS[notice.sku];
      if (!plan) return ack(`unknown promotion product ${notice.sku}`);
      if (!process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON) {
        this.logger.error('GOOGLE_PLAY_SERVICE_ACCOUNT_JSON is not set');
        return ack('Google Play verification is not configured');
      }
      let verified: Awaited<ReturnType<PaymentService['getGooglePurchase']>>;
      try {
        verified = await this.getGooglePurchase(
          packageName,
          notice.purchaseToken,
          [notice.sku],
        );
      } catch (error) {
        const reason = this.describeGoogleError(error);
        if (isTransientGoogleError(error)) {
          this.logger.warn(
            `Google RTDN ${messageId} will be retried: ${reason}`,
          );
          throw new ServiceUnavailableException(
            'Google purchase lookup is temporarily unavailable',
          );
        }
        this.logger.error(
          `Google purchase lookup failed for RTDN ${messageId}: ${reason}`,
        );
        return ack('purchase lookup failed permanently');
      }
      const { client, purchase } = verified;
      if (
        purchase.state !== 'PURCHASED' ||
        !purchase.productIds.includes(notice.sku)
      ) {
        return ack(`purchase state is ${purchase.state}`);
      }
      const tokenKey = `google:${notice.purchaseToken}`;
      try {
        const linked = await this.prisma.payment.findUnique({
          where: { provider_payment_id: tokenKey },
        });
        if (!linked) {
          const promotion = await this.findTaggedGooglePromotion(
            purchase,
            plan,
          );
          if (!promotion) {
            return ack(
              'purchase is not tagged with a pending promotion; waiting for the app to call promotions/:id/google/confirm',
            );
          }
          await this.linkStorePayment(
            'google',
            promotion.seller_id,
            promotion,
            tokenKey,
            { amount: promotion.price, currency: 'usd' },
          );
        }
        await this.fulfillStorePromotion('google', tokenKey, notice.sku);
      } catch (error) {
        if (
          error instanceof BadRequestException ||
          error instanceof NotFoundException
        ) {
          return ack(error.message);
        }
        throw error;
      }
      await this.consumeGoogleProduct(
        client,
        packageName,
        notice.sku,
        notice.purchaseToken,
      );
      this.logger.log(`Google RTDN ${messageId} activated a promotion`);
    }
    const voided = payload.voidedPurchaseNotification;
    if (
      voided?.productType === 2 &&
      voided.refundType === 1 &&
      voided.purchaseToken
    ) {
      await this.revokeStorePromotion(
        'google',
        `google:${voided.purchaseToken}`,
      );
    }
    return { received: true };
  }

  /**
   * The app passes the promotion id as applicationUserName, which Play stores
   * as obfuscatedExternalAccountId. Older builds sent the seller id as the
   * account id and the promotion id as the profile id; both are accepted.
   */
  private findTaggedGooglePromotion(purchase: GooglePurchase, plan: string) {
    const { obfuscatedAccountId, obfuscatedProfileId } = purchase;
    const promotionId = obfuscatedProfileId ?? obfuscatedAccountId;
    if (!promotionId) return null;
    return this.prisma.promotionSubscription.findFirst({
      where: {
        id: promotionId,
        plan: plan as PromotionPlan,
        ...STORE_PAYABLE_PROMOTION,
        ...(obfuscatedProfileId && obfuscatedAccountId
          ? { seller_id: obfuscatedAccountId }
          : {}),
      },
    });
  }

  /** Unverified claims, only for diagnosing a rejected push token. */
  private peekJwtClaims(token: string) {
    try {
      const claims = JSON.parse(
        Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8'),
      );
      return { aud: claims.aud, email: claims.email, iss: claims.iss };
    } catch {
      return 'unreadable';
    }
  }

  private async revokeStorePromotion(
    provider: string,
    providerPaymentId: string,
  ) {
    const payment = await this.prisma.payment.findUnique({
      where: { provider_payment_id: providerPaymentId },
      select: { id: true, promotion_id: true, provider: true },
    });
    if (!payment || payment.provider !== provider || !payment.promotion_id)
      return;
    await this.prisma.$transaction(async (tx) => {
      await tx.payment.updateMany({
        where: { id: payment.id, status: 'SUCCEEDED' },
        data: { status: 'REFUNDED' },
      });
      await tx.promotionSubscription.updateMany({
        where: { id: payment.promotion_id!, status: 'ACTIVE' },
        data: { status: 'CANCELLED', endsAt: new Date() },
      });
    });
  }

  private async consumeGoogleProduct(
    client: Awaited<ReturnType<GoogleAuth['getClient']>>,
    packageName: string,
    productId: string,
    purchaseToken: string,
  ) {
    try {
      await client.request({
        url: `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${encodeURIComponent(packageName)}/purchases/products/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(purchaseToken)}:consume`,
        method: 'POST',
      });
    } catch (error) {
      // A token consumed by the app is already acknowledged by Google Play.
      this.logger.debug(
        `Google consume for ${productId} skipped: ${this.describeGoogleError(error)}`,
      );
    }
  }

  private async fulfillStorePromotion(
    provider: 'apple' | 'google',
    providerPaymentId: string,
    productId: string,
  ) {
    const planByProduct =
      provider === 'apple' ? APPLE_PRODUCT_PLANS : GOOGLE_PRODUCT_PLANS;
    const productPlan = planByProduct[productId];
    if (!productPlan) {
      throw new BadRequestException('Store promotion product is invalid');
    }

    const payment = await this.prisma.payment.findUnique({
      where: { provider_payment_id: providerPaymentId },
      include: { promotion: true },
    });
    if (!payment || !payment.promotion) {
      throw new NotFoundException('Promotion purchase has not been linked');
    }
    if (
      payment.provider !== provider ||
      payment.purpose !== 'PROMOTION' ||
      payment.promotion.plan !== productPlan
    ) {
      throw new BadRequestException('Store purchase does not match promotion');
    }

    await this.prisma.$transaction(async (tx) => {
      const current = await tx.payment.findUnique({
        where: { id: payment.id },
      });
      const promotion = await tx.promotionSubscription.findUnique({
        where: { id: payment.promotion_id! },
      });
      if (!current || !promotion) return;
      // Confirmation and notification both land here; the first one wins.
      if (current.status === 'SUCCEEDED') return;
      if (current.status !== 'PENDING' || !awaitsStorePayment(promotion)) {
        throw new BadRequestException('Promotion purchase is not pending');
      }

      const claimed = await tx.payment.updateMany({
        where: { id: current.id, status: 'PENDING' },
        data: { status: 'SUCCEEDED' },
      });
      if (!claimed.count) return;
      const startsAt = new Date();
      const endsAt = new Date(startsAt);
      endsAt.setMonth(endsAt.getMonth() + promotion.duration_months);
      await tx.promotionSubscription.update({
        where: { id: promotion.id },
        data: { status: 'ACTIVE', startsAt, endsAt },
      });
      this.logger.log(
        `Promotion ${promotion.id} activated by ${provider} purchase`,
      );
    });
  }

  private async createIntent(
    userId: string,
    amount: number,
    purpose: 'ORDER',
    target: PaymentTarget,
  ) {
    const { config, stripe } = await this.stripeClients.getActive();

    // Unique target columns plus Stripe's idempotency key make retries safe.
    const payment = await this.prisma.payment.upsert({
      where: { order_id: target.orderId },
      update: {},
      create: {
        user_id: userId,
        purpose,
        amount,
        currency: config.currency,
        order_id: target.orderId,
        stripe_config_id: config.id,
      },
    });
    const minorAmount = this.toMinorUnits(payment.amount, payment.currency);

    if (payment.status === 'SUCCEEDED') {
      throw new BadRequestException('Payment has already succeeded');
    }
    if (['REFUND_PENDING', 'REFUNDED'].includes(payment.status)) {
      throw new BadRequestException('Payment is being or has been refunded');
    }

    let intent: Stripe.PaymentIntent | undefined;
    const paymentConfigId = this.stripeClients.resolveId(
      payment.stripe_config_id,
    );
    if (payment.provider_payment_id && paymentConfigId !== config.id) {
      // The intent was opened on a platform that is no longer active; the
      // apps now carry the new platform's publishable key, so start over.
      const previous = await this.stripeClients.forConfig(paymentConfigId);
      const stale = await previous.paymentIntents.retrieve(
        payment.provider_payment_id,
      );
      if (stale.status === 'succeeded') {
        await this.fulfillPaymentIntent(stale);
        throw new BadRequestException('Payment has already succeeded');
      }
      if (stale.status !== 'canceled') {
        await previous.paymentIntents.cancel(stale.id);
      }
    } else if (payment.provider_payment_id) {
      intent = await stripe.paymentIntents.retrieve(
        payment.provider_payment_id,
      );
      if (intent.status === 'succeeded') {
        await this.fulfillPaymentIntent(intent);
        throw new BadRequestException('Payment has already succeeded');
      }
      if (intent.status !== 'canceled') {
        if (payment.status === 'FAILED') {
          await this.prisma.payment.update({
            where: { id: payment.id },
            data: { status: 'PENDING' },
          });
        }
        return this.intentResponse(payment.id, intent, config);
      }
    }

    // Superseded by a cancelled intent or by one on a retired platform.
    const previousIntentId = intent?.id ?? payment.provider_payment_id;
    intent = await stripe.paymentIntents.create(
      {
        amount: minorAmount,
        currency: payment.currency,
        automatic_payment_methods: { enabled: true },
        description: `Order ${target.orderId}`,
        metadata: {
          payment_id: payment.id,
          purpose,
          user_id: userId,
          order_id: target.orderId,
        },
      },
      {
        idempotencyKey: previousIntentId
          ? `payment-${payment.id}-after-${previousIntentId}`
          : `payment-${payment.id}`,
      },
    );

    await this.prisma.payment.update({
      where: { id: payment.id },
      data: {
        provider_payment_id: intent.id,
        status: 'PENDING',
        stripe_config_id: config.id,
      },
    });
    return this.intentResponse(payment.id, intent, config);
  }

  private intentResponse(
    paymentId: string,
    intent: Stripe.PaymentIntent,
    config: { publishable_key: string | null },
  ) {
    if (!intent.client_secret) {
      throw new BadRequestException('Stripe did not return a client secret');
    }
    return {
      payment_id: paymentId,
      client_secret: intent.client_secret,
      status: intent.status,
      amount: intent.amount,
      currency: intent.currency,
      publishable_key: config.publishable_key,
    };
  }

  async handleWebhook(rawBody?: Buffer, signature?: string) {
    // Each platform (active or retired) signs its events with its own secret.
    const candidates = await this.stripeClients.webhookCandidates();
    if (!candidates.length) {
      throw new BadRequestException('Stripe webhook is not configured');
    }
    if (!rawBody) throw new BadRequestException('Missing raw webhook body');
    if (!signature) throw new UnauthorizedException('Missing Stripe signature');

    let event: Stripe.Event | undefined;
    for (const { stripe, secret } of candidates) {
      try {
        event = stripe.webhooks.constructEvent(rawBody, signature, secret);
        break;
      } catch {
        /* Signed by another platform's secret, or forged. */
      }
    }
    if (!event) throw new UnauthorizedException('Invalid Stripe signature');

    switch (event.type) {
      case 'payment_intent.succeeded':
        await this.fulfillPaymentIntent(event.data.object);
        break;
      case 'payment_intent.payment_failed':
      case 'payment_intent.canceled':
        await this.failPaymentIntent(event.data.object);
        break;
      case 'refund.created':
      case 'refund.updated':
      case 'refund.failed':
        await this.reconcileRefund(event.data.object);
        break;
    }

    return { received: true };
  }

  private async fulfillPaymentIntent(intent: Stripe.PaymentIntent) {
    const payment = await this.prisma.payment.findUnique({
      where: { provider_payment_id: intent.id },
    });
    if (!payment) return;

    const expectedAmount = this.toMinorUnits(payment.amount, payment.currency);
    if (
      intent.metadata.payment_id !== payment.id ||
      intent.currency !== payment.currency ||
      intent.amount !== expectedAmount ||
      intent.amount_received !== expectedAmount
    ) {
      throw new BadRequestException('Stripe payment details do not match');
    }

    await this.prisma.$transaction(async (tx) => {
      const current = await tx.payment.findUnique({
        where: { id: payment.id },
      });
      // Stripe can deliver the same event more than once.
      if (!current || current.status === 'SUCCEEDED') return;
      if (['REFUND_PENDING', 'REFUNDED'].includes(current.status)) return;

      await tx.payment.update({
        where: { id: current.id },
        data: { status: 'SUCCEEDED' },
      });
      if (current.order_id) {
        // The order stays `pending` until the seller accepts it; a successful
        // payment is what makes it visible to the seller.
        const order = await tx.order.update({
          where: { id: current.order_id },
          data: { logs: { create: { title: 'Payment received' } } },
          include: { items: { select: { seller_id: true } } },
        });
        const orderRef = shortOrderId(order.id);
        await notifyOrderUpdate(
          tx,
          order.items.map((item) => item.seller_id),
          'New order received',
          `Order #${orderRef} has been paid and is waiting for your acceptance.`,
          this.firebaseMessaging,
          order.id,
        );
        await notifyOrderUpdate(
          tx,
          [order.user_id],
          'Payment received',
          `We received your payment for order #${orderRef}.`,
          this.firebaseMessaging,
          order.id,
        );
      }
    });
  }

  private async failPaymentIntent(intent: Stripe.PaymentIntent) {
    await this.prisma.payment.updateMany({
      where: { provider_payment_id: intent.id, status: 'PENDING' },
      data: { status: 'FAILED' },
    });
  }

  async cancelOrderPayment(orderId: string) {
    const payment = await this.prisma.payment.findUnique({
      where: { order_id: orderId },
    });
    if (!payment) return;
    if (payment.status === 'SUCCEEDED') {
      throw new BadRequestException(
        'A paid order cannot be cancelled without a refund',
      );
    }
    if (
      ['REFUND_PENDING', 'REFUNDED'].includes(payment.status) ||
      !payment.provider_payment_id
    ) {
      return;
    }
    const stripe = await this.stripeClients.forConfig(payment.stripe_config_id);

    const intent = await stripe.paymentIntents.retrieve(
      payment.provider_payment_id,
    );
    if (intent.status === 'succeeded') {
      await this.fulfillPaymentIntent(intent);
      throw new BadRequestException(
        'A paid order cannot be cancelled without a refund',
      );
    }
    if (intent.status !== 'canceled') {
      await stripe.paymentIntents.cancel(intent.id);
    }
    await this.prisma.payment.updateMany({
      where: { id: payment.id, status: { in: ['PENDING', 'FAILED'] } },
      data: { status: 'FAILED' },
    });
  }

  /** A checkout creates one order per seller. Delivery fees stay with the platform. */
  async transferCompletedOrder(orderId: string) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: {
        items: true,
        payment: true,
        refund: true,
        seller_transfer: true,
      },
    });
    if (
      !order ||
      order.status !== 'completed' ||
      order.payment?.status !== 'SUCCEEDED' ||
      order.refund
    ) {
      throw new BadRequestException(
        'Only completed, paid orders without a refund can be transferred',
      );
    }
    if (order.seller_transfer?.status === 'TRANSFERRED')
      return order.seller_transfer;
    if (
      order.seller_transfer?.status === 'REVERSED' ||
      order.seller_transfer?.status === 'REVERSAL_PENDING'
    ) {
      throw new BadRequestException('A reversed transfer cannot be sent again');
    }
    const sellerIds = [
      ...new Set(order.items.map((item) => item.seller_id).filter(Boolean)),
    ];
    if (
      sellerIds.length !== 1 ||
      order.items.some((item) => item.seller_id !== sellerIds[0])
    ) {
      throw new BadRequestException('Order must contain items from one seller');
    }
    const seller = await this.prisma.user.findUnique({
      where: { id: sellerIds[0]! },
    });
    if (!seller || seller.deletedAt) {
      throw new BadRequestException('Seller has no connected Stripe account');
    }
    // The charge can only fund a transfer on the platform it was made on.
    const configId = this.stripeClients.resolveId(
      order.payment.stripe_config_id,
    );
    const destination = await this.transferDestination(seller, configId);
    if (!destination) {
      throw new BadRequestException(
        'Seller has no connected Stripe account on the platform this order was paid with',
      );
    }
    const stripe = await this.stripeClients.forConfig(configId);
    const account = await stripe.accounts.retrieve(destination.accountId);
    if (
      !account.details_submitted ||
      !account.payouts_enabled ||
      (destination.current && !account.charges_enabled)
    ) {
      throw new BadRequestException('Seller Stripe account is not ready');
    }
    const intent = await stripe.paymentIntents.retrieve(
      order.payment.provider_payment_id!,
      {
        expand: ['latest_charge.balance_transaction'],
      },
    );
    if (intent.status !== 'succeeded')
      throw new BadRequestException('Stripe payment is not complete');
    const charge =
      typeof intent.latest_charge === 'string'
        ? await stripe.charges.retrieve(intent.latest_charge, {
            expand: ['balance_transaction'],
          })
        : intent.latest_charge;
    if (
      !charge ||
      typeof charge.balance_transaction !== 'object' ||
      !charge.balance_transaction
    ) {
      throw new BadRequestException(
        'Stripe processing fee is not available yet',
      );
    }
    const balance = charge.balance_transaction;
    if (balance.currency !== order.payment.currency)
      throw new BadRequestException(
        'Payment currency does not match Stripe balance',
      );
    const subtotalMinor = order.items.reduce(
      (sum, item) =>
        sum +
        this.toMinorUnits(
          item.item_unit_price * Number(item.item_quantity),
          order.payment!.currency,
        ),
      0,
    );
    const feeMinor = balance.fee;
    const amountMinor = subtotalMinor - feeMinor;
    if (
      !Number.isSafeInteger(subtotalMinor) ||
      !Number.isSafeInteger(amountMinor) ||
      amountMinor <= 0
    ) {
      throw new BadRequestException(
        'Order subtotal does not cover processing fees',
      );
    }
    const record = await this.prisma.sellerTransfer.upsert({
      where: { order_id: orderId },
      create: {
        order_id: orderId,
        seller_id: seller.id,
        stripe_account_id: destination.accountId,
        stripe_config_id: configId,
        charge_id: charge.id,
        currency: order.payment.currency,
        subtotal_minor: subtotalMinor,
        processing_fee_minor: feeMinor,
        amount_minor: amountMinor,
      },
      update: {},
    });
    if (record.status === 'TRANSFERRED') return record;
    if (
      record.status !== 'PENDING' ||
      record.charge_id !== charge.id ||
      record.stripe_account_id !== destination.accountId
    ) {
      throw new BadRequestException(
        'Existing seller transfer conflicts with this order',
      );
    }
    try {
      // Reconcile a Stripe success that occurred just before a process or database crash.
      const prior = await stripe.transfers.list({
        transfer_group: `order-${orderId}`,
        limit: 100,
      });
      const existing = prior.data.find(
        (transfer) =>
          transfer.metadata?.order_id === orderId &&
          transfer.destination === destination.accountId,
      );
      const transfer =
        existing ??
        (await stripe.transfers.create(
          {
            amount: record.amount_minor,
            currency: record.currency,
            destination: record.stripe_account_id,
            source_transaction: record.charge_id,
            transfer_group: `order-${orderId}`,
            metadata: { order_id: orderId, seller_id: seller.id },
          },
          { idempotencyKey: `seller-transfer-${record.id}` },
        ));
      if (
        transfer.amount !== record.amount_minor ||
        transfer.currency !== record.currency
      ) {
        throw new BadRequestException(
          'Existing Stripe transfer amount does not match',
        );
      }
      return await this.prisma.sellerTransfer.update({
        where: { id: record.id },
        data: {
          status: 'TRANSFERRED',
          transfer_id: transfer.id,
          last_error: null,
        },
      });
    } catch (error) {
      await this.prisma.sellerTransfer.update({
        where: { id: record.id },
        data: { last_error: (error as Error).message.slice(0, 500) },
      });
      throw error;
    }
  }

  async reverseSellerTransfer(orderId: string) {
    const record = await this.prisma.sellerTransfer.findUnique({
      where: { order_id: orderId },
    });
    if (!record || record.status === 'REVERSED') return record;
    if (!record.transfer_id) return record;
    const stripe = await this.stripeClients.forConfig(record.stripe_config_id);
    await this.prisma.sellerTransfer.update({
      where: { id: record.id },
      data: { status: 'REVERSAL_PENDING' },
    });
    try {
      const previous = await stripe.transfers.listReversals(
        record.transfer_id,
        { limit: 100 },
      );
      const existing = previous.data.find(
        (reversal) => reversal.amount === record.amount_minor,
      );
      const reversal =
        existing ??
        (await stripe.transfers.createReversal(
          record.transfer_id,
          { amount: record.amount_minor, metadata: { order_id: orderId } },
          { idempotencyKey: `seller-transfer-reversal-${record.id}` },
        ));
      return await this.prisma.sellerTransfer.update({
        where: { id: record.id },
        data: {
          status: 'REVERSED',
          reversal_id: reversal.id,
          last_error: null,
        },
      });
    } catch (error) {
      await this.prisma.sellerTransfer.update({
        where: { id: record.id },
        data: { last_error: (error as Error).message.slice(0, 500) },
      });
      throw error;
    }
  }

  async listSellerTransfers(skip: number, take: number) {
    const where: Prisma.OrderWhereInput = {
      status: 'completed',
      payment: {
        is: { status: { in: ['SUCCEEDED', 'REFUND_PENDING', 'REFUNDED'] } },
      },
    };
    const [rows, total] = await Promise.all([
      this.prisma.order.findMany({
        where,
        select: {
          id: true,
          total: true,
          delivery_fee: true,
          createdAt: true,
          items: { select: { seller_id: true } },
          seller_transfer: true,
          payment: { select: { status: true, currency: true } },
          refund: { select: { status: true } },
        },
        orderBy: { updatedAt: 'desc' },
        skip,
        take,
      }),
      this.prisma.order.count({ where }),
    ]);
    return { rows, total };
  }

  async refundOrder(orderId: string) {
    const payment = await this.prisma.payment.findFirst({
      where: {
        order_id: orderId,
        status: { in: ['SUCCEEDED', 'REFUND_PENDING'] },
      },
    });
    if (!payment?.provider_payment_id) {
      throw new BadRequestException(
        'No successful payment exists for this order',
      );
    }
    const stripe = await this.stripeClients.forConfig(payment.stripe_config_id);

    let refund: Stripe.Refund | undefined;
    if (payment.provider_refund_id) {
      refund = await stripe.refunds.retrieve(payment.provider_refund_id);
      if (!['failed', 'canceled'].includes(refund.status ?? '')) {
        await this.reconcileRefund(refund);
        return {
          status: refund.status,
          completed: refund.status === 'succeeded',
        };
      }
    }

    const previousRefundId = refund?.id;
    refund = await stripe.refunds.create(
      {
        payment_intent: payment.provider_payment_id,
        reason: 'requested_by_customer',
        metadata: { payment_id: payment.id, order_id: orderId },
      },
      {
        idempotencyKey: previousRefundId
          ? `refund-${payment.id}-after-${previousRefundId}`
          : `refund-${payment.id}`,
      },
    );
    await this.prisma.payment.update({
      where: { id: payment.id },
      data: { provider_refund_id: refund.id },
    });
    await this.reconcileRefund(refund);
    return {
      status: refund.status,
      completed: refund.status === 'succeeded',
    };
  }

  private async reconcileRefund(refund: Stripe.Refund) {
    const paymentIntentId =
      typeof refund.payment_intent === 'string'
        ? refund.payment_intent
        : refund.payment_intent?.id;
    if (!paymentIntentId) return;

    const payment = await this.prisma.payment.findUnique({
      where: { provider_payment_id: paymentIntentId },
    });
    if (!payment?.order_id) return;
    if (refund.amount !== this.toMinorUnits(payment.amount, payment.currency)) {
      return;
    }

    const succeeded = refund.status === 'succeeded';
    const failed = ['failed', 'canceled'].includes(refund.status ?? '');
    await this.prisma.$transaction(async (tx) => {
      await tx.payment.update({
        where: { id: payment.id },
        data: {
          provider_refund_id: refund.id,
          status: succeeded
            ? 'REFUNDED'
            : failed
              ? 'SUCCEEDED'
              : 'REFUND_PENDING',
        },
      });
      await tx.refundRequest.updateMany({
        where: { order_id: payment.order_id! },
        data: { status: succeeded ? 'COMPLETED' : 'APPROVED' },
      });
      if (succeeded && payment.status !== 'REFUNDED') {
        await notifyOrderUpdate(
          tx,
          [payment.user_id],
          'Refund completed',
          `Your refund for order #${shortOrderId(payment.order_id!)} has been issued.`,
          this.firebaseMessaging,
          payment.order_id!,
        );
      }
    });
    if (succeeded) {
      try {
        await this.reverseSellerTransfer(payment.order_id);
      } catch (error) {
        // A completed refund must not be rolled back if seller recovery fails.
        console.error(
          `Seller transfer reversal for order ${payment.order_id} needs retry: ${(error as Error).message}`,
        );
      }
    }
  }

  /**
   * The seller's account on the given platform: the linked one, or the one
   * that was disconnected when the platform changed (it still receives the
   * transfers of orders paid before the change and pays them out daily).
   */
  private async transferDestination(
    seller: {
      id: string;
      stripe_account_id: string | null;
      stripe_config_id: string | null;
    },
    configId: string,
  ) {
    if (
      seller.stripe_account_id &&
      this.stripeClients.resolveId(seller.stripe_config_id) === configId
    ) {
      return { accountId: seller.stripe_account_id, current: true };
    }
    const archived = await this.prisma.stripeAccountRemoval.findFirst({
      where: { seller_id: seller.id, stripe_config_id: configId },
      orderBy: { createdAt: 'desc' },
    });
    return archived
      ? { accountId: archived.stripe_account_id, current: false }
      : undefined;
  }

  private toMinorUnits(amount: number, currency: string) {
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new BadRequestException('Payment amount must be positive');
    }
    const multiplier = ZERO_DECIMAL_CURRENCIES.has(currency) ? 1 : 100;
    return Math.round(amount * multiplier);
  }
}
