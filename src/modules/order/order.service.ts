import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { PaginationQueryDto, PaginatedResponseDto } from '../../common/dtos';
import { FirebaseMessagingProvider } from '../../common/providers/firebase-messaging.provider';
import { PaginationService } from '../../common/services/pagination.service';
import { PrismaService } from '../../prisma/prisma.service';
import { OrderStatus, Prisma } from '../../../generated/prisma/client';
import {
  CreateOrderDto,
  CreateRefundDto,
  ReviewRefundDto,
  RefundQueryDto,
  UpdateOrderStatusDto,
} from './dto/create-order.dto';
import { PaymentService } from '../payment/payment.service';
import { notifyOrderUpdate, shortOrderId } from './order-notifications';

type OrderStatusValue = `${OrderStatus}`;

/**
 * Allowed status changes. Payment success does not change the status: a paid
 * `pending` order waits for the seller to accept it, then it moves through
 * `on_the_way` before completion. Legacy rows may still be in
 * `waiting_for_admin_approval`/`approved`, so those remain completable.
 */
const SELLER_TRANSITIONS: Partial<
  Record<OrderStatusValue, OrderStatusValue[]>
> = {
  pending: ['accepted', 'rejected'],
  accepted: ['on_the_way', 'cancelled'],
  on_the_way: ['completed'],
  waiting_for_admin_approval: ['completed'],
  approved: ['completed'],
};
const ADMIN_TRANSITIONS: Partial<Record<OrderStatusValue, OrderStatusValue[]>> =
  {
    pending: ['accepted', 'rejected'],
    accepted: ['on_the_way', 'rejected'],
    on_the_way: ['completed'],
    waiting_for_admin_approval: ['approved', 'completed', 'rejected'],
    approved: ['completed', 'rejected'],
  };
const PAID_STATUSES = ['SUCCEEDED', 'REFUND_PENDING', 'REFUNDED'] as const;
const STATUS_LABELS: Partial<Record<OrderStatusValue, string>> = {
  accepted: 'accepted by the seller',
  on_the_way: 'on the way',
  completed: 'completed',
  approved: 'approved',
  rejected: 'rejected',
  cancelled: 'cancelled',
};
const EXPIRY_SWEEP_INTERVAL_MS = 5 * 60 * 1000;

