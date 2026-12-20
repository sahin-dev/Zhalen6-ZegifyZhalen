jest.mock('../../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { PaymentService } from './payment.service';
import { OAuth2Client } from 'google-auth-library';

const payment = {
  id: 'payment-id',
  user_id: 'buyer-id',
  purpose: 'ORDER',
  status: 'PENDING',
  amount: 12.99,
  currency: 'usd',
  provider: 'stripe',
  provider_payment_id: null,
  provider_refund_id: null,
  order_id: 'order-id',
  promotion_id: null,
};

function setStripe(service: PaymentService, stripe: unknown) {
  Object.defineProperty(service, 'stripe', { value: stripe });
}

describe('PaymentService', () => {
  const originalWebhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

  afterEach(() => {
    jest.restoreAllMocks();
    if (originalWebhookSecret === undefined) {
      delete process.env.STRIPE_WEBHOOK_SECRET;
    } else {
      process.env.STRIPE_WEBHOOK_SECRET = originalWebhookSecret;
    }
  });

  it('creates an idempotent server-owned PaymentIntent in minor units', async () => {
    const intent = {
      id: 'pi_123',
      client_secret: 'pi_123_secret_abc',
      status: 'requires_payment_method',
      amount: 1299,
      currency: 'usd',
    };
    const prisma = {
      order: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'order-id',
          user_id: 'buyer-id',
          status: 'pending',
          total: 12.99,
        }),
      },
      payment: {
        upsert: jest.fn().mockResolvedValue(payment),
        update: jest.fn().mockResolvedValue({}),
      },
    };
    const create = jest.fn().mockResolvedValue(intent);
    const service = new PaymentService(prisma as never);
    setStripe(service, {
      paymentIntents: { create, retrieve: jest.fn() },
    });

    const result = await service.createOrderIntent('buyer-id', 'order-id');

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 1299,
        currency: 'usd',
        automatic_payment_methods: { enabled: true },
        metadata: {
          payment_id: 'payment-id',
          purpose: 'ORDER',
          order_id: 'order-id',
          user_id: 'buyer-id',
        },
      }),
      { idempotencyKey: 'payment-payment-id' },
    );
    expect(result).toEqual({
      payment_id: 'payment-id',
      client_secret: 'pi_123_secret_abc',
      status: 'requires_payment_method',
      amount: 1299,
      currency: 'usd',
    });
  });

  it('fulfills duplicate success webhooks only once', async () => {
    process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test';
    const currentPayment = { ...payment, provider_payment_id: 'pi_123' };
    const tx = {
      payment: {
        findUnique: jest
          .fn()
          .mockResolvedValueOnce(currentPayment)
          .mockResolvedValueOnce({ ...currentPayment, status: 'SUCCEEDED' }),
        update: jest.fn().mockResolvedValue({}),
      },
      order: {
        update: jest.fn().mockResolvedValue({
          id: 'order-id',
          user_id: 'buyer-id',
          items: [{ seller_id: 'seller-id' }, { seller_id: 'seller-id' }],
        }),
      },
      notification: { createMany: jest.fn().mockResolvedValue({ count: 1 }) },
      promotionSubscription: {
        findUnique: jest.fn(),
        update: jest.fn(),
      },
    };
    const prisma = {
      payment: { findUnique: jest.fn().mockResolvedValue(currentPayment) },
      $transaction: jest.fn(
        async (callback: (client: typeof tx) => Promise<unknown>) =>
          callback(tx),
      ),
    };
    const event = {
      type: 'payment_intent.succeeded',
      data: {
        object: {
          id: 'pi_123',
          amount: 1299,
          amount_received: 1299,
          currency: 'usd',
          metadata: { payment_id: 'payment-id' },
        },
      },
    };
    const service = new PaymentService(prisma as never);
    setStripe(service, {
      webhooks: { constructEvent: jest.fn().mockReturnValue(event) },
    });

    await service.handleWebhook(Buffer.from('{}'), 'valid-signature');
    await service.handleWebhook(Buffer.from('{}'), 'valid-signature');

    expect(tx.payment.update).toHaveBeenCalledTimes(1);
    expect(tx.order.update).toHaveBeenCalledTimes(1);
    // Payment does not skip seller acceptance: the order stays pending.
    expect(tx.order.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { logs: { create: { title: 'Payment received' } } },
      }),
    );
    expect(tx.notification.createMany).toHaveBeenCalledWith({
      data: [expect.objectContaining({ user_id: 'seller-id' })],
    });
    expect(tx.notification.createMany).toHaveBeenCalledWith({
      data: [expect.objectContaining({ user_id: 'buyer-id' })],
    });
  });

  it('rejects a signed success event when its amount does not match', async () => {
    process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test';
    const currentPayment = { ...payment, provider_payment_id: 'pi_123' };
    const prisma = {
      payment: { findUnique: jest.fn().mockResolvedValue(currentPayment) },
      $transaction: jest.fn(),
    };
    const event = {
      type: 'payment_intent.succeeded',
      data: {
        object: {
          id: 'pi_123',
          amount: 100,
          amount_received: 100,
          currency: 'usd',
          metadata: { payment_id: 'payment-id' },
        },
      },
    };
    const service = new PaymentService(prisma as never);
    setStripe(service, {
      webhooks: { constructEvent: jest.fn().mockReturnValue(event) },
    });

    await expect(
      service.handleWebhook(Buffer.from('{}'), 'valid-signature'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('keeps an asynchronous refund pending until Stripe confirms it', async () => {
    const paidPayment = {
      ...payment,
      status: 'SUCCEEDED',
      provider_payment_id: 'pi_123',
    };
    const tx = {
      payment: { update: jest.fn().mockResolvedValue({}) },
      refundRequest: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    };
    const prisma = {
      payment: {
        findFirst: jest.fn().mockResolvedValue(paidPayment),
        findUnique: jest.fn().mockResolvedValue(paidPayment),
        update: jest.fn().mockResolvedValue({}),
      },
      $transaction: jest.fn(
        async (callback: (client: typeof tx) => Promise<unknown>) =>
          callback(tx),
      ),
    };
    const refund = {
      id: 're_123',
      payment_intent: 'pi_123',
      amount: 1299,
      status: 'pending',
    };
    const create = jest.fn().mockResolvedValue(refund);
    const service = new PaymentService(prisma as never);
    setStripe(service, { refunds: { create, retrieve: jest.fn() } });

    await expect(service.refundOrder('order-id')).resolves.toEqual({
      status: 'pending',
      completed: false,
    });
    expect(tx.payment.update).toHaveBeenCalledWith({
      where: { id: 'payment-id' },
      data: {
        provider_refund_id: 're_123',
        status: 'REFUND_PENDING',
      },
    });
    expect(tx.refundRequest.updateMany).toHaveBeenCalledWith({
      where: { order_id: 'order-id' },
      data: { status: 'APPROVED' },
    });
  });
});

describe('store refund notifications', () => {
  it('ends a promoted placement after an authenticated Google full void', async () => {
    const previousAudience = process.env.GOOGLE_RTDN_AUDIENCE;
    const previousEmail = process.env.GOOGLE_RTDN_SERVICE_ACCOUNT_EMAIL;
    const previousPackage = process.env.GOOGLE_PLAY_PACKAGE_NAME;
    process.env.GOOGLE_RTDN_AUDIENCE = 'https://api.example.com/google';
    process.env.GOOGLE_RTDN_SERVICE_ACCOUNT_EMAIL = 'push@example.com';
    process.env.GOOGLE_PLAY_PACKAGE_NAME = 'com.zhalen.zegify';
    const verify = jest.spyOn(OAuth2Client.prototype, 'verifyIdToken').mockResolvedValue({
      getPayload: () => ({ email: 'push@example.com', email_verified: true }),
    } as never);
    const tx = {
      payment: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      promotionSubscription: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    };
    const prisma = {
      payment: { findUnique: jest.fn().mockResolvedValue({
        id: 'payment-id', promotion_id: 'promotion-id', provider: 'google',
      }) },
      $transaction: jest.fn(async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx)),
    };
    const payload = Buffer.from(JSON.stringify({
      packageName: 'com.zhalen.zegify',
      voidedPurchaseNotification: { productType: 2, refundType: 1, purchaseToken: 'token' },
    })).toString('base64');
    try {
      const service = new PaymentService(prisma as never);
      await expect(service.handleGoogleNotification('Bearer signed', { message: { data: payload } }))
        .resolves.toEqual({ received: true });
      expect(prisma.payment.findUnique).toHaveBeenCalledWith({
        where: { provider_payment_id: 'google:token' },
        select: { id: true, promotion_id: true, provider: true },
      });
      expect(tx.payment.updateMany).toHaveBeenCalledWith({
        where: { id: 'payment-id', status: 'SUCCEEDED' }, data: { status: 'REFUNDED' },
      });
      expect(tx.promotionSubscription.updateMany).toHaveBeenCalledWith(expect.objectContaining({
        where: { id: 'promotion-id', status: 'ACTIVE' },
      }));
    } finally {
      verify.mockRestore();
      if (previousAudience === undefined) delete process.env.GOOGLE_RTDN_AUDIENCE;
      else process.env.GOOGLE_RTDN_AUDIENCE = previousAudience;
      if (previousEmail === undefined) delete process.env.GOOGLE_RTDN_SERVICE_ACCOUNT_EMAIL;
      else process.env.GOOGLE_RTDN_SERVICE_ACCOUNT_EMAIL = previousEmail;
      if (previousPackage === undefined) delete process.env.GOOGLE_PLAY_PACKAGE_NAME;
      else process.env.GOOGLE_PLAY_PACKAGE_NAME = previousPackage;
    }
  });
});

describe('Google purchase notifications', () => {
  const previous = { ...process.env };
  const purchasePayload = Buffer.from(JSON.stringify({
    packageName: 'com.zhalen.zegify',
    oneTimeProductNotification: { notificationType: 1, purchaseToken: 'token', sku: 'promo_pro' },
  })).toString('base64');

  beforeEach(() => {
    process.env.GOOGLE_RTDN_AUDIENCE = 'https://api.example.com/google';
    process.env.GOOGLE_RTDN_SERVICE_ACCOUNT_EMAIL = 'push@example.com';
    process.env.GOOGLE_PLAY_PACKAGE_NAME = 'com.zhalen.zegify';
    process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON = '{}';
    jest.spyOn(OAuth2Client.prototype, 'verifyIdToken').mockResolvedValue({
      getPayload: () => ({ email: 'push@example.com', email_verified: true }),
    } as never);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    process.env = { ...previous };
  });

  function mockPurchase(service: PaymentService, purchase: object) {
    jest.spyOn(service as never, 'getGooglePurchase').mockResolvedValue({
      client: { request: jest.fn() },
      purchase: { state: 'PURCHASED', productIds: ['promo_pro'], ...purchase },
    } as never);
  }

  it('acknowledges an unlinked purchase instead of forcing endless redelivery', async () => {
    const prisma = { payment: { findUnique: jest.fn().mockResolvedValue(null) } };
    const service = new PaymentService(prisma as never);
    mockPurchase(service, {});
    await expect(service.handleGoogleNotification('Bearer signed', { message: { data: purchasePayload } }))
      .resolves.toEqual({ received: true });
  });

  it('links and activates a purchase tagged with the promotion id as account id', async () => {
    const promotion = { id: 'promotion-id', seller_id: 'seller-id', plan: 'PRO', price: 30 };
    const prisma = {
      payment: { findUnique: jest.fn().mockResolvedValue(null), upsert: jest.fn() },
      promotionSubscription: { findFirst: jest.fn().mockResolvedValue(promotion) },
    };
    const service = new PaymentService(prisma as never);
    mockPurchase(service, { obfuscatedAccountId: 'promotion-id' });
    const fulfill = jest.spyOn(service as never, 'fulfillStorePromotion').mockResolvedValue(undefined as never);
    await service.handleGoogleNotification('Bearer signed', { message: { data: purchasePayload } });
    expect(prisma.promotionSubscription.findFirst).toHaveBeenCalledWith({
      where: { id: 'promotion-id', plan: 'PRO', status: 'PENDING_PAYMENT' },
    });
    expect(prisma.payment.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { promotion_id: 'promotion-id' },
      create: expect.objectContaining({ user_id: 'seller-id', provider: 'google' }),
    }));
    expect(fulfill).toHaveBeenCalledWith('google', 'google:token', 'promo_pro');
  });

  it('still accepts the legacy seller account id plus promotion profile id tags', async () => {
    const promotion = { id: 'promotion-id', seller_id: 'seller-id', plan: 'PRO', price: 30 };
    const prisma = {
      payment: { findUnique: jest.fn().mockResolvedValue(null), upsert: jest.fn() },
      promotionSubscription: { findFirst: jest.fn().mockResolvedValue(promotion) },
    };
    const service = new PaymentService(prisma as never);
    mockPurchase(service, { obfuscatedAccountId: 'seller-id', obfuscatedProfileId: 'promotion-id' });
    jest.spyOn(service as never, 'fulfillStorePromotion').mockResolvedValue(undefined as never);
    await service.handleGoogleNotification('Bearer signed', { message: { data: purchasePayload } });
    expect(prisma.promotionSubscription.findFirst).toHaveBeenCalledWith({
      where: { id: 'promotion-id', seller_id: 'seller-id', plan: 'PRO', status: 'PENDING_PAYMENT' },
    });
  });

  it('asks Pub/Sub to retry when Google Play cannot be reached', async () => {
    const service = new PaymentService({} as never);
    jest.spyOn(service as never, 'getGooglePurchase').mockRejectedValue(new Error('timeout') as never);
    await expect(service.handleGoogleNotification('Bearer signed', { message: { data: purchasePayload } }))
      .rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('acknowledges a permanent Play API failure so the message stops redelivering', async () => {
    const service = new PaymentService({} as never);
    jest.spyOn(service as never, 'getGooglePurchase').mockRejectedValue(
      Object.assign(new Error('insufficient permissions'), { response: { status: 403 } }) as never,
    );
    await expect(service.handleGoogleNotification('Bearer signed', { message: { data: purchasePayload } }))
      .resolves.toEqual({ received: true });
  });

  it('activates the promotion when the app confirms a Google purchase', async () => {
    const promotion = { id: 'promotion-id', seller_id: 'seller-id', plan: 'PRO', price: 30, status: 'PENDING_PAYMENT' };
    const prisma = {
      payment: { findUnique: jest.fn().mockResolvedValue(null), upsert: jest.fn() },
      promotionSubscription: { findFirst: jest.fn().mockResolvedValue(promotion), findUnique: jest.fn().mockResolvedValue(promotion) },
    };
    const service = new PaymentService(prisma as never);
    mockPurchase(service, { obfuscatedAccountId: 'promotion-id' });
    const fulfill = jest.spyOn(service as never, 'fulfillStorePromotion').mockResolvedValue(undefined as never);
    await service.confirmGooglePromotion('seller-id', 'promotion-id', 'token-1234567890abcdef');
    expect(fulfill).toHaveBeenCalledWith('google', 'google:token-1234567890abcdef', 'promo_pro');
  });

  it('rejects a Google purchase tagged for a different promotion', async () => {
    const promotion = { id: 'promotion-id', seller_id: 'seller-id', plan: 'PRO', price: 30, status: 'PENDING_PAYMENT' };
    const prisma = {
      payment: { findUnique: jest.fn().mockResolvedValue(null) },
      promotionSubscription: { findFirst: jest.fn().mockResolvedValue(promotion) },
    };
    const service = new PaymentService(prisma as never);
    mockPurchase(service, { obfuscatedAccountId: 'other-promotion' });
    await expect(service.confirmGooglePromotion('seller-id', 'promotion-id', 'token-1234567890abcdef'))
      .rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('Apple promotion confirmation', () => {
  it('activates the promotion once the transaction is verified', async () => {
    const promotion = { id: 'promotion-id', seller_id: 'seller-id', plan: 'PRO', price: 30, status: 'PENDING_PAYMENT' };
    const prisma = {
      payment: { findUnique: jest.fn().mockResolvedValue(null), upsert: jest.fn() },
      promotionSubscription: { findFirst: jest.fn().mockResolvedValue(promotion), findUnique: jest.fn().mockResolvedValue(promotion) },
    };
    const service = new PaymentService(prisma as never);
    jest.spyOn(service as never, 'getAppleTransaction').mockResolvedValue({
      transactionId: '2000001', productId: 'com.zhalen.zegify.promo.pro', price: 39990, currency: 'USD',
    } as never);
    const fulfill = jest.spyOn(service as never, 'fulfillStorePromotion').mockResolvedValue(undefined as never);
    await service.confirmApplePromotion('seller-id', 'promotion-id', '2000001');
    expect(prisma.payment.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({ provider: 'apple', amount: 39.99, currency: 'usd' }),
    }));
    expect(fulfill).toHaveBeenCalledWith('apple', '2000001', 'com.zhalen.zegify.promo.pro');
  });
});

describe('seller transfers', () => {
  const order = {
    id: 'order-id', status: 'completed', refund: null, seller_transfer: null,
    payment: { status: 'SUCCEEDED', currency: 'usd', provider_payment_id: 'pi_123' },
    items: [{ seller_id: 'seller-id', item_unit_price: 10, item_quantity: '2' }],
  };
  const record = {
    id: 'ledger-id', order_id: 'order-id', status: 'PENDING',
    stripe_account_id: 'acct_123', charge_id: 'ch_123', currency: 'usd', amount_minor: 1930,
  };

  it('sends item subtotal minus the actual Stripe processing fee after completion', async () => {
    const prisma = {
      order: { findUnique: jest.fn().mockResolvedValue(order) },
      user: { findUnique: jest.fn().mockResolvedValue({ id: 'seller-id', stripe_account_id: 'acct_123' }) },
      sellerTransfer: {
        upsert: jest.fn().mockResolvedValue(record),
        update: jest.fn().mockResolvedValue({ ...record, status: 'TRANSFERRED', transfer_id: 'tr_123' }),
      },
    };
    const create = jest.fn().mockResolvedValue({ id: 'tr_123', amount: 1930, currency: 'usd' });
    const service = new PaymentService(prisma as never);
    setStripe(service, {
      accounts: { retrieve: jest.fn().mockResolvedValue({ details_submitted: true, charges_enabled: true, payouts_enabled: true }) },
      paymentIntents: { retrieve: jest.fn().mockResolvedValue({ status: 'succeeded', latest_charge: {
        id: 'ch_123', balance_transaction: { currency: 'usd', fee: 70 },
      } }) },
      transfers: { list: jest.fn().mockResolvedValue({ data: [] }), create },
    });
    await expect(service.transferCompletedOrder('order-id')).resolves.toMatchObject({ status: 'TRANSFERRED' });
    expect(prisma.sellerTransfer.upsert).toHaveBeenCalledWith(expect.objectContaining({ create: expect.objectContaining({
      subtotal_minor: 2000, processing_fee_minor: 70, amount_minor: 1930,
    }) }));
    expect(create).toHaveBeenCalledWith(expect.objectContaining({
      amount: 1930, destination: 'acct_123', source_transaction: 'ch_123',
    }), { idempotencyKey: 'seller-transfer-ledger-id' });
  });

  it('rejects a refund before creating a transfer', async () => {
    const prisma = { order: { findUnique: jest.fn().mockResolvedValue({ ...order, refund: { id: 'refund-id' } }) } };
    const service = new PaymentService(prisma as never);
    await expect(service.transferCompletedOrder('order-id')).rejects.toBeInstanceOf(BadRequestException);
  });
});
