import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import { PaginationService } from '../../common/services/pagination.service';
import { PrismaService } from '../../prisma/prisma.service';
import type { Prisma } from '../../../generated/prisma/client';
import {
  CreateReviewDto,
  ReviewQueryDto,
  UpdateReviewDto,
} from './dto/review.dto';

const reviewRelations = {
  user: { select: { id: true, full_name: true, avatar_url: true } },
} as const;

@Injectable()
export class ReviewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pagination: PaginationService,
  ) {}

  async list(productId: string, query: ReviewQueryDto) {
    const product = await this.prisma.product.findFirst({
      where: { id: productId, is_published: true },
      select: { id: true, average_rating: true, review_count: true },
    });
    if (!product) throw new NotFoundException('Published product not found');

    const { page, limit } = this.pagination.getValidPaginationParams(query);
    const where = {
      product_id: productId,
      ...(query.rating ? { rating: query.rating } : {}),
    };
    const [reviews, total, grouped] = await Promise.all([
      this.prisma.productReview.findMany({
        where,
        include: reviewRelations,
        orderBy: { createdAt: 'desc' },
        skip: this.pagination.calculateSkip(page, limit),
        take: limit,
      }),
      this.prisma.productReview.count({ where }),
      this.prisma.productReview.groupBy({
        by: ['rating'],
        where: { product_id: productId },
        _count: true,
      }),
    ]);

    const breakdown: Record<string, number> = {
      '1': 0,
      '2': 0,
      '3': 0,
      '4': 0,
      '5': 0,
    };
    for (const item of grouped) breakdown[String(item.rating)] = item._count;

    return {
      data: reviews.map((review) => this.mapReview(review)),
      meta: this.pagination.generateMeta(total, page, limit),
      summary: {
        average_rating: product.average_rating,
        review_count: product.review_count,
        rating_breakdown: breakdown,
      },
    };
  }

  async eligibility(productId: string, userId: string) {
    await this.assertProductExists(productId);
    const [user, existing, purchase] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          full_name: true,
          avatar_url: true,
          terms_accepted_at: true,
        },
      }),
      this.prisma.productReview.findUnique({
        where: {
          product_id_user_id: { product_id: productId, user_id: userId },
        },
        include: reviewRelations,
      }),
      this.prisma.orderItem.findFirst({
        where: {
          product_id: productId,
          order: { user_id: userId, status: 'completed' },
        },
        select: { id: true },
      }),
    ]);
    if (!user) throw new NotFoundException('User not found');
    const hasAcceptedTerms = Boolean(user.terms_accepted_at);
    return {
      eligible: Boolean(purchase) && !existing && hasAcceptedTerms,
      has_completed_purchase: Boolean(purchase),
      has_reviewed: Boolean(existing),
      has_accepted_terms: hasAcceptedTerms,
      user: {
        id: user.id,
        full_name: user.full_name,
        avatar_url: user.avatar_url,
      },
      review: existing ? this.mapReview(existing) : null,
    };
  }

  async create(productId: string, userId: string, dto: CreateReviewDto) {
    await this.assertTermsAccepted(userId);
    await this.assertProductExists(productId);
    const purchase = await this.prisma.orderItem.findFirst({
      where: {
        product_id: productId,
        order: { user_id: userId, status: 'completed' },
      },
      select: { id: true },
    });
    if (!purchase) {
      throw new BadRequestException(
        'A completed purchase is required to review this product',
      );
    }
    const existing = await this.prisma.productReview.findUnique({
      where: { product_id_user_id: { product_id: productId, user_id: userId } },
      select: { id: true },
    });
    if (existing)
      throw new ConflictException('You already reviewed this product');

    return this.prisma.$transaction(async (tx) => {
      const review = await tx.productReview.create({
        data: {
          product_id: productId,
          user_id: userId,
          rating: dto.rating,
          comment: dto.comment.trim(),
          image_urls: dto.image_urls ?? [],
          is_verified_purchase: true,
        },
        include: reviewRelations,
      });
      await this.refreshProductRating(tx, productId);
      return this.mapReview(review);
    });
  }

  async updateMine(productId: string, userId: string, dto: UpdateReviewDto) {
    if (
      dto.rating === undefined &&
      dto.comment === undefined &&
      dto.image_urls === undefined
    ) {
      throw new BadRequestException(
        'Provide at least one review field to update',
      );
    }
    const existing = await this.prisma.productReview.findUnique({
      where: { product_id_user_id: { product_id: productId, user_id: userId } },
      select: { id: true },
    });
    if (!existing) throw new NotFoundException('Review not found');

    return this.prisma.$transaction(async (tx) => {
      const review = await tx.productReview.update({
        where: { id: existing.id },
        data: {
          rating: dto.rating,
          comment: dto.comment?.trim(),
          image_urls: dto.image_urls,
        },
        include: reviewRelations,
      });
      await this.refreshProductRating(tx, productId);
      return this.mapReview(review);
    });
  }

  async removeMine(productId: string, userId: string) {
    const existing = await this.prisma.productReview.findUnique({
      where: { product_id_user_id: { product_id: productId, user_id: userId } },
      select: { id: true },
    });
    if (!existing) throw new NotFoundException('Review not found');

    await this.prisma.$transaction(async (tx) => {
      await tx.productReview.delete({ where: { id: existing.id } });
      await this.refreshProductRating(tx, productId);
    });
    return { removed: true, product_id: productId };
  }

  private async assertProductExists(productId: string) {
    const product = await this.prisma.product.findFirst({
      where: { id: productId, is_published: true },
      select: { id: true },
    });
    if (!product) throw new NotFoundException('Published product not found');
  }

  private async assertTermsAccepted(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { terms_accepted_at: true },
    });
    if (!user?.terms_accepted_at) {
      throw new ForbiddenException(
        'Accept the Terms and Privacy Policy before posting a review',
      );
    }
  }

  private async refreshProductRating(
    tx: Prisma.TransactionClient,
    productId: string,
  ) {
    const aggregate = await tx.productReview.aggregate({
      where: { product_id: productId },
      _avg: { rating: true },
      _count: true,
    });
    await tx.product.update({
      where: { id: productId },
      data: {
        average_rating: Number((aggregate._avg.rating ?? 0).toFixed(2)),
        review_count: aggregate._count,
      },
    });
  }

  private mapReview(review: {
    id: string;
    product_id: string;
    user_id: string;
    rating: number;
    comment: string;
    image_urls: string[];
    is_verified_purchase: boolean;
    createdAt: Date;
    updatedAt: Date;
    user?: { id: string; full_name: string; avatar_url: string | null };
  }) {
    return {
      id: review.id,
      product_id: review.product_id,
      rating: review.rating,
      comment: review.comment,
      image_urls: review.image_urls,
      is_verified_purchase: review.is_verified_purchase,
      author: review.user,
      createdAt: review.createdAt,
      updatedAt: review.updatedAt,
    };
  }
}
