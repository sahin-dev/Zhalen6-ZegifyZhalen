import {
  ForbiddenException,
  HttpException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { PaginationService } from '../../common/services/pagination.service';
import { PaginatedResponseDto } from '../../common/dtos';
import { CreateProductDto } from './dto/create-product.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import { ProductResponseDto } from './dto/product-response.dto';
import { ProductQueryDto } from './dto/product-query.dto';
import type { Prisma, Product } from '../../../generated/prisma/client';
import Stripe from 'stripe';

const productRelations = {
  brand: true,
  category: true,
  seller: {
    select: { id: true, full_name: true, avatar_url: true, address: true },
  },
  _count: { select: { favorites: true } },
} as const;

const ACTIVE_ORDER_STATUSES = [
  'on_the_way',
  'waiting_for_admin_approval',
  'approved',
  'completed',
] as const;

const PROMOTION_PRIORITY = {
  STARTER: 1,
  PREMIUM: 2,
  PRO: 3,
} as const;

type ProductStats = {
  favoriteCount: number;
  unitsOrdered: number;
  orderCount: number;
  orderValue: number;
};

type PromotionSummary = {
  id: string;
  plan: string;
  starts_at: Date | null;
  ends_at: Date | null;
  priority: number;
};

type ProductWithRelations = Product & {
  brand?: { id: string; title: string; image_url: string | null };
  category?: { id: string; title: string; icon: string | null };
  seller?: {
    id: string;
    full_name: string;
    avatar_url: string | null;
    address: string | null;
  };
  _count?: { favorites: number };
};

@Injectable()
export class ProductService {
  private readonly logger = new Logger(ProductService.name);

  constructor(
    private prisma: PrismaService,
    private paginationService: PaginationService,
  ) {}

  async createProduct(
    sellerId: string,
    createProductDto: CreateProductDto,
  ): Promise<ProductResponseDto> {
    await this.assertApprovedSeller(sellerId);
    try {
      const product = await this.prisma.product.create({
        data: {
          title: createProductDto.title,
          description: createProductDto.description,
          image_urls: createProductDto.image_urls,
          price: createProductDto.price,
          sizes: createProductDto.sizes,
          stock: createProductDto.stock,
          is_featured: createProductDto.is_featured ?? false,
          is_exclusive: createProductDto.is_exclusive ?? false,
          is_published: true,
          verification_document_url: createProductDto.verification_document_url,
          brand_id: createProductDto.brand_id,
          category_id: createProductDto.category_id,
          seller_id: sellerId,
        },
        include: productRelations,
      });
      return this.mapProductToDto(product);
    } catch (error) {
      this.handleFailure(error, 'create product');
    }
  }

  async updateProduct(
    id: string,
    updateProductDto: UpdateProductDto,
    userId: string,
    role: string,
  ): Promise<ProductResponseDto> {
    try {
      await this.assertCanManage(id, userId, role);
      const product = await this.prisma.product.update({
        where: { id },
        data: {
          title: updateProductDto.title,
          description: updateProductDto.description,
          image_urls: updateProductDto.image_urls,
          price: updateProductDto.price,
          sizes: updateProductDto.sizes,
          stock: updateProductDto.stock,
          is_featured: updateProductDto.is_featured,
          is_exclusive: updateProductDto.is_exclusive,
          verification_document_url: updateProductDto.verification_document_url,
          brand_id: updateProductDto.brand_id,
          category_id: updateProductDto.category_id,
        },
        include: productRelations,
      });
      return this.mapProductToDto(product);
    } catch (error) {
      this.handleFailure(error, 'update product');
    }
  }

  async getProductById(id: string): Promise<ProductResponseDto> {
    const product = await this.prisma.product.findFirst({
      where: { id, is_published: true },
      include: productRelations,
    });
    if (!product) throw new NotFoundException('Product not found');
    return this.mapProductToDto(product);
  }

  async getSellerProductById(
    id: string,
    sellerId: string,
  ): Promise<ProductResponseDto> {
    const product = await this.prisma.product.findFirst({
      where: { id, seller_id: sellerId },
      include: productRelations,
    });
    if (!product) throw new NotFoundException('Product not found');
    return this.mapProductToDto(product);
  }

  async getProductsBySeller(
    seller_id: string,
    query?: ProductQueryDto,
    includeUnpublished = false,
  ): Promise<PaginatedResponseDto<ProductResponseDto>> {
    try {
      const { page, limit } =
        this.paginationService.getValidPaginationParams(query);
      const skip = this.paginationService.calculateSkip(page, limit);
      const where = this.buildProductWhere(query, {
        seller_id,
        ...(includeUnpublished ? {} : { is_published: true }),
      });

      const [products, total] = await Promise.all([
        this.prisma.product.findMany({
          where,
          include: productRelations,
          skip,
          take: limit,
          orderBy: { createdAt: 'desc' },
        }),
        this.prisma.product.count({ where }),
      ]);

      const meta = this.paginationService.generateMeta(total, page, limit);
      return new PaginatedResponseDto(
        products.map((product) => this.mapProductToDto(product)),
        meta,
      );
    } catch (error) {
      this.handleFailure(error, 'fetch seller products');
    }
  }

  async getProductsByCategory(
    category_id: string,
    query?: ProductQueryDto,
  ): Promise<PaginatedResponseDto<ProductResponseDto>> {
    const category = await this.prisma.productCategory.findUnique({
      where: { id: category_id },
      select: { id: true },
    });
    if (!category) throw new NotFoundException('Product category not found');

    return this.getRankedProducts(query, { categoryId: category_id });
  }

  async getExclusiveProducts(
    query?: ProductQueryDto,
  ): Promise<PaginatedResponseDto<ProductResponseDto>> {
    return this.getRankedProducts(query, { exclusive: true });
  }

  async getFeaturedProducts(
    query?: ProductQueryDto,
  ): Promise<PaginatedResponseDto<ProductResponseDto>> {
    return this.getRankedProducts(query, { featured: true });
  }

  async getAllProducts(
    query?: ProductQueryDto,
  ): Promise<PaginatedResponseDto<ProductResponseDto>> {
    try {
      return this.getRankedProducts(query);
    } catch (error) {
      this.handleFailure(error, 'fetch products');
    }
  }

  async getAllProductsForAdmin(
    query?: ProductQueryDto,
  ): Promise<PaginatedResponseDto<ProductResponseDto>> {
    try {
      const { page, limit } =
        this.paginationService.getValidPaginationParams(query);
      const where = this.buildProductWhere(query);
      const [products, total] = await Promise.all([
        this.prisma.product.findMany({
          where,
          include: productRelations,
          orderBy: { createdAt: 'desc' },
          skip: this.paginationService.calculateSkip(page, limit),
          take: limit,
        }),
        this.prisma.product.count({ where }),
      ]);
      return new PaginatedResponseDto(
        products.map((product) => this.mapProductToDto(product)),
        this.paginationService.generateMeta(total, page, limit),
      );
    } catch (error) {
      this.handleFailure(error, 'fetch products for admin');
    }
  }

  async deleteProduct(
    id: string,
    userId: string,
    role: string,
  ): Promise<{ message: string }> {
    try {
      await this.assertCanManage(id, userId, role);
      // CartItem -> Product is onDelete: Restrict, so any cart holding this
      // product would block the delete. Remove those cart lines first; reviews,
      // favorites and promotion links cascade, and order items keep their
      // snapshot with product_id set to null.
      await this.prisma.$transaction(async (tx) => {
        await tx.cartItem.deleteMany({ where: { product_id: id } });
        await tx.product.delete({ where: { id } });
      });
      return { message: 'Product deleted successfully' };
    } catch (error) {
      this.handleFailure(error, 'delete product');
    }
  }

  private async getRankedProducts(
    query?: ProductQueryDto,
    options: {
      featured?: boolean;
      exclusive?: boolean;
      categoryId?: string;
    } = {},
  ): Promise<PaginatedResponseDto<ProductResponseDto>> {
    const { page, limit } =
      this.paginationService.getValidPaginationParams(query);
    const skip = this.paginationService.calculateSkip(page, limit);
    const where = this.buildProductWhere(query, {
      is_published: true,
      ...(options.categoryId ? { category_id: options.categoryId } : {}),
      ...(options.featured ? { is_featured: true } : {}),
      ...(options.exclusive ? { is_exclusive: true } : {}),
    });

    const products = await this.prisma.product.findMany({
      where,
      include: productRelations,
    });
    const productIds = products.map((product) => product.id);
    const [statsByProductId, promotionsByProductId] = await Promise.all([
      this.getProductStats(productIds),
      this.getActivePromotionSummaries(productIds),
    ]);

    const ranked = products
      .map((product) =>
        this.mapProductToDto(product, {
          stats: statsByProductId.get(product.id),
          promotion: promotionsByProductId.get(product.id),
        }),
      )
      .sort((a, b) => this.compareRankedProducts(a, b));

    return new PaginatedResponseDto(
      ranked.slice(skip, skip + limit),
      this.paginationService.generateMeta(ranked.length, page, limit),
    );
  }

  private compareRankedProducts(
    a: ProductResponseDto,
    b: ProductResponseDto,
  ): number {
    return (
      (b.promotion?.priority ?? 0) - (a.promotion?.priority ?? 0) ||
      (b.favorite_count ?? 0) - (a.favorite_count ?? 0) ||
      (b.units_ordered ?? 0) - (a.units_ordered ?? 0) ||
      (b.order_count ?? 0) - (a.order_count ?? 0) ||
      b.average_rating - a.average_rating ||
      b.review_count - a.review_count ||
      b.createdAt.getTime() - a.createdAt.getTime()
    );
  }

  private async getProductStats(
    productIds: string[],
  ): Promise<Map<string, ProductStats>> {
    const stats = new Map<string, ProductStats>();
    for (const productId of productIds) {
      stats.set(productId, {
        favoriteCount: 0,
        unitsOrdered: 0,
        orderCount: 0,
        orderValue: 0,
      });
    }
    if (!productIds.length) return stats;

    const [favoriteCounts, orderItems] = await Promise.all([
      this.prisma.favorite.groupBy({
        by: ['product_id'],
        where: { product_id: { in: productIds } },
        _count: { product_id: true },
      }),
      this.prisma.orderItem.findMany({
        where: {
          product_id: { in: productIds },
          order: { status: { in: [...ACTIVE_ORDER_STATUSES] } },
        },
        select: {
          order_id: true,
          product_id: true,
          item_quantity: true,
          item_unit_price: true,
        },
      }),
    ]);

    for (const favorite of favoriteCounts) {
      const productStats = stats.get(favorite.product_id);
      if (productStats) productStats.favoriteCount = favorite._count.product_id;
    }

    const ordersByProductId = new Map<string, Set<string>>();
    for (const item of orderItems) {
      if (!item.product_id) continue;
      const productStats = stats.get(item.product_id);
      if (!productStats) continue;
      const quantity = Number(item.item_quantity);
      const units = Number.isFinite(quantity) && quantity > 0 ? quantity : 0;
      productStats.unitsOrdered += units;
      productStats.orderValue += item.item_unit_price * units;
      const orderIds = ordersByProductId.get(item.product_id) ?? new Set();
      orderIds.add(item.order_id);
      ordersByProductId.set(item.product_id, orderIds);
    }

    for (const [productId, orderIds] of ordersByProductId.entries()) {
      const productStats = stats.get(productId);
      if (productStats) {
        productStats.orderCount = orderIds.size;
        productStats.orderValue = Number(productStats.orderValue.toFixed(2));
      }
    }

    return stats;
  }

  private async getActivePromotionSummaries(
    productIds: string[],
  ): Promise<Map<string, PromotionSummary>> {
    const summaries = new Map<string, PromotionSummary>();
    if (!productIds.length) return summaries;

    const promotions = await this.prisma.promotionSubscription.findMany({
      where: {
        status: 'ACTIVE',
        endsAt: { gt: new Date() },
        products: { some: { product_id: { in: productIds } } },
      },
      select: {
        id: true,
        plan: true,
        startsAt: true,
        endsAt: true,
        products: {
          where: { product_id: { in: productIds } },
          select: { product_id: true },
        },
      },
      orderBy: [{ startsAt: 'desc' }],
    });

    for (const promotion of promotions) {
      const priority = PROMOTION_PRIORITY[promotion.plan] ?? 0;
      for (const item of promotion.products) {
        const current = summaries.get(item.product_id);
        const currentStarted = current?.starts_at?.getTime() ?? 0;
        const nextStarted = promotion.startsAt?.getTime() ?? 0;
        if (
          current &&
          (current.priority > priority ||
            (current.priority === priority && currentStarted >= nextStarted))
        ) {
          continue;
        }
        summaries.set(item.product_id, {
          id: promotion.id,
          plan: promotion.plan,
          starts_at: promotion.startsAt,
          ends_at: promotion.endsAt,
          priority,
        });
      }
    }

    return summaries;
  }

  private mapProductToDto(
    product: ProductWithRelations,
    ranking?: { stats?: ProductStats; promotion?: PromotionSummary },
  ): ProductResponseDto {
    return {
      id: product.id,
      title: product.title,
      description: product.description,
      image_urls: product.image_urls,
      price: product.price,
      sizes: product.sizes,
      is_published: product.is_published,
      is_featured: product.is_featured,
      is_exclusive: product.is_exclusive,
      verification_document_url: product.verification_document_url,
      stock: product.stock,
      average_rating: product.average_rating,
      review_count: product.review_count,
      favorite_count:
        ranking?.stats?.favoriteCount ?? product._count?.favorites ?? 0,
      units_ordered: ranking?.stats?.unitsOrdered ?? 0,
      order_count: ranking?.stats?.orderCount ?? 0,
      order_value: ranking?.stats?.orderValue ?? 0,
      promotion: ranking?.promotion,
      brand_id: product.brand_id,
      category_id: product.category_id,
      seller_id: product.seller_id,
      brand: product.brand
        ? {
            id: product.brand.id,
            title: product.brand.title,
            image_url: product.brand.image_url ?? undefined,
          }
        : undefined,
      category: product.category
        ? {
            id: product.category.id,
            title: product.category.title,
            icon: product.category.icon ?? undefined,
          }
        : undefined,
      seller: product.seller,
      createdAt: product.createdAt,
      updatedAt: product.updatedAt,
    };
  }

  private async assertCanManage(id: string, userId: string, role: string) {
    const product = await this.prisma.product.findUnique({ where: { id } });
    if (!product) throw new NotFoundException('Product not found');
    if (role === 'SELLER' && product.seller_id !== userId) {
      throw new ForbiddenException('You can only manage your own products');
    }
  }

  private handleFailure(error: unknown, action: string): never {
    if (error instanceof HttpException) throw error;
    this.logger.error(`Failed to ${action}`, error);
    throw new InternalServerErrorException(`Failed to ${action}`);
  }

  private async assertApprovedSeller(sellerId: string) {
    const profile = await this.prisma.businessProfile.findUnique({
      where: { seller_id: sellerId },
      select: { status: true },
    });
    if (profile?.status !== 'APPROVED') {
      throw new ForbiddenException(
        'Seller verification must be approved before managing products',
      );
    }
    const seller = await this.prisma.user.findUnique({
      where: { id: sellerId }, select: { stripe_account_id: true },
    });
    if (!seller?.stripe_account_id || !process.env.STRIPE_SECRET_KEY) {
      throw new ForbiddenException('Complete Stripe onboarding before managing products');
    }
    const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
    const account = await stripe.accounts.retrieve(seller.stripe_account_id);
    if (!account.details_submitted || !account.charges_enabled || !account.payouts_enabled) {
      throw new ForbiddenException('Complete Stripe onboarding before managing products');
    }
  }

  private buildProductWhere(
    query?: ProductQueryDto,
    base: Prisma.ProductWhereInput = {},
  ): Prisma.ProductWhereInput {
    const search = query?.search?.trim();
    return {
      ...(query?.category_id ? { category_id: query.category_id } : {}),
      ...(query?.brand_id ? { brand_id: query.brand_id } : {}),
      ...(search
        ? {
            OR: [
              { title: { contains: search, mode: 'insensitive' } },
              { description: { contains: search, mode: 'insensitive' } },
              {
                brand: {
                  title: { contains: search, mode: 'insensitive' },
                },
              },
              {
                category: {
                  title: { contains: search, mode: 'insensitive' },
                },
              },
            ],
          }
        : {}),
      ...base,
    };
  }
}
