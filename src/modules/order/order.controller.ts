import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { CurrentUser, Roles } from '../../common/decorators';
import {
  BuyNowDto,
  BuyNowQuoteQueryDto,
  CreateOrderDto,
  CreateRefundDto,
  OrderQueryDto,
  ReviewRefundDto,
  RefundQueryDto,
  UpdateOrderStatusDto,
} from './dto/create-order.dto';
import { OrderService } from './order.service';

@Controller('orders')
export class OrderController {
  constructor(private readonly orderService: OrderService) {}

  @Post('checkout')
  @Roles('BUYER')
  checkout(@CurrentUser('sub') userId: string, @Body() dto: CreateOrderDto) {
    return this.orderService.checkout(userId, dto);
  }

  @Post()
  @Roles('BUYER')
  checkoutCompatibility(
    @CurrentUser('sub') userId: string,
    @Body() dto: CreateOrderDto,
  ) {
    return this.orderService.checkout(userId, dto);
  }

  // Static Buy Now routes stay above every `:id` route.
  @Post('buy-now')
  @Roles('BUYER')
  buyNow(@CurrentUser('sub') userId: string, @Body() dto: BuyNowDto) {
    return this.orderService.buyNow(userId, dto);
  }

  @Get('buy-now/quote')
  @Roles('BUYER')
  buyNowQuote(@Query() query: BuyNowQuoteQueryDto) {
    return this.orderService.buyNowQuote(query);
  }

  @Get('mine')
  @Roles('BUYER', 'SELLER')
  listMine(
    @CurrentUser('sub') userId: string,
    @CurrentUser('role') role: string,
    @Query() query: OrderQueryDto,
  ) {
    return this.orderService.listForUser(userId, role, query, query.status);
  }

  @Get('quote')
  @Roles('BUYER')
  quote(
    @CurrentUser('sub') userId: string,
    @Query('cart_item_ids') cartItemIds?: string | string[],
  ) {
    return this.orderService.quote(userId, cartItemIds);
  }

  @Get('stats')
  @Roles('ADMIN', 'SUPER_ADMIN')
  stats() {
    return this.orderService.getStats();
  }

  @Get('refunds')
  @Roles('ADMIN', 'SUPER_ADMIN')
  listRefunds(@Query() query: RefundQueryDto) {
    return this.orderService.listRefunds(query);
  }

  @Get('payouts')
  @Roles('ADMIN', 'SUPER_ADMIN')
  listPayouts(@Query() query: OrderQueryDto) {
    return this.orderService.listPayouts(query);
  }

  @Post(':id/payout')
  @Roles('ADMIN', 'SUPER_ADMIN')
  retryPayout(@Param('id') id: string) {
    return this.orderService.retryPayout(id);
  }

  @Post(':id/payout/reverse')
  @Roles('ADMIN', 'SUPER_ADMIN')
  retryPayoutReversal(@Param('id') id: string) {
    return this.orderService.retryPayoutReversal(id);
  }

  @Get()
  @Roles('ADMIN', 'SUPER_ADMIN')
  listAll(@Query() query: OrderQueryDto) {
    return this.orderService.listAll(query, query.status);
  }

  @Get(':id')
  getOne(
    @Param('id') id: string,
    @CurrentUser('sub') userId: string,
    @CurrentUser('role') role: string,
  ) {
    return this.orderService.getOne(id, userId, role);
  }

  @Patch(':id/status')
  @Roles('SELLER', 'ADMIN', 'SUPER_ADMIN')
  setStatus(
    @Param('id') id: string,
    @CurrentUser('sub') userId: string,
    @CurrentUser('role') role: string,
    @Body() dto: UpdateOrderStatusDto,
  ) {
    return this.orderService.setStatus(id, dto, userId, role);
  }

  @Post(':id/cancel')
  @Roles('BUYER')
  cancel(@Param('id') id: string, @CurrentUser('sub') userId: string) {
    return this.orderService.cancel(id, userId);
  }

  @Post(':id/refund')
  @Roles('BUYER')
  refund(
    @Param('id') id: string,
    @CurrentUser('sub') userId: string,
    @Body() dto: CreateRefundDto,
  ) {
    return this.orderService.requestRefund(id, userId, dto);
  }

  @Patch('refunds/:refundId')
  @Roles('ADMIN', 'SUPER_ADMIN')
  reviewRefund(
    @Param('refundId') refundId: string,
    @Body() dto: ReviewRefundDto,
  ) {
    return this.orderService.reviewRefund(refundId, dto);
  }

  @Post('refunds/:refundId/retry')
  @Roles('ADMIN', 'SUPER_ADMIN')
  retryRefund(@Param('refundId') refundId: string) {
    return this.orderService.retryRefund(refundId);
  }
}
