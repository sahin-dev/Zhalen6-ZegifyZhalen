import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Query,
  Req,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request } from 'express';
import { CategoryService } from './category.service';
import { PaginationQueryDto, PaginatedResponseDto } from '../../common/dtos';
import { Public, Roles } from '../../common/decorators';
import type { UploadedAsset } from '../../common/storage/file-storage.service';
import { CreateCategoryDto } from './dto/create-category.dto';
import { UpdateCategoryDto } from './dto/update-category.dto';
import { CategoryResponseDto } from './dto/category-response.dto';

const MAX_LOGO_BYTES = 2 * 1024 * 1024;
const logoUpload = FileInterceptor('logo', {
  limits: { fileSize: MAX_LOGO_BYTES, files: 1 },
});

@Controller('categories')
export class CategoryController {
  constructor(private readonly categoryService: CategoryService) {}

  /** JSON or multipart/form-data (`title`, `icon`, optional `logo` file). */
  @Post()
  @Roles('ADMIN', 'SUPER_ADMIN')
  @UseInterceptors(logoUpload)
  createCategory(
    @Body() createCategoryDto: CreateCategoryDto,
    @UploadedFile() logo: UploadedAsset | undefined,
    @Req() request: Request,
  ): Promise<CategoryResponseDto> {
    return this.categoryService.createCategory(
      createCategoryDto,
      logo,
      request,
    );
  }

  @Public()
  @Get()
  getAllCategories(
    @Query() paginationQuery: PaginationQueryDto,
  ): Promise<PaginatedResponseDto<CategoryResponseDto>> {
    return this.categoryService.getAllCategories(paginationQuery);
  }

  @Public()
  @Get(':id')
  getCategoryById(@Param('id') id: string): Promise<CategoryResponseDto> {
    return this.categoryService.getCategoryById(id);
  }

  /** JSON or multipart/form-data; a `logo` file replaces the current logo. */
  @Roles('ADMIN', 'SUPER_ADMIN')
  @Put(':id')
  @UseInterceptors(logoUpload)
  updateCategory(
    @Param('id') id: string,
    @Body() updateCategoryDto: UpdateCategoryDto,
    @UploadedFile() logo: UploadedAsset | undefined,
    @Req() request: Request,
  ): Promise<CategoryResponseDto> {
    return this.categoryService.updateCategory(
      id,
      updateCategoryDto,
      logo,
      request,
    );
  }

  /** multipart/form-data with a required `logo` image file. */
  @Roles('ADMIN', 'SUPER_ADMIN')
  @Post(':id/logo')
  @UseInterceptors(logoUpload)
  uploadLogo(
    @Param('id') id: string,
    @UploadedFile() logo: UploadedAsset | undefined,
    @Req() request: Request,
  ): Promise<CategoryResponseDto> {
    return this.categoryService.uploadLogo(id, logo, request);
  }

  @Roles('ADMIN', 'SUPER_ADMIN')
  @Delete(':id/logo')
  removeLogo(@Param('id') id: string): Promise<CategoryResponseDto> {
    return this.categoryService.removeLogo(id);
  }

  @Roles('ADMIN', 'SUPER_ADMIN')
  @Delete(':id')
  deleteCategory(@Param('id') id: string): Promise<{ message: string }> {
    return this.categoryService.deleteCategory(id);
  }
}
