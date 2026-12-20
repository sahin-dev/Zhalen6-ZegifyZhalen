import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { Request } from 'express';
import { Prisma, type ProductCategory } from '../../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { PaginationService } from '../../common/services/pagination.service';
import { PaginationQueryDto, PaginatedResponseDto } from '../../common/dtos';
import {
  FileStorageService,
  IMAGE_MIME_TYPES,
  type UploadedAsset,
} from '../../common/storage/file-storage.service';
import { CreateCategoryDto } from './dto/create-category.dto';
import { UpdateCategoryDto } from './dto/update-category.dto';
import { CategoryResponseDto } from './dto/category-response.dto';

@Injectable()
export class CategoryService {
  private readonly logger = new Logger(CategoryService.name);

  constructor(
    private prisma: PrismaService,
    private paginationService: PaginationService,
    private storage: FileStorageService,
  ) {}

  async createCategory(
    createCategoryDto: CreateCategoryDto,
    logo?: UploadedAsset,
    request?: Request,
  ): Promise<CategoryResponseDto> {
    const logoUrl = logo ? await this.storeLogo(logo, request) : null;
    try {
      const category = await this.prisma.productCategory.create({
        data: {
          title: createCategoryDto.title,
          icon: createCategoryDto.icon || null,
          logo_url: logoUrl,
        },
      });
      return this.mapCategoryToDto(category);
    } catch (error) {
      await this.storage.removeByUrl(logoUrl);
      this.handleFailure(error, 'create category');
    }
  }

  async getAllCategories(
    paginationQuery?: PaginationQueryDto,
  ): Promise<PaginatedResponseDto<CategoryResponseDto>> {
    try {
      const { page, limit } =
        this.paginationService.getValidPaginationParams(paginationQuery);
      const skip = this.paginationService.calculateSkip(page, limit);

      const [categories, total] = await Promise.all([
        this.prisma.productCategory.findMany({
          include: {
            _count: {
              select: { products: true },
            },
          },
          skip,
          take: limit,
          orderBy: { createdAt: 'desc' },
        }),
        this.prisma.productCategory.count(),
      ]);

      const meta = this.paginationService.generateMeta(total, page, limit);
      const categoryDtos = categories.map((category) => ({
        ...this.mapCategoryToDto(category),
        productCount: category._count.products,
      }));

      return new PaginatedResponseDto(categoryDtos, meta);
    } catch (error) {
      this.handleFailure(error, 'get all categories');
    }
  }

  async getCategoryById(id: string): Promise<CategoryResponseDto> {
    try {
      const category = await this.prisma.productCategory.findUnique({
        where: { id },
        include: {
          _count: {
            select: { products: true },
          },
        },
      });

      if (!category) {
        throw new NotFoundException('Category not found');
      }

      return {
        ...this.mapCategoryToDto(category),
        productCount: category._count.products,
      };
    } catch (error) {
      this.handleFailure(error, 'get category');
    }
  }

  async updateCategory(
    id: string,
    updateCategoryDto: UpdateCategoryDto,
    logo?: UploadedAsset,
    request?: Request,
  ): Promise<CategoryResponseDto> {
    const existing = await this.findOrThrow(id);
    const logoUrl = logo ? await this.storeLogo(logo, request) : undefined;
    try {
      const category = await this.prisma.productCategory.update({
        where: { id },
        data: {
          title: updateCategoryDto.title,
          icon:
            updateCategoryDto.icon === undefined
              ? undefined
              : updateCategoryDto.icon || null,
          logo_url: logoUrl,
        },
      });
      if (logoUrl) await this.storage.removeByUrl(existing.logo_url);
      return this.mapCategoryToDto(category);
    } catch (error) {
      await this.storage.removeByUrl(logoUrl);
      this.handleFailure(error, 'update category');
    }
  }

  async uploadLogo(
    id: string,
    logo: UploadedAsset | undefined,
    request?: Request,
  ): Promise<CategoryResponseDto> {
    if (!logo) throw new BadRequestException('A logo image file is required');
    return this.updateCategory(id, {}, logo, request);
  }

  async removeLogo(id: string): Promise<CategoryResponseDto> {
    const existing = await this.findOrThrow(id);
    try {
      const category = await this.prisma.productCategory.update({
        where: { id },
        data: { logo_url: null },
      });
      await this.storage.removeByUrl(existing.logo_url);
      return this.mapCategoryToDto(category);
    } catch (error) {
      this.handleFailure(error, 'remove category logo');
    }
  }

  async deleteCategory(id: string): Promise<{ message: string }> {
    const existing = await this.findOrThrow(id);
    try {
      const productCount = await this.prisma.product.count({
        where: { category_id: id },
      });
      if (productCount > 0) {
        throw new ConflictException(
          `Category still has ${productCount} product(s); move or delete them first`,
        );
      }
      await this.prisma.productCategory.delete({
        where: { id },
      });
      await this.storage.removeByUrl(existing.logo_url);
      return { message: `Category with id ${id} deleted successfully` };
    } catch (error) {
      this.handleFailure(error, 'delete category');
    }
  }

  private storeLogo(logo: UploadedAsset, request?: Request) {
    return this.storage
      .save(logo, IMAGE_MIME_TYPES, request)
      .then((stored) => stored.url);
  }

  private mapCategoryToDto(category: ProductCategory): CategoryResponseDto {
    return {
      id: category.id,
      title: category.title,
      icon: category.icon,
      logo_url: category.logo_url,
    };
  }

  private async findOrThrow(id: string) {
    const category = await this.prisma.productCategory.findUnique({
      where: { id },
      select: { id: true, logo_url: true },
    });
    if (!category) throw new NotFoundException('Category not found');
    return category;
  }

  private handleFailure(error: unknown, action: string): never {
    if (error instanceof HttpException) throw error;
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      throw new ConflictException('A category with this title already exists');
    }
    this.logger.error(`Failed to ${action}`, error);
    throw new InternalServerErrorException(`Failed to ${action}`);
  }
}
