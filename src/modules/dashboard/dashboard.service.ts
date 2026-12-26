import { Injectable, Optional } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { StripeClientService } from '../stripe-config/stripe-client.service';

@Injectable()
export class DashboardService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly stripeClients?: StripeClientService,
  ) {}

  /** Reporting currency follows the active Stripe configuration. */
  private async currency() {
    if (this.stripeClients) return this.stripeClients.activeCurrency();
    return process.env.STRIPE_CURRENCY?.trim().toLowerCase() || 'usd';
  }

  async getSummary() {
    const currency = await this.currency();
    const now = new Date();
    const [
      totalUsers,
      totalSellers,
      promotedProducts,
      totalCategories,
      totalOrders,
      revenue,
    ] = await Promise.all([
      this.prisma.user.count({
        where: { role: 'BUYER', deletedAt: null },
      }),
      this.prisma.user.count({
        where: { role: 'SELLER', deletedAt: null },
      }),
      this.prisma.product.count({
        where: {
          is_published: true,
          promotion_products: {
            some: {
              promotion: {
                is: { status: 'ACTIVE', endsAt: { gt: now } },
              },
            },
          },
        },
      }),
      this.prisma.productCategory.count(),
      this.prisma.order.count(),
      this.prisma.payment.aggregate({
        where: { status: 'SUCCEEDED', currency },
        _sum: { amount: true },
      }),
    ]);

    return {
      data: {
        total_users: totalUsers,
        total_sellers: totalSellers,
        total_promoted_products: promotedProducts,
        total_categories: totalCategories,
        total_orders: totalOrders,
        total_revenue: Number((revenue._sum.amount ?? 0).toFixed(2)),
        currency: currency.toUpperCase(),
      },
    };
  }

  async getGrowth(year: number) {
    const start = new Date(Date.UTC(year, 0, 1));
    const end = new Date(Date.UTC(year + 1, 0, 1));
    const currency = await this.currency();
    // Prisma's raw aggregation API takes Extended JSON, hence `$date`.
    const range = {
      $gte: { $date: start.toISOString() },
      $lt: { $date: end.toISOString() },
    };
    const monthlyUserCounts = (role: 'BUYER' | 'SELLER') =>
      this.prisma.user.aggregateRaw({
        pipeline: [
          { $match: { role, deletedAt: null, createdAt: range } },
          { $group: { _id: { $month: '$createdAt' }, count: { $sum: 1 } } },
          { $project: { _id: 0, month: '$_id', count: 1 } },
          { $sort: { month: 1 } },
        ],
      });
    const [users, sellers, earnings] = await Promise.all([
      monthlyUserCounts('BUYER'),
      monthlyUserCounts('SELLER'),
      this.prisma.payment.aggregateRaw({
        pipeline: [
          { $match: { status: 'SUCCEEDED', currency, updatedAt: range } },
          {
            $group: {
              _id: { $month: '$updatedAt' },
              total: { $sum: '$amount' },
            },
          },
          { $project: { _id: 0, month: '$_id', total: 1 } },
          { $sort: { month: 1 } },
        ],
      }),
    ]);

    return {
      data: { users, sellers, earnings, currency: currency.toUpperCase() },
    };
  }

  async getReviewStats() {
    const grouped = await this.prisma.businessProfile.groupBy({
      by: ['status'],
      _count: true,
    });
    const count = (status: string) =>
      grouped.find((item) => item.status === status)?._count ?? 0;
    const pending = count('PENDING');
    const approved = count('APPROVED');
    const rejected = count('REJECTED');

    return {
      data: {
        pending_count: pending,
        approved_count: approved,
        rejected_count: rejected,
        total_count: pending + approved + rejected,
      },
    };
  }
}
