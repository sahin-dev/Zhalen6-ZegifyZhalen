jest.mock('../../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

import { ServiceUnavailableException } from '@nestjs/common';
import { StripeAccountRemovalService } from './stripe-account-removal.service';

const removal = {
  id: 'removal-id',
  seller_id: 'seller-id',
  stripe_account_id: 'acct_old',
  stripe_config_id: 'old-config',
  status: 'PROCESSING',
  attempts: 1,
  unlinkedAt: null,
};

function setup(stripe: Record<string, unknown>, claimed = 1) {
  const tx = {
    user: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    stripeAccountRemoval: {
      update: jest.fn(async ({ data }) => ({ ...removal, ...data })),
    },
    notification: {
      create: jest.fn(async ({ data }) => ({ id: 'notification-id', ...data })),
    },
  };
  const prisma = {
    stripeAccountRemoval: {
      updateMany: jest.fn().mockResolvedValue({ count: claimed }),
      findUnique: jest.fn().mockResolvedValue(removal),
      update: jest.fn(async ({ data }) => ({ ...removal, ...data })),
    },
    $transaction: jest.fn(async (callback: (client: typeof tx) => unknown) =>
      callback(tx),
    ),
  };
  const clients = { forConfig: jest.fn().mockResolvedValue(stripe) };
  const push = { sendToUser: jest.fn().mockResolvedValue(undefined) };
  const service = new StripeAccountRemovalService(
    prisma as never,
    clients as never,
    push as never,
  );
  return { service, prisma, tx, clients, push };
}

function stripeWith(overrides: Record<string, unknown> = {}) {
  return {
    payouts: {
      list: jest.fn().mockResolvedValue({ data: [] }),
      create: jest.fn(async (params: { amount: number; currency: string }) => ({
        id: `po_${params.currency}`,
        amount: params.amount,
        currency: params.currency,
        status: 'pending',
      })),
    },
    balance: {
      retrieve: jest.fn().mockResolvedValue({
        available: [
          { currency: 'usd', amount: 5000 },
          { currency: 'eur', amount: 0 },
        ],
        pending: [{ currency: 'usd', amount: 1200 }],
      }),
    },
    accounts: { update: jest.fn().mockResolvedValue({}) },
    ...overrides,
  };
}

describe('StripeAccountRemovalService', () => {
  it('pays the available balance to the bank, keeps pending funds flowing and unlinks the seller', async () => {
    const stripe = stripeWith();
    const { service, tx, clients, push } = setup(stripe);

    const result = await service.process('removal-id', true);

    // The old platform's key is used, not the active one.
    expect(clients.forConfig).toHaveBeenCalledWith('old-config');
    expect(stripe.payouts.create).toHaveBeenCalledTimes(1);
    expect(stripe.payouts.create).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 5000,
        currency: 'usd',
        metadata: { removal_id: 'removal-id', seller_id: 'seller-id' },
      }),
      {
        stripeAccount: 'acct_old',
        idempotencyKey: 'stripe-removal-removal-id-1-usd',
      },
    );
    expect(stripe.accounts.update).toHaveBeenCalledWith('acct_old', {
      settings: { payouts: { schedule: { interval: 'daily' } } },
    });
    expect(tx.user.updateMany).toHaveBeenCalledWith({
      where: { id: 'seller-id', stripe_account_id: 'acct_old' },
      data: { stripe_account_id: null, stripe_config_id: null },
    });
    expect(result).toMatchObject({
      status: 'COMPLETED',
      payouts: [
        {
          currency: 'usd',
          amount_minor: 5000,
          payout_id: 'po_usd',
          status: 'pending',
        },
      ],
      pending_balance: [{ currency: 'usd', amount_minor: 1200 }],
    });
    expect(push.sendToUser).toHaveBeenCalledWith(
      'seller-id',
      expect.objectContaining({ title: 'Stripe payout account disconnected' }),
      expect.anything(),
    );
  });

  it('still unlinks the seller when Stripe refuses the payout, and records it for retry', async () => {
    const stripe = stripeWith();
    stripe.payouts.create = jest.fn().mockRejectedValue(
      Object.assign(new Error('No external account in usd'), {
        type: 'StripeInvalidRequestError',
        statusCode: 400,
      }),
    );
    const { service, tx } = setup(stripe);

    const result = await service.process('removal-id', true);

    expect(tx.user.updateMany).toHaveBeenCalled();
    expect(result).toMatchObject({
      status: 'PAYOUT_FAILED',
      payouts: [
        expect.objectContaining({
          status: 'failed',
          payout_id: null,
          error: 'No external account in usd',
        }),
      ],
    });
  });

  it('requeues on a temporary Stripe outage without unlinking', async () => {
    const stripe = stripeWith({
      balance: {
        retrieve: jest.fn().mockRejectedValue(
          Object.assign(new Error('socket hang up'), {
            type: 'StripeConnectionError',
          }),
        ),
      },
    });
    const { service, prisma } = setup(stripe);

    await expect(service.process('removal-id', true)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.stripeAccountRemoval.update).toHaveBeenCalledWith({
      where: { id: 'removal-id' },
      data: expect.objectContaining({ status: 'QUEUED', locked_at: null }),
    });
  });

  it('does not pay twice when a retry finds the payout of an interrupted attempt', async () => {
    const stripe = stripeWith({
      balance: {
        retrieve: jest.fn().mockResolvedValue({
          available: [{ currency: 'usd', amount: 0 }],
          pending: [],
        }),
      },
    });
    stripe.payouts.list = jest.fn().mockResolvedValue({
      data: [
        {
          id: 'po_earlier',
          amount: 5000,
          currency: 'usd',
          status: 'in_transit',
          metadata: { removal_id: 'removal-id' },
        },
        {
          id: 'po_unrelated',
          amount: 10,
          currency: 'usd',
          status: 'paid',
          metadata: {},
        },
      ],
    });
    const { service } = setup(stripe);

    const result = await service.process('removal-id', true);

    expect(stripe.payouts.create).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      status: 'COMPLETED',
      payouts: [expect.objectContaining({ payout_id: 'po_earlier' })],
    });
  });

  it('leaves a removal alone when another worker holds it', async () => {
    const stripe = stripeWith();
    const { service, clients } = setup(stripe, 0);

    await service.process('removal-id', true);

    expect(clients.forConfig).not.toHaveBeenCalled();
    expect(stripe.payouts.create).not.toHaveBeenCalled();
  });
});
