import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
  Query,
} from '@nestjs/common';
import { ProductService } from './product.service';
import { PaginatedResponseDto } from '../../common/dtos';
import { CurrentUser, Public, Roles } from '../../common/decorators';
import { CreateProductDto } from './dto/create-product.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import { ProductResponseDto } from './dto/product-response.dto';
import { ProductQueryDto } from './dto/product-query.dto';

@Controller('products')
export class ProductController {
  constructor(private readonly productService: ProductService) {}

  @Post()
  @Roles('SELLER')
  async createProduct(
    @CurrentUser('sub') sellerId: string,
    @Body() createProductDto: CreateProductDto,
  ): Promise<ProductResponseDto> {
    return this.productService.createProduct(sellerId, createProductDto);
  }

  @Get('mine')
  @Roles('SELLER')
  getMine(
    @CurrentUser('sub') sellerId: string,
    @Query() query: ProductQueryDto,
  ) {
    return this.productService.getProductsBySeller(sellerId, query, true);
  }

  @Get('admin')
  @Roles('ADMIN', 'SUPER_ADMIN')
  getAllProductsForAdmin(@Query() query: ProductQueryDto) {
    return this.productService.getAllProductsForAdmin(query);
  }

  @Get('mine/:id')
  @Roles('SELLER')
  getMineById(@CurrentUser('sub') sellerId: string, @Param('id') id: string) {
    return this.productService.getSellerProductById(id, sellerId);
  }

  @Public()
  @Get()
  async getAllProducts(
    @Query() query: ProductQueryDto,
  ): Promise<PaginatedResponseDto<ProductResponseDto>> {
    return this.productService.getAllProducts(query);
  }

  @Public()
  @Get('verified')
  async getVerifiedProducts(
    @Query() query: ProductQueryDto,
  ): Promise<PaginatedResponseDto<ProductResponseDto>> {
    return this.productService.getAllProducts(query);
  }

  @Public()
  @Get('seller/:seller_id')
  async getProductsBySeller(
    @Param('seller_id') seller_id: string,
    @Query() query: ProductQueryDto,
  ): Promise<PaginatedResponseDto<ProductResponseDto>> {
    return this.productService.getProductsBySeller(seller_id, query);
  }

  @Public()
  @Get('category/:category_id')
  async getProductsByCategory(
    @Param('category_id') category_id: string,
    @Query() query: ProductQueryDto,
  ): Promise<PaginatedResponseDto<ProductResponseDto>> {
    return this.productService.getProductsByCategory(category_id, query);
  }

  @Public()
  @Get('exclusive')
  getExclusiveProducts(@Query() query: ProductQueryDto) {
    return this.productService.getExclusiveProducts(query);
  }

  @Public()
  @Get('featured')
  getFeaturedProducts(@Query() query: ProductQueryDto) {
    return this.productService.getFeaturedProducts(query);
  }

  @Public()
  @Get(':id')
  async getProductById(@Param('id') id: string): Promise<ProductResponseDto> {
    return this.productService.getProductById(id);
  }

  @Put(':id')
  @Roles('SELLER', 'ADMIN', 'SUPER_ADMIN')
  async updateProduct(
    @Param('id') id: string,
    @CurrentUser('sub') userId: string,
    @CurrentUser('role') role: string,
    @Body() updateProductDto: UpdateProductDto,
  ): Promise<ProductResponseDto> {
    return this.productService.updateProduct(
      id,
      updateProductDto,
      userId,
      role,
    );
  }

  @Delete(':id')
  @Roles('SELLER', 'ADMIN', 'SUPER_ADMIN')
  async deleteProduct(
    @Param('id') id: string,
    @CurrentUser('sub') userId: string,
    @CurrentUser('role') role: string,
  ): Promise<{ message: string }> {
    return this.productService.deleteProduct(id, userId, role);
  }
}
