jest.mock('../../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

import { BadRequestException, ConflictException } from '@nestjs/common';
import { PaginationService } from '../../common/services/pagination.service';
import { ReviewService } from './review.service';

describe('ReviewService', () => {
  it('returns buyer avatar and eligibility after a completed purchase', async () => {
    const user = {
      id: 'buyer-id',
      full_name: 'Buyer',
      avatar_url: 'https://example.com/avatar.jpg',
      terms_accepted_at: new Date('2026-10-03T00:00:00Z'),
    };
    const prisma = {
      product: { findFirst: jest.fn().mockResolvedValue({ id: 'product-id' }) },
      user: { findUnique: jest.fn().mockResolvedValue(user) },
      productReview: { findUnique: jest.fn().mockResolvedValue(null) },
      orderItem: { findFirst: jest.fn().mockResolvedValue({ id: 'item-id' }) },
    };
    const service = new ReviewService(prisma as never, new PaginationService());

    await expect(
      service.eligibility('product-id', 'buyer-id'),
    ).resolves.toEqual({
      eligible: true,
      has_completed_purchase: true,
      has_reviewed: false,
      has_accepted_terms: true,
      user: {
        id: user.id,
        full_name: user.full_name,
        avatar_url: user.avatar_url,
      },
      review: null,
    });
    expect(prisma.orderItem.findFirst).toHaveBeenCalledWith({
      where: {
        product_id: 'product-id',
        order: { user_id: 'buyer-id', status: 'completed' },
      },
      select: { id: true },
    });
  });

  it('includes the author avatar when the buyer has already reviewed', async () => {
    const createdAt = new Date('2026-10-01T00:00:00Z');
    const user = {
      id: 'buyer-id',
      full_name: 'Buyer',
      avatar_url: 'https://example.com/avatar.jpg',
      terms_accepted_at: createdAt,
    };
    const review = {
      id: 'review-id',
      product_id: 'product-id',
      user_id: 'buyer-id',
      rating: 5,
      comment: 'A useful product review.',
      image_urls: [],
      is_verified_purchase: true,
      createdAt,
      updatedAt: createdAt,
      user: {
        id: user.id,
        full_name: user.full_name,
        avatar_url: user.avatar_url,
      },
    };
    const prisma = {
      product: { findFirst: jest.fn().mockResolvedValue({ id: 'product-id' }) },
      user: { findUnique: jest.fn().mockResolvedValue(user) },
      productReview: { findUnique: jest.fn().mockResolvedValue(review) },
      orderItem: { findFirst: jest.fn().mockResolvedValue({ id: 'item-id' }) },
    };
    const service = new ReviewService(prisma as never, new PaginationService());

    const result = await service.eligibility('product-id', 'buyer-id');
    expect(result).toMatchObject({
      eligible: false,
      has_reviewed: true,
      user: { avatar_url: user.avatar_url },
      review: { author: { avatar_url: user.avatar_url } },
    });
    expect(prisma.productReview.findUnique).toHaveBeenCalledWith({
      where: {
        product_id_user_id: {
          product_id: 'product-id',
          user_id: 'buyer-id',
        },
      },
      include: {
        user: { select: { id: true, full_name: true, avatar_url: true } },
      },
    });
  });

  it('does not report eligibility before the buyer accepts the terms', async () => {
    const prisma = {
      product: { findFirst: jest.fn().mockResolvedValue({ id: 'product-id' }) },
      user: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'buyer-id',
          full_name: 'Buyer',
          avatar_url: null,
          terms_accepted_at: null,
        }),
      },
      productReview: { findUnique: jest.fn().mockResolvedValue(null) },
      orderItem: { findFirst: jest.fn().mockResolvedValue({ id: 'item-id' }) },
    };
    const service = new ReviewService(prisma as never, new PaginationService());

    await expect(
      service.eligibility('product-id', 'buyer-id'),
    ).resolves.toMatchObject({
      eligible: false,
      has_completed_purchase: true,
      has_reviewed: false,
      has_accepted_terms: false,
      user: { avatar_url: null },
    });
  });

  it('requires a completed purchase before creating a review', async () => {
    const prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue({
          terms_accepted_at: new Date('2026-10-03T00:00:00Z'),
        }),
      },
      product: { findFirst: jest.fn().mockResolvedValue({ id: 'product-id' }) },
      orderItem: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const service = new ReviewService(prisma as never, new PaginationService());

    await expect(
      service.create('product-id', 'buyer-id', {
        rating: 5,
        comment: 'This product is excellent.',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('prevents more than one review per buyer and product', async () => {
    const prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue({
          terms_accepted_at: new Date('2026-10-03T00:00:00Z'),
        }),
      },
      product: { findFirst: jest.fn().mockResolvedValue({ id: 'product-id' }) },
      orderItem: { findFirst: jest.fn().mockResolvedValue({ id: 'item-id' }) },
      productReview: {
        findUnique: jest.fn().mockResolvedValue({ id: 'review-id' }),
      },
    };
    const service = new ReviewService(prisma as never, new PaginationService());

    await expect(
      service.create('product-id', 'buyer-id', {
        rating: 4,
        comment: 'A useful and honest review.',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('creates a verified review and refreshes the product summary atomically', async () => {
    const createdAt = new Date('2026-10-01T00:00:00Z');
    const review = {
      id: 'review-id',
      product_id: 'product-id',
      user_id: 'buyer-id',
      rating: 5,
      comment: 'This product is excellent.',
      image_urls: [],
      is_verified_purchase: true,
      createdAt,
      updatedAt: createdAt,
      user: { id: 'buyer-id', full_name: 'Buyer', avatar_url: null },
    };
    const tx = {
      productReview: {
        create: jest.fn().mockResolvedValue(review),
        aggregate: jest.fn().mockResolvedValue({
          _avg: { rating: 4.6666 },
          _count: 3,
        }),
      },
      product: { update: jest.fn().mockResolvedValue({}) },
    };
    const prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue({
          terms_accepted_at: new Date('2026-10-03T00:00:00Z'),
        }),
      },
      product: { findFirst: jest.fn().mockResolvedValue({ id: 'product-id' }) },
      orderItem: { findFirst: jest.fn().mockResolvedValue({ id: 'item-id' }) },
      productReview: { findUnique: jest.fn().mockResolvedValue(null) },
      $transaction: jest.fn(
        async (callback: (client: typeof tx) => Promise<unknown>) =>
          callback(tx),
      ),
    };
    const service = new ReviewService(prisma as never, new PaginationService());

    await expect(
      service.create('product-id', 'buyer-id', {
        rating: 5,
        comment: 'This product is excellent.',
      }),
    ).resolves.toEqual({
      id: 'review-id',
      product_id: 'product-id',
      rating: 5,
      comment: 'This product is excellent.',
      image_urls: [],
      is_verified_purchase: true,
      author: review.user,
      createdAt,
      updatedAt: createdAt,
    });
    expect(tx.product.update).toHaveBeenCalledWith({
      where: { id: 'product-id' },
      data: { average_rating: 4.67, review_count: 3 },
    });
  });
});