@Injectable()
export class OrderService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OrderService.name);
  private expiryTimer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly pagination: PaginationService,
    private readonly payments: PaymentService,
    @Optional()
    private readonly firebaseMessaging?: FirebaseMessagingProvider,
  ) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test' || this.paymentTimeoutMinutes() <= 0) {
      return;
    }
    this.expiryTimer = setInterval(() => {
      this.expireUnpaidOrders().catch((error: unknown) =>
        this.logger.error('Unpaid order expiry sweep failed', error),
      );
    }, EXPIRY_SWEEP_INTERVAL_MS);
    this.expiryTimer.unref();
  }

  onModuleDestroy() {
    if (this.expiryTimer) clearInterval(this.expiryTimer);
  }

  async quote(userId: string) {
    const configuredDeliveryFee = Number(process.env.DELIVERY_FEE ?? 0);
    const deliveryFee = Number.isFinite(configuredDeliveryFee)
      ? configuredDeliveryFee
      : 0;
    const cart = await this.prisma.cart.findUnique({
      where: { user_id: userId },
      include: { cart_items: { include: { product: true } } },
    });
    if (!cart?.cart_items.length) {
      return { subtotal: 0, delivery_fee: 0, total: 0 };
    }
    const sellerCount = new Set(
      cart.cart_items.map((item) => item.product.seller_id),
    ).size;
    const subtotal = cart.cart_items.reduce(
      (sum, item) => sum + item.product.price * item.quantity,
      0,
    );
    const totalDeliveryFee = deliveryFee * sellerCount;
    return {
      subtotal: Number(subtotal.toFixed(2)),
      delivery_fee: Number(totalDeliveryFee.toFixed(2)),
      total: Number((subtotal + totalDeliveryFee).toFixed(2)),
    };
  }

  async checkout(userId: string, dto: CreateOrderDto) {
    const configuredDeliveryFee = Number(process.env.DELIVERY_FEE ?? 0);
    const deliveryFee = Number.isFinite(configuredDeliveryFee)
      ? configuredDeliveryFee
      : 0;
    return this.prisma.$transaction(async (tx) => {
      const cart = await tx.cart.findUnique({
        where: { user_id: userId },
        include: {
          cart_items: { include: { product: { include: { category: true } } } },
        },
      });
      if (!cart?.cart_items.length)
        throw new BadRequestException('Cart is empty');
      for (const item of cart.cart_items) {
        if (!item.product.is_published || item.product.stock < item.quantity) {
          throw new BadRequestException(
            `${item.product.title} is unavailable in the requested quantity`,
          );
        }
      }

      for (const item of cart.cart_items) {
        const reserved = await tx.product.updateMany({
          where: {
            id: item.product_id,
            is_published: true,
            stock: { gte: item.quantity },
          },
          data: { stock: { decrement: item.quantity } },
        });
        if (reserved.count !== 1) {
          throw new BadRequestException(
            `${item.product.title} just became unavailable. Refresh your cart and try again`,
          );
        }
      }

      const itemsBySeller = new Map<string, typeof cart.cart_items>();
      for (const item of cart.cart_items) {
        const sellerItems = itemsBySeller.get(item.product.seller_id) ?? [];
        sellerItems.push(item);
        itemsBySeller.set(item.product.seller_id, sellerItems);
      }

      const orders: Prisma.OrderGetPayload<{
        include: { items: true; logs: true };
      }>[] = [];
      for (const sellerItems of itemsBySeller.values()) {
        const subtotal = sellerItems.reduce(
          (sum, item) => sum + item.product.price * item.quantity,
          0,
        );
        orders.push(
          await tx.order.create({
            data: {
              user_id: userId,
              total: Number((subtotal + deliveryFee).toFixed(2)),
              delivery_fee: deliveryFee,
              delivery_address: dto.delivery_address,
              items: {
                create: sellerItems.map((item) => ({
                  product_id: item.product_id,
                  seller_id: item.product.seller_id,
                  item_title: item.product.title,
                  item_image_urls: item.product.image_urls,
                  item_category_name: item.product.category.title,
                  item_available_sizes: item.product.sizes,
                  item_selected_size: item.selected_size || null,
                  item_unit_price: item.product.price,
                  item_quantity: item.quantity.toString(),
                })),
              },
              logs: { create: { title: 'Order created' } },
            },
            include: { items: true, logs: true },
          }),
        );
      }

      await tx.cartItem.deleteMany({ where: { cart_id: cart.id } });
      return {
        orders,
        data: orders,
        total_orders: orders.length,
        total: Number(
          orders.reduce((sum, order) => sum + order.total, 0).toFixed(2),
        ),
      };
    });
  }

  async listForUser(
    userId: string,
    role: string,
    query: PaginationQueryDto,
    status?: string,
  ) {
    const { page, limit } = this.pagination.getValidPaginationParams(query);
    const where: Prisma.OrderWhereInput =
      role === 'SELLER'
        ? {
            items: { some: { seller_id: userId } },
            // Sellers only see orders that were paid (or legacy orders that
            // already progressed), never abandoned checkouts.
            OR: [
              { payment: { is: { status: { in: [...PAID_STATUSES] } } } },
              {
                status: {
                  in: [
                    'accepted',
                    'on_the_way',
                    'waiting_for_admin_approval',
                    'approved',
                    'completed',
                  ],
                },
              },
            ],
          }
        : { user_id: userId };
    if (status) {
      if (!Object.values(OrderStatus).includes(status as OrderStatus)) {
        throw new BadRequestException('Invalid order status');
      }
      where.status = status as OrderStatus;
    }
    const [orders, total] = await Promise.all([
      this.prisma.order.findMany({
        where,
        include: {
          items: true,
          refund: true,
          payment: true,
          user: {
            select: {
              id: true,
              full_name: true,
              email: true,
              phone: true,
              avatar_url: true,
              address: true,
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        skip: this.pagination.calculateSkip(page, limit),
        take: limit,
      }),
      this.prisma.order.count({ where }),
    ]);
    return new PaginatedResponseDto(
      orders,
      this.pagination.generateMeta(total, page, limit),
    );
  }

  async listAll(query: PaginationQueryDto, status?: string) {
    const { page, limit } = this.pagination.getValidPaginationParams(query);
    if (status && !Object.values(OrderStatus).includes(status as OrderStatus)) {
      throw new BadRequestException('Invalid order status');
    }
    const where: Prisma.OrderWhereInput = status
      ? { status: status as OrderStatus }
      : {};
    const [orders, total] = await Promise.all([
      this.prisma.order.findMany({
        where,
        include: {
          items: true,
          refund: true,
          payment: true,
          user: {
            select: {
              id: true,
              full_name: true,
              email: true,
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        skip: this.pagination.calculateSkip(page, limit),
        take: limit,
      }),
      this.prisma.order.count({ where }),
    ]);
    return new PaginatedResponseDto(
      orders,
      this.pagination.generateMeta(total, page, limit),
    );
  }

  async listRefunds(query: RefundQueryDto) {
    const { page, limit } = this.pagination.getValidPaginationParams(query);
    const where = query.refund_status ? { status: query.refund_status } : {};
    const [refunds, total] = await Promise.all([
      this.prisma.refundRequest.findMany({
        where,
        include: {
          user: { select: { id: true, full_name: true, email: true } },
          order: {
            select: {
              id: true,
              status: true,
              total: true,
              payment: { select: { currency: true } },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        skip: this.pagination.calculateSkip(page, limit),
        take: limit,
      }),
      this.prisma.refundRequest.count({ where }),
    ]);
    return new PaginatedResponseDto(
      refunds,
      this.pagination.generateMeta(total, page, limit),
    );
  }

  async listPayouts(query: PaginationQueryDto) {
    const { page, limit } = this.pagination.getValidPaginationParams(query);
    const { rows, total } = await this.payments.listSellerTransfers(
      this.pagination.calculateSkip(page, limit),
      limit,
    );
    return new PaginatedResponseDto(
      rows,
      this.pagination.generateMeta(total, page, limit),
    );
  }

  retryPayout(orderId: string) {
    return this.payments.transferCompletedOrder(orderId);
  }

  async retryPayoutReversal(orderId: string) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: { payment: true },
    });
    if (order?.payment?.status !== 'REFUNDED') {
      throw new BadRequestException(
        'Only refunded orders can reverse a seller transfer',
      );
    }
    return this.payments.reverseSellerTransfer(orderId);
  }

  async getOne(orderId: string, userId: string, role: string) {
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: {
        items: true,
        logs: { orderBy: { createdAt: 'asc' } },
        refund: true,
        payment: true,
      },
    });
    if (!order) throw new NotFoundException('Order not found');
    const isAdmin = ['ADMIN', 'SUPER_ADMIN', 'CHECKER'].includes(role);
    const isSeller =
      role === 'SELLER' &&
      order.items.some((item) => item.seller_id === userId);
    if (!isAdmin && order.user_id !== userId && !isSeller)
      throw new ForbiddenException('Order access denied');
    return order;
  }

  async setStatus(
    orderId: string,
    dto: UpdateOrderStatusDto,
    actorId: string,
    role: string,
  ) {
    if (!['SELLER', 'ADMIN', 'SUPER_ADMIN'].includes(role))
      throw new ForbiddenException();
    const order = await this.getOne(orderId, actorId, role);
    const transitions =
      role === 'SELLER' ? SELLER_TRANSITIONS : ADMIN_TRANSITIONS;
    const next = dto.status as OrderStatusValue;
    if (!transitions[order.status]?.includes(next)) {
      if (
        role === 'SELLER' &&
        ![
          'accepted',
          'on_the_way',
          'completed',
          'rejected',
          'cancelled',
        ].includes(next)
      ) {
        throw new ForbiddenException('Sellers cannot set this order status');
      }
      throw new BadRequestException(
        `Order cannot move from ${order.status} to ${next}`,
      );
    }

    const paid = order.payment?.status === 'SUCCEEDED';
    if (next === 'accepted' && !paid) {
      throw new BadRequestException('Only paid orders can be accepted');
    }
    if (['rejected', 'cancelled'].includes(next) && paid) {
      // Refund before releasing the order so the buyer is never left charged.
      await this.payments.refundOrder(order.id);
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.order.updateMany({
        where: { id: order.id, status: order.status },
        data: { status: next },
      });
      if (updated.count !== 1) {
        throw new ConflictException(
          'The order was updated by someone else. Refresh and try again',
        );
      }
      if (['rejected', 'cancelled'].includes(next)) {
        await this.restock(tx, order.items);
      }
      await tx.orderLog.create({
        data: {
          order_id: order.id,
          title: `Status changed to ${next} by ${role.toLowerCase()}`,
        },
      });
      await notifyOrderUpdate(
        tx,
        [order.user_id],
        'Order updated',
        `Your order #${shortOrderId(order.id)} was ${STATUS_LABELS[next] ?? next}.`,
        this.firebaseMessaging,
        order.id,
      );
      return tx.order.findUniqueOrThrow({
        where: { id: order.id },
        include: { items: true, logs: true, refund: true, payment: true },
      });
    });
    if (next === 'completed' && paid) {
      try {
        await this.payments.transferCompletedOrder(order.id);
      } catch (error) {
        this.logger.error(
          `Seller transfer for order ${order.id} needs retry: ${(error as Error).message}`,
        );
      }
    }
    return result;
  }

  async cancel(orderId: string, userId: string) {
    const order = await this.getOne(orderId, userId, 'BUYER');
    const paid = order.payment?.status === 'SUCCEEDED';
    // Once a seller accepts a paid order it is being prepared; the buyer must
    // contact support or request a refund after completion instead.
    const cancellable =
      order.status === 'pending' || (order.status === 'accepted' && !paid);
    if (!cancellable) {
      throw new BadRequestException('This order can no longer be cancelled');
    }

    if (paid) {
      await this.payments.refundOrder(orderId);
    } else {
      await this.payments.cancelOrderPayment(orderId);
    }

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.order.updateMany({
        where: { id: orderId, status: order.status },
        data: { status: 'cancelled' },
      });
      if (updated.count !== 1) {
        throw new ConflictException(
          'The order was updated by the seller. Refresh and try again',
        );
      }
      await this.restock(tx, order.items);
      await tx.orderLog.create({
        data: {
          order_id: orderId,
          title: paid
            ? 'Order cancelled by buyer; payment refunded'
            : 'Order cancelled by buyer',
        },
      });
      if (paid) {
        await notifyOrderUpdate(
          tx,
          order.items.map((item) => item.seller_id),
          'Order cancelled',
          `The buyer cancelled order #${shortOrderId(orderId)}.`,
          this.firebaseMessaging,
          orderId,
        );
      }
      return tx.order.findUniqueOrThrow({
        where: { id: orderId },
        include: { items: true, refund: true, payment: true },
      });
    });
  }

  /**
   * Cancels checkouts that were never paid so their reserved stock returns to
   * the catalog. Orders whose payment Stripe reports as succeeded are skipped
   * (cancelOrderPayment fulfils them instead).
   */
  async expireUnpaidOrders(now = new Date()) {
    const cutoff = new Date(
      now.getTime() - this.paymentTimeoutMinutes() * 60_000,
    );
    const stale = await this.prisma.order.findMany({
      where: {
        status: 'pending',
        createdAt: { lt: cutoff },
        OR: [
          { payment: { is: null } },
          { payment: { is: { status: { in: ['PENDING', 'FAILED'] } } } },
        ],
      },
      include: { items: true },
      take: 100,
    });

    let expired = 0;
    for (const order of stale) {
      try {
        await this.payments.cancelOrderPayment(order.id);
        await this.prisma.$transaction(async (tx) => {
          const updated = await tx.order.updateMany({
            where: { id: order.id, status: 'pending' },
            data: { status: 'cancelled' },
          });
          if (updated.count !== 1) return;
          await this.restock(tx, order.items);
          await tx.orderLog.create({
            data: {
              order_id: order.id,
              title: 'Order expired: payment was not completed',
            },
          });
          await notifyOrderUpdate(
            tx,
            [order.user_id],
            'Order expired',
            `Order #${shortOrderId(order.id)} was cancelled because payment was not completed.`,
            this.firebaseMessaging,
            order.id,
          );
          expired += 1;
        });
      } catch (error) {
        this.logger.warn(
          `Skipped expiring order ${order.id}: ${(error as Error).message}`,
        );
      }
    }
    return { expired };
  }

  async requestRefund(orderId: string, userId: string, dto: CreateRefundDto) {
    const order = await this.getOne(orderId, userId, 'BUYER');
    if (order.status !== 'completed')
      throw new BadRequestException('Only completed orders can be refunded');
    if (order.payment?.status !== 'SUCCEEDED') {
      throw new BadRequestException(
        'This order has no completed payment to refund',
      );
    }
    if (order.refund) {
      throw new ConflictException(
        'A refund has already been requested for this order',
      );
    }
    const reason = dto.reason.trim();
    if (!reason) throw new BadRequestException('A refund reason is required');

    try {
      return await this.prisma.$transaction(async (tx) => {
        const refund = await tx.refundRequest.create({
          data: { order_id: orderId, user_id: userId, reason },
        });
        await tx.orderLog.create({
          data: { order_id: orderId, title: 'Refund requested by buyer' },
        });
        await notifyOrderUpdate(
          tx,
          order.items.map((item) => item.seller_id),
          'Refund requested',
          `The buyer requested a refund for order #${shortOrderId(orderId)}.`,
          this.firebaseMessaging,
          orderId,
        );
        return refund;
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException(
          'A refund has already been requested for this order',
        );
      }
      throw error;
    }
  }

  async reviewRefund(refundId: string, dto: ReviewRefundDto) {
    const refund = await this.prisma.refundRequest.findUnique({
      where: { id: refundId },
    });
    if (!refund) throw new NotFoundException('Refund request not found');
    if (refund.status !== 'REQUESTED') {
      throw new BadRequestException('This refund request was already reviewed');
    }
    if (dto.status === 'APPROVED' || dto.status === 'COMPLETED') {
      const result = await this.payments.refundOrder(refund.order_id);
      return this.prisma.refundRequest.update({
        where: { id: refundId },
        data: {
          status: result.completed ? 'COMPLETED' : 'APPROVED',
          admin_note: dto.admin_note,
        },
      });
    }
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.refundRequest.update({
        where: { id: refundId },
        data: dto,
      });
      await notifyOrderUpdate(
        tx,
        [refund.user_id],
        'Refund request rejected',
        dto.admin_note?.trim() ||
          `Your refund request for order #${shortOrderId(refund.order_id)} was rejected.`,
        this.firebaseMessaging,
        refund.order_id,
      );
      return updated;
    });
  }

  async retryRefund(refundId: string) {
    const refund = await this.prisma.refundRequest.findUnique({
      where: { id: refundId },
    });
    if (!refund || refund.status !== 'APPROVED') {
      throw new BadRequestException('Only approved refunds can be retried');
    }
    const result = await this.payments.refundOrder(refund.order_id);
    return this.prisma.refundRequest.update({
      where: { id: refundId },
      data: { status: result.completed ? 'COMPLETED' : 'APPROVED' },
    });
  }

  private async restock(
    tx: Prisma.TransactionClient,
    items: Array<{ product_id: string | null; item_quantity: string }>,
  ) {
    for (const item of items) {
      const quantity = Number(item.item_quantity);
      if (!item.product_id || !Number.isFinite(quantity) || quantity <= 0) {
        continue;
      }
      // updateMany tolerates products that were deleted after the order.
      await tx.product.updateMany({
        where: { id: item.product_id },
        data: { stock: { increment: quantity } },
      });
    }
  }

  private paymentTimeoutMinutes() {
    const minutes = Number(process.env.ORDER_PAYMENT_TIMEOUT_MINUTES ?? 30);
    return Number.isFinite(minutes) ? minutes : 30;
  }

  async getStats() {
    const grouped = await this.prisma.order.groupBy({
      by: ['status'],
      _count: true,
    });
    const count = (status: string) =>
      grouped.find((item) => item.status === status)?._count ?? 0;
    return {
      pending_count: count('pending'),
      on_the_way_count: count('on_the_way'),
      approved_count: count('approved'),
      rejected_count: count('rejected'),
      completed_count: count('completed'),
      cancelled_count: count('cancelled'),
      total_count: grouped.reduce((sum, item) => sum + item._count, 0),
    };
  }
}
