jest.mock('../../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));
jest.mock('../../../generated/prisma/client', () => ({
  OrderStatus: {
    pending: 'pending',
    accepted: 'accepted',
    on_the_way: 'on_the_way',
    cancelled: 'cancelled',
    waiting_for_admin_approval: 'waiting_for_admin_approval',
    approved: 'approved',
    rejected: 'rejected',
    completed: 'completed',
  },
  Prisma: { PrismaClientKnownRequestError: class extends Error {} },
}));

import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { PaginationService } from '../../common/services/pagination.service';
import { OrderService } from './order.service';

describe('OrderService', () => {
  it('uses a conditional stock decrement and rejects a concurrent sell-out', async () => {
    const product = {
      id: 'product-id',
      title: 'Last item',
      seller_id: 'seller-id',
      is_published: true,
      stock: 1,
      price: 20,
      image_urls: [],
      sizes: 'M',
      category: { title: 'Category' },
    };
    const tx = {
      cart: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'cart-id',
          cart_items: [
            {
              product_id: product.id,
              quantity: 1,
              selected_size: 'M',
              product,
            },
          ],
        }),
      },
      order: {
        create: jest.fn().mockResolvedValue({ id: 'order-id', items: [] }),
      },
      product: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
      cartItem: { deleteMany: jest.fn() },
    };
    const prisma = {
      $transaction: jest.fn(
        async (callback: (client: typeof tx) => Promise<unknown>) =>
          callback(tx),
      ),
    };
    const service = new OrderService(
      prisma as never,
      new PaginationService(),
      {} as never,
    );

    await expect(
      service.checkout('buyer-id', { delivery_address: 'Dhaka' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.product.updateMany).toHaveBeenCalledWith({
      where: {
        id: product.id,
        is_published: true,
        stock: { gte: 1 },
      },
      data: { stock: { decrement: 1 } },
    });
    expect(tx.cartItem.deleteMany).not.toHaveBeenCalled();
  });

  describe('order lifecycle', () => {
    const baseOrder = {
      id: 'order-id',
      user_id: 'buyer-id',
      status: 'pending',
      items: [
        {
          product_id: 'product-id',
          seller_id: 'seller-id',
          item_quantity: '2',
        },
      ],
      logs: [],
      refund: null,
      payment: { status: 'SUCCEEDED' },
    };

    function setup(order: Record<string, unknown>, updatedCount = 1) {
      const tx = {
        order: {
          updateMany: jest.fn().mockResolvedValue({ count: updatedCount }),
          findUniqueOrThrow: jest.fn().mockResolvedValue(order),
        },
        orderLog: { create: jest.fn() },
        product: { updateMany: jest.fn() },
        notification: { createMany: jest.fn() },
        refundRequest: { create: jest.fn().mockResolvedValue({ id: 'r' }) },
      };
      const prisma = {
        order: { findUnique: jest.fn().mockResolvedValue(order) },
        $transaction: jest.fn(
          async (callback: (client: typeof tx) => Promise<unknown>) =>
            callback(tx),
        ),
      };
      const payments = {
        refundOrder: jest.fn().mockResolvedValue({ completed: true }),
        cancelOrderPayment: jest.fn(),
        transferCompletedOrder: jest.fn().mockResolvedValue({ status: 'TRANSFERRED' }),
      };
      const service = new OrderService(
        prisma as never,
        new PaginationService(),
        payments as never,
      );
      return { service, tx, payments };
    }

    it('does not let a seller accept an unpaid order', async () => {
      const { service, tx } = setup({
        ...baseOrder,
        payment: { status: 'PENDING' },
      });
      await expect(
        service.setStatus(
          'order-id',
          { status: 'accepted' },
          'seller-id',
          'SELLER',
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(tx.order.updateMany).not.toHaveBeenCalled();
    });

    it('does not let a seller skip shipping or reopen closed orders', async () => {
      const pending = setup(baseOrder);
      await expect(
        pending.service.setStatus(
          'order-id',
          { status: 'completed' },
          'seller-id',
          'SELLER',
        ),
      ).rejects.toBeInstanceOf(BadRequestException);

      const accepted = setup({ ...baseOrder, status: 'accepted' });
      await expect(
        accepted.service.setStatus(
          'order-id',
          { status: 'completed' },
          'seller-id',
          'SELLER',
        ),
      ).rejects.toBeInstanceOf(BadRequestException);

      const cancelled = setup({ ...baseOrder, status: 'cancelled' });
      await expect(
        cancelled.service.setStatus(
          'order-id',
          { status: 'accepted' },
          'seller-id',
          'SELLER',
        ),
      ).rejects.toBeInstanceOf(BadRequestException);

      await expect(
        pending.service.setStatus(
          'order-id',
          { status: 'approved' },
          'seller-id',
          'SELLER',
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('accepts a paid order atomically and notifies the buyer', async () => {
      const { service, tx } = setup(baseOrder);
      await service.setStatus(
        'order-id',
        { status: 'accepted' },
        'seller-id',
        'SELLER',
      );
      expect(tx.order.updateMany).toHaveBeenCalledWith({
        where: { id: 'order-id', status: 'pending' },
        data: { status: 'accepted' },
      });
      expect(tx.notification.createMany).toHaveBeenCalledWith({
        data: [expect.objectContaining({ user_id: 'buyer-id' })],
      });
    });

    it('moves an accepted order on the way before completion', async () => {
      const accepted = setup({ ...baseOrder, status: 'accepted' });
      await accepted.service.setStatus(
        'order-id',
        { status: 'on_the_way' },
        'seller-id',
        'SELLER',
      );
      expect(accepted.tx.order.updateMany).toHaveBeenCalledWith({
        where: { id: 'order-id', status: 'accepted' },
        data: { status: 'on_the_way' },
      });

      const onTheWay = setup({ ...baseOrder, status: 'on_the_way' });
      await onTheWay.service.setStatus(
        'order-id',
        { status: 'completed' },
        'seller-id',
        'SELLER',
      );
      expect(onTheWay.tx.order.updateMany).toHaveBeenCalledWith({
        where: { id: 'order-id', status: 'on_the_way' },
        data: { status: 'completed' },
      });
      expect(onTheWay.payments.transferCompletedOrder).toHaveBeenCalledWith('order-id');
    });

    it('reports a conflict when the order changed concurrently', async () => {
      const { service } = setup(baseOrder, 0);
      await expect(
        service.setStatus(
          'order-id',
          { status: 'accepted' },
          'seller-id',
          'SELLER',
        ),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('refunds and restocks when a buyer cancels a paid pending order', async () => {
      const { service, tx, payments } = setup(baseOrder);
      await service.cancel('order-id', 'buyer-id');
      expect(payments.refundOrder).toHaveBeenCalledWith('order-id');
      expect(payments.cancelOrderPayment).not.toHaveBeenCalled();
      expect(tx.product.updateMany).toHaveBeenCalledWith({
        where: { id: 'product-id' },
        data: { stock: { increment: 2 } },
      });
    });

    it('does not let a buyer cancel an order the seller accepted after payment', async () => {
      const { service, payments } = setup({ ...baseOrder, status: 'accepted' });
      await expect(
        service.cancel('order-id', 'buyer-id'),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(payments.refundOrder).not.toHaveBeenCalled();
    });

    it('rejects a duplicate refund request with a conflict', async () => {
      const { service, tx } = setup({
        ...baseOrder,
        status: 'completed',
        refund: { id: 'existing' },
      });
      await expect(
        service.requestRefund('order-id', 'buyer-id', { reason: 'Damaged' }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(tx.refundRequest.create).not.toHaveBeenCalled();
    });
  });
});
