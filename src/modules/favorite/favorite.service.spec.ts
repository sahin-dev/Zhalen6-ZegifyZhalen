jest.mock('../../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

import { NotFoundException } from '@nestjs/common';
import { PaginationService } from '../../common/services/pagination.service';
import { FavoriteService } from './favorite.service';

describe('FavoriteService', () => {
  it('adds a published product idempotently', async () => {
    const product = {
      id: 'product-id',
      title: 'Test product',
      is_published: true,
    };
    const prisma = {
      product: { findFirst: jest.fn().mockResolvedValue(product) },
      favorite: {
        upsert: jest
          .fn()
          .mockResolvedValue({ createdAt: new Date('2026-09-30T00:00:00Z') }),
      },
    };
    const service = new FavoriteService(
      prisma as never,
      new PaginationService(),
    );

    await expect(service.add('buyer-id', 'product-id')).resolves.toEqual({
      ...product,
      is_favorite: true,
      favorited_at: new Date('2026-09-30T00:00:00Z'),
    });
    expect(prisma.favorite.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          user_id_product_id: {
            user_id: 'buyer-id',
            product_id: 'product-id',
          },
        },
      }),
    );
  });

  it('rejects missing or unpublished products', async () => {
    const prisma = {
      product: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const service = new FavoriteService(
      prisma as never,
      new PaginationService(),
    );

    await expect(service.add('buyer-id', 'missing')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('returns paginated favorite products for the authenticated buyer', async () => {
    const product = { id: 'product-id', title: 'Test product' };
    const prisma = {
      favorite: {
        findMany: jest.fn().mockResolvedValue([
          {
            product,
            createdAt: new Date('2026-09-30T00:00:00Z'),
          },
        ]),
        count: jest.fn().mockResolvedValue(1),
      },
    };
    const service = new FavoriteService(
      prisma as never,
      new PaginationService(),
    );

    const result = await service.list('buyer-id', { page: 1, limit: 10 });

    expect(result.data).toEqual([
      {
        ...product,
        is_favorite: true,
        favorited_at: new Date('2026-09-30T00:00:00Z'),
      },
    ]);
    expect(result.meta.total).toBe(1);
  });
});
