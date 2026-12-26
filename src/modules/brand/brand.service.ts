import {
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { PaginationService } from '../../common/services/pagination.service';
import { PaginationQueryDto, PaginatedResponseDto } from '../../common/dtos';
import { CreateBrandDto } from './dto/create-brand.dto';
import { UpdateBrandDto } from './dto/update-brand.dto';
import { BrandResponseDto } from './dto/brand-response.dto';
import type { Brand } from '../../../generated/prisma/client';

@Injectable()
export class BrandService {
  private readonly logger = new Logger(BrandService.name);

  constructor(
    private prisma: PrismaService,
    private paginationService: PaginationService,
  ) {}

  async createBrand(
    createBrandDto: CreateBrandDto,
    sellerId?: string,
  ): Promise<BrandResponseDto> {
    try {
      const brand = await this.prisma.brand.create({
        data: {
          title: createBrandDto.title,
          image_url: createBrandDto.image_url,
          seller_id: sellerId,
        },
      });
      return this.mapBrandToDto(brand);
    } catch (error) {
      this.handleFailure(error, 'create brand');
    }
  }

  async getBrandsBySeller(sellerId: string): Promise<BrandResponseDto[]> {
    const brands = await this.prisma.brand.findMany({
      where: { seller_id: sellerId },
      include: { _count: { select: { products: true } } },
      orderBy: { createdAt: 'desc' },
    });
    return brands.map((brand) => ({
      id: brand.id,
      title: brand.title,
      image_url: brand.image_url,
      seller_id: brand.seller_id,
      productCount: brand._count.products,
    }));
  }

  async getAllBrands(
    paginationQuery?: PaginationQueryDto,
  ): Promise<PaginatedResponseDto<BrandResponseDto>> {
    try {
      const { page, limit } =
        this.paginationService.getValidPaginationParams(paginationQuery);
      const skip = this.paginationService.calculateSkip(page, limit);

      const [brands, total] = await Promise.all([
        this.prisma.brand.findMany({
          include: {
            _count: {
              select: { products: true },
            },
          },
          skip,
          take: limit,
          orderBy: { createdAt: 'desc' },
        }),
        this.prisma.brand.count(),
      ]);

      const meta = this.paginationService.generateMeta(total, page, limit);
      const brandDtos = brands.map((brand) => ({
        id: brand.id,
        title: brand.title,
        image_url: brand.image_url,
        productCount: brand._count.products,
      }));

      return new PaginatedResponseDto(brandDtos, meta);
    } catch (error) {
      this.handleFailure(error, 'get all brands');
    }
  }

  async getBrandById(id: string): Promise<BrandResponseDto> {
    try {
      const brand = await this.prisma.brand.findUnique({
        where: { id },
        include: {
          _count: {
            select: { products: true },
          },
        },
      });

      if (!brand) {
        throw new NotFoundException('Brand not found');
      }

      return {
        id: brand.id,
        title: brand.title,
        image_url: brand.image_url,
        productCount: brand._count.products,
      };
    } catch (error) {
      this.handleFailure(error, 'get brand');
    }
  }

  async updateBrand(
    id: string,
    updateBrandDto: UpdateBrandDto,
    userId: string,
    role: string,
  ): Promise<BrandResponseDto> {
    try {
      await this.assertCanManage(id, userId, role);
      const brand = await this.prisma.brand.update({
        where: { id },
        data: {
          title: updateBrandDto.title,
          image_url: updateBrandDto.image_url,
        },
      });
      return this.mapBrandToDto(brand);
    } catch (error) {
      this.handleFailure(error, 'update brand');
    }
  }

  async deleteBrand(
    id: string,
    userId: string,
    role: string,
  ): Promise<{ message: string }> {
    try {
      await this.assertCanManage(id, userId, role);
      // Product -> Brand is onDelete: Restrict and brand_id is required, so a
      // brand still on products cannot go. Say so instead of failing with 500.
      const productCount = await this.prisma.product.count({
        where: { brand_id: id },
      });
      if (productCount > 0) {
        throw new ConflictException(
          `This brand is used by ${productCount} product${productCount === 1 ? '' : 's'}. Move ${productCount === 1 ? 'it' : 'them'} to another brand or delete ${productCount === 1 ? 'it' : 'them'} first.`,
        );
      }
      await this.prisma.brand.delete({
        where: { id },
      });
      return { message: `Brand with id ${id} deleted successfully` };
    } catch (error) {
      this.handleFailure(error, 'delete brand');
    }
  }

  private mapBrandToDto(brand: Brand): BrandResponseDto {
    return {
      id: brand.id,
      title: brand.title,
      image_url: brand.image_url,
      seller_id: brand.seller_id,
    };
  }

  private async assertCanManage(id: string, userId: string, role: string) {
    const brand = await this.prisma.brand.findUnique({ where: { id } });
    if (!brand) throw new NotFoundException('Brand not found');
    if (role === 'SELLER' && brand.seller_id !== userId) {
      throw new ForbiddenException('You can only manage your own brands');
    }
  }

  private handleFailure(error: unknown, action: string): never {
    if (error instanceof HttpException) throw error;
    this.logger.error(`Failed to ${action}`, error);
    throw new InternalServerErrorException(`Failed to ${action}`);
  }
}
