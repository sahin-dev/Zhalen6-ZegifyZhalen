import { Injectable, NotFoundException } from '@nestjs/common';
import { PaginationQueryDto, PaginatedResponseDto } from '../../common/dtos';
import { PaginationService } from '../../common/services/pagination.service';
import { PrismaService } from '../../prisma/prisma.service';
import { sizeStocksOf } from '../product/size-stock';

const favoriteProductRelations = {
  brand: true,
  category: true,
  seller: {
    select: { id: true, full_name: true, avatar_url: true, address: true },
  },
} as const;

@Injectable()
export class FavoriteService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pagination: PaginationService,
  ) {}

  async add(userId: string, productId: string) {
    const product = await this.prisma.product.findFirst({
      where: { id: productId, is_published: true },
      include: favoriteProductRelations,
    });
    if (!product) throw new NotFoundException('Published product not found');

    const favorite = await this.prisma.favorite.upsert({
      where: { user_id_product_id: { user_id: userId, product_id: productId } },
      update: {},
      create: { user_id: userId, product_id: productId },
    });
    return {
      ...product,
      size_stocks: sizeStocksOf(product),
      is_favorite: true,
      favorited_at: favorite.createdAt,
    };
  }

  async remove(userId: string, productId: string) {
    const result = await this.prisma.favorite.deleteMany({
      where: { user_id: userId, product_id: productId },
    });
    return {
      removed: result.count > 0,
      product_id: productId,
      message:
        result.count > 0
          ? 'Product removed from favorites'
          : 'Product was not in favorites',
    };
  }

  async list(userId: string, query: PaginationQueryDto) {
    const { page, limit } = this.pagination.getValidPaginationParams(query);
    const [favorites, total] = await Promise.all([
      this.prisma.favorite.findMany({
        where: { user_id: userId },
        include: { product: { include: favoriteProductRelations } },
        orderBy: { createdAt: 'desc' },
        skip: this.pagination.calculateSkip(page, limit),
        take: limit,
      }),
      this.prisma.favorite.count({ where: { user_id: userId } }),
    ]);

    return new PaginatedResponseDto(
      favorites.map((favorite) => ({
        ...favorite.product,
        size_stocks: sizeStocksOf(favorite.product),
        is_favorite: true,
        favorited_at: favorite.createdAt,
      })),
      this.pagination.generateMeta(total, page, limit),
    );
  }
}
