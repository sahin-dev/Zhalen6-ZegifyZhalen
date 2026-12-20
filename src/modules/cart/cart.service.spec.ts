jest.mock('../../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

import { BadRequestException } from '@nestjs/common';
import { CartService } from './cart.service';

describe('CartService', () => {
  const product = {
    id: 'product-id',
    title: 'Sized product',
    sizes: 'S, M, L',
    price: 20,
    stock: 5,
    is_published: true,
  };

  it('stores the selected size as part of the cart item identity', async () => {
    const cartItem = {
      id: 'item-id',
      cart_id: 'cart-id',
      product_id: product.id,
      quantity: 2,
      selected_size: 'M',
      product,
    };
    const prisma = {
      product: { findFirst: jest.fn().mockResolvedValue(product) },
      cart: {
        upsert: jest
          .fn()
          .mockResolvedValueOnce({ id: 'cart-id' })
          .mockResolvedValueOnce({
            id: 'cart-id',
            user_id: 'buyer-id',
            cart_items: [cartItem],
            updatedAt: new Date('2026-10-01T00:00:00Z'),
          }),
      },
      cartItem: {
        findUnique: jest.fn().mockResolvedValue(null),
        upsert: jest.fn().mockResolvedValue(cartItem),
      },
    };
    const service = new CartService(prisma as never);

    const result = await service.addItem('buyer-id', {
      product_id: product.id,
      quantity: 2,
      selected_size: 'm',
    });

    expect(prisma.cartItem.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          cart_id_product_id_selected_size: {
            cart_id: 'cart-id',
            product_id: product.id,
            selected_size: 'M',
          },
        },
      }),
    );
    expect(result.items[0].selected_size).toBe('M');
  });

  it('rejects a size that is not offered by the product', async () => {
    const prisma = {
      product: { findFirst: jest.fn().mockResolvedValue(product) },
    };
    const service = new CartService(prisma as never);

    await expect(
      service.addItem('buyer-id', {
        product_id: product.id,
        quantity: 1,
        selected_size: 'XL',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
