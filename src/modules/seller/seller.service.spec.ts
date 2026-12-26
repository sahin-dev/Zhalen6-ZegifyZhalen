jest.mock('../../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

import { BadRequestException } from '@nestjs/common';
import { SellerService } from './seller.service';

describe('SellerService', () => {
  it('creates a signed refresh URL and renews an expired Stripe account link for the same seller', async () => {
    const priorOrigin = process.env.APP_PUBLIC_URL;
    const priorSecret = process.env.STRIPE_ONBOARDING_STATE_SECRET;
    process.env.APP_PUBLIC_URL = 'https://api.example.test';
    process.env.STRIPE_ONBOARDING_STATE_SECRET = 's'.repeat(40);
    const prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue({
          email: 'seller@example.test',
          stripe_account_id: null,
        }),
        findFirst: jest
          .fn()
          .mockResolvedValue({ stripe_account_id: 'acct_123' }),
        update: jest.fn().mockResolvedValue({}),
      },
    };
    const createLink = jest
      .fn()
      .mockResolvedValue({ url: 'https://connect.stripe.com/test' });
    const stripe = {
      accounts: { create: jest.fn().mockResolvedValue({ id: 'acct_123' }) },
      accountLinks: { create: createLink },
    };
    const clients = {
      getActive: jest.fn().mockResolvedValue({ config: { id: 'env' }, stripe }),
      resolveId: (id?: string | null) => id || 'env',
    };
    Object.assign(prisma, {
      stripeAccountRemoval: { count: jest.fn().mockResolvedValue(0) },
    });
    const service = new SellerService(
      prisma as never,
      clients as never,
      {} as never,
    );
    try {
      await expect(service.stripeOnboarding('seller-id')).resolves.toEqual({
        url: 'https://connect.stripe.com/test',
        account_id: 'acct_123',
      });
      const firstLink = createLink.mock.calls[0][0];
      expect(firstLink.return_url).toBe(
        'https://api.example.test/api/v1/sellers/stripe/return',
      );
      const state = new URL(firstLink.refresh_url).searchParams.get('state')!;
      await expect(service.refreshStripeOnboarding(state)).resolves.toBe(
        'https://connect.stripe.com/test',
      );
      expect(createLink).toHaveBeenCalledTimes(2);
      expect(createLink.mock.calls[1][0].account).toBe('acct_123');
      await expect(
        service.refreshStripeOnboarding(`${state}bad`),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(createLink).toHaveBeenCalledTimes(2);
      const future = Date.now() + 31 * 60 * 1000;
      const clock = jest.spyOn(Date, 'now').mockReturnValue(future);
      try {
        await expect(
          service.refreshStripeOnboarding(state),
        ).rejects.toBeInstanceOf(BadRequestException);
      } finally {
        clock.mockRestore();
      }
      expect(createLink).toHaveBeenCalledTimes(2);
    } finally {
      if (priorOrigin === undefined) delete process.env.APP_PUBLIC_URL;
      else process.env.APP_PUBLIC_URL = priorOrigin;
      if (priorSecret === undefined)
        delete process.env.STRIPE_ONBOARDING_STATE_SECRET;
      else process.env.STRIPE_ONBOARDING_STATE_SECRET = priorSecret;
    }
  });

  it('returns pending profiles with reviewable documents and safe seller fields', async () => {
    const prisma = {
      businessProfile: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const service = new SellerService(prisma as never, {} as never, {} as never);

    await service.listPending();

    const query = prisma.businessProfile.findMany.mock.calls[0][0];
    expect(query.include.seller.select.seller_documents).toBeDefined();
    expect(query.include.seller.select.hashed_password).toBeUndefined();
  });

  it('approves a profile and its documents atomically and notifies the seller', async () => {
    const tx = {
      businessProfile: {
        update: jest.fn().mockResolvedValue({
          seller_id: 'seller-id',
          status: 'APPROVED',
        }),
      },
      sellerDocument: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findMany: jest
          .fn()
          .mockResolvedValue([
            { type: 'BUSINESS_LICENSE', status: 'APPROVED' },
          ]),
      },
      notification: { create: jest.fn().mockResolvedValue({}) },
    };
    const prisma = {
      businessProfile: {
        findUnique: jest.fn().mockResolvedValue({ id: 'profile-id' }),
      },
      $transaction: jest.fn(
        async (callback: (client: typeof tx) => Promise<unknown>) =>
          callback(tx),
      ),
    };
    const service = new SellerService(prisma as never, {} as never, {} as never);

    const result = await service.review('seller-id', { status: 'APPROVED' });

    expect(tx.businessProfile.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { status: 'APPROVED', rejection_reason: null },
      }),
    );
    expect(tx.sellerDocument.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { status: 'APPROVED', rejection_reason: null },
      }),
    );
    expect(tx.notification.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        user_id: 'seller-id',
        type: 'seller_verification_updated',
      }),
    });
    expect(result).toEqual({
      profile: { seller_id: 'seller-id', status: 'APPROVED' },
      documents: [{ type: 'BUSINESS_LICENSE', status: 'APPROVED' }],
    });
  });

  it('requires an explanation when rejecting a seller', async () => {
    const service = new SellerService({} as never, {} as never, {} as never);

    await expect(
      service.review('seller-id', { status: 'REJECTED' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('ranks paid seller products by units sold and revenue', async () => {
    const highUnitsProduct = { id: 'high-units', title: 'High units' };
    const highValueProduct = { id: 'high-value', title: 'High value' };
    const prisma = {
      orderItem: {
        findMany: jest.fn().mockResolvedValue([
          {
            product: highUnitsProduct,
            item_quantity: '2',
            item_unit_price: 12.5,
            order: { id: 'order-one' },
          },
          {
            product: highUnitsProduct,
            item_quantity: '1',
            item_unit_price: 12.5,
            order: { id: 'order-two' },
          },
          {
            product: highValueProduct,
            item_quantity: '1',
            item_unit_price: 50,
            order: { id: 'order-three' },
          },
        ]),
      },
    };
    const service = new SellerService(prisma as never, {} as never, {} as never);

    const result = await service.getTopDeals('seller-id', 1, 5);

    expect(result.data).toEqual([
      {
        rank: 1,
        product: highValueProduct,
        units_sold: 1,
        order_count: 1,
        order_value: 50,
        gross_revenue: 50,
      },
      {
        rank: 2,
        product: highUnitsProduct,
        units_sold: 3,
        order_count: 2,
        order_value: 37.5,
        gross_revenue: 37.5,
      },
    ]);
    expect(result.meta.sorted_by).toBe('order_value_desc');
    const secondPage = await service.getTopDeals('seller-id', 2, 1);
    expect(secondPage.data).toEqual([
      {
        rank: 2,
        product: highUnitsProduct,
        units_sold: 3,
        order_count: 2,
        order_value: 37.5,
        gross_revenue: 37.5,
      },
    ]);
    expect(secondPage.meta.page).toBe(2);
    expect(secondPage.meta.limit).toBe(1);
    expect(secondPage.meta.totalPages).toBe(2);
    expect(secondPage.meta.hasNextPage).toBe(false);
    expect(secondPage.meta.hasPreviousPage).toBe(true);
    expect(prisma.orderItem.findMany).toHaveBeenCalledTimes(2);
  });
});
