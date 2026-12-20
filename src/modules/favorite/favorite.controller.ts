import { Controller, Delete, Get, Param, Post, Query } from '@nestjs/common';
import { CurrentUser, Roles } from '../../common/decorators';
import { PaginationQueryDto } from '../../common/dtos';
import { FavoriteService } from './favorite.service';

@Controller('favorites')
@Roles('BUYER')
export class FavoriteController {
  constructor(private readonly favorites: FavoriteService) {}

  @Get()
  list(@CurrentUser('sub') userId: string, @Query() query: PaginationQueryDto) {
    return this.favorites.list(userId, query);
  }

  @Post(':productId')
  add(
    @CurrentUser('sub') userId: string,
    @Param('productId') productId: string,
  ) {
    return this.favorites.add(userId, productId);
  }

  @Delete(':productId')
  remove(
    @CurrentUser('sub') userId: string,
    @Param('productId') productId: string,
  ) {
    return this.favorites.remove(userId, productId);
  }
}
