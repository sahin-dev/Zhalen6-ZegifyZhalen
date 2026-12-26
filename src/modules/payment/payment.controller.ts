import { SkipThrottle } from '@nestjs/throttler';
import { Body, Controller, Get, Headers, Param, Post, Req } from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request } from 'express';
import { CurrentUser, Public, Roles } from '../../common/decorators';
import { PaymentService } from './payment.service';
import { ConfirmApplePromotionDto } from './dto/confirm-apple-promotion.dto';
import { ConfirmGooglePromotionDto } from './dto/confirm-google-promotion.dto';

@Controller('payments')
export class PaymentController {
  constructor(private readonly payments: PaymentService) {}

  /** Publishable key of the active Stripe platform; apps read it at startup. */
  @Public()
  @Get('stripe/config')
  stripeConfig() {
    return this.payments.publicStripeConfig();
  }

  @Post('orders/:orderId/intent')
  @Roles('BUYER')
  orderIntent(
    @CurrentUser('sub') userId: string,
    @Param('orderId') orderId: string,
  ) {
    return this.payments.createOrderIntent(userId, orderId);
  }

  @Post('promotions/:promotionId/apple/confirm')
  @Roles('SELLER')
  confirmApplePromotion(@CurrentUser('sub') userId: string,
    @Param('promotionId') promotionId: string,
    @Body() dto: ConfirmApplePromotionDto) {
    return this.payments.confirmApplePromotion(userId, promotionId, dto.transaction_id);
  }

  @Post('promotions/:promotionId/google/confirm')
  @Roles('SELLER')
  confirmGooglePromotion(@CurrentUser('sub') userId: string,
    @Param('promotionId') promotionId: string,
    @Body() dto: ConfirmGooglePromotionDto) {
    return this.payments.confirmGooglePromotion(userId, promotionId, dto.purchase_token);
  }

  @Public()
  @SkipThrottle()
  @Post('stripe/webhook')
  webhook(
    @Req() request: RawBodyRequest<Request>,
    @Headers('stripe-signature') signature?: string,
  ) {
    return this.payments.handleWebhook(request.rawBody, signature);
  }

  @Public()
  @SkipThrottle()
  @Post('apple/notifications')
  appleNotification(@Body() body: { signedPayload?: string }) {
    return this.payments.handleAppleNotification(body?.signedPayload);
  }

  @Public()
  @SkipThrottle()
  @Post('google/notifications')
  googleNotification(@Headers('authorization') authorization: string,
    @Body() body: { message?: { data?: string; messageId?: string } }) {
    return this.payments.handleGoogleNotification(authorization, body);
  }
}
