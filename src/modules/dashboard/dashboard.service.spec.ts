jest.mock('../../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));
import { DashboardService } from './dashboard.service';
import type { PrismaService } from '../../prisma/prisma.service';

describe('DashboardService', () => {
  const prisma = {
    user: { count: jest.fn(), aggregateRaw: jest.fn() },
    product: { count: jest.fn() },
    productCategory: { count: jest.fn() },
    order: { count: jest.fn() },
    payment: { aggregate: jest.fn(), aggregateRaw: jest.fn() },
    businessProfile: { groupBy: jest.fn() },
  };
  const service = new DashboardService(prisma as unknown as PrismaService);
  const originalCurrency = process.env.STRIPE_CURRENCY;

  afterEach(() => {
    jest.clearAllMocks();
    if (originalCurrency === undefined) {
      delete process.env.STRIPE_CURRENCY;
    } else {
      process.env.STRIPE_CURRENCY = originalCurrency;
    }
  });

  it('returns database-backed summary metrics in the configured currency', async () => {
    process.env.STRIPE_CURRENCY = ' EUR ';
    prisma.user.count.mockImplementation((args: { where: { role: string } }) =>
      Promise.resolve(args.where.role === 'BUYER' ? 17 : 6),
    );
    prisma.product.count.mockResolvedValue(4);
    prisma.productCategory.count.mockResolvedValue(8);
    prisma.order.count.mockResolvedValue(23);
    prisma.payment.aggregate.mockResolvedValue({ _sum: { amount: 1250.5 } });

    await expect(service.getSummary()).resolves.toEqual({
      data: {
        total_users: 17,
        total_sellers: 6,
        total_promoted_products: 4,
        total_categories: 8,
        total_orders: 23,
        total_revenue: 1250.5,
        currency: 'EUR',
      },
    });
    expect(prisma.payment.aggregate).toHaveBeenCalledWith({
      where: { status: 'SUCCEEDED', currency: 'eur' },
      _sum: { amount: true },
    });
  });

  it('returns monthly growth series and normalized payment currency', async () => {
    process.env.STRIPE_CURRENCY = 'gbp';
    prisma.user.aggregateRaw
      .mockResolvedValueOnce([{ month: 1, count: 3 }])
      .mockResolvedValueOnce([{ month: 2, count: 1 }]);
    prisma.payment.aggregateRaw.mockResolvedValueOnce([
      { month: 3, total: 725.25 },
    ]);

    await expect(service.getGrowth(2026)).resolves.toEqual({
      data: {
        users: [{ month: 1, count: 3 }],
        sellers: [{ month: 2, count: 1 }],
        earnings: [{ month: 3, total: 725.25 }],
        currency: 'GBP',
      },
    });
    expect(prisma.user.aggregateRaw).toHaveBeenCalledTimes(2);
    const [earningsArgs] = prisma.payment.aggregateRaw.mock.calls[0] as [
      { pipeline: Array<{ $match?: Record<string, unknown> }> },
    ];
    expect(earningsArgs.pipeline[0].$match).toMatchObject({
      status: 'SUCCEEDED',
      currency: 'gbp',
      updatedAt: {
        $gte: { $date: '2026-01-01T00:00:00.000Z' },
        $lt: { $date: '2027-01-01T00:00:00.000Z' },
      },
    });
  });

  it('reports seller application totals from stored review statuses', async () => {
    prisma.businessProfile.groupBy.mockResolvedValue([
      { status: 'PENDING', _count: 3 },
      { status: 'APPROVED', _count: 7 },
      { status: 'REJECTED', _count: 2 },
    ]);

    await expect(service.getReviewStats()).resolves.toEqual({
      data: {
        pending_count: 3,
        approved_count: 7,
        rejected_count: 2,
        total_count: 12,
      },
    });
  });
});
