import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { CurrentUser, Public, Roles } from '../../common/decorators';
import {
  CreateReviewDto,
  ReviewQueryDto,
  UpdateReviewDto,
} from './dto/review.dto';
import { ReviewService } from './review.service';

@Controller('products/:productId/reviews')
export class ReviewController {
  constructor(private readonly reviews: ReviewService) {}

  @Public()
  @Get()
  list(@Param('productId') productId: string, @Query() query: ReviewQueryDto) {
    return this.reviews.list(productId, query);
  }

  @Get('eligibility')
  @Roles('BUYER')
  eligibility(
    @Param('productId') productId: string,
    @CurrentUser('sub') userId: string,
  ) {
    return this.reviews.eligibility(productId, userId);
  }

  @Post()
  @Roles('BUYER')
  create(
    @Param('productId') productId: string,
    @CurrentUser('sub') userId: string,
    @Body() dto: CreateReviewDto,
  ) {
    return this.reviews.create(productId, userId, dto);
  }

  @Patch('mine')
  @Roles('BUYER')
  updateMine(
    @Param('productId') productId: string,
    @CurrentUser('sub') userId: string,
    @Body() dto: UpdateReviewDto,
  ) {
    return this.reviews.updateMine(productId, userId, dto);
  }

  @Delete('mine')
  @Roles('BUYER')
  removeMine(
    @Param('productId') productId: string,
    @CurrentUser('sub') userId: string,
  ) {
    return this.reviews.removeMine(productId, userId);
  }
}
