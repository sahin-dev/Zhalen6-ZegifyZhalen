import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  Param,
  Post,
  Put,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { CurrentUser, Public, Roles } from '../../common/decorators';
import {
  ReviewSellerDto,
  UpsertBusinessProfileDto,
} from './dto/upsert-business-profile.dto';
import { TopDealsQueryDto } from './dto/top-deals-query.dto';
import { SellerService } from './seller.service';

@Controller('sellers')
export class SellerController {
  constructor(private readonly sellerService: SellerService) {}

  @Public()
  @Get('stripe/return')
  @Header('Content-Type', 'text/html; charset=utf-8')
  @Header('Cache-Control', 'no-store')
  @Header(
    'Content-Security-Policy',
    "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
  )
  stripeReturn() {
    return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="0;url=zegify://stripe/return"><title>Return to Zegify</title><style>body{font:16px/1.5 system-ui,sans-serif;max-width:36rem;margin:3rem auto;padding:0 1rem;color:#202124}a{display:inline-block;padding:.8rem 1.2rem;background:#2457d6;color:white;border-radius:.5rem;text-decoration:none}</style></head><body><main><h1>Return to Zegify</h1><p>Stripe onboarding has ended. Open the app to check whether your seller account is ready.</p><p><a href="zegify://stripe/return">Open Zegify</a></p><p>If the app does not open automatically, tap the button above. You can continue onboarding later from your seller profile.</p></main></body></html>';
  }

  @Public()
  @Get('stripe/refresh')
  async stripeRefresh(
    @Query('state') state: string,
    @Res() response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');
    try {
      const url = await this.sellerService.refreshStripeOnboarding(state);
      return response.redirect(303, url);
    } catch (error) {
      const expired = error instanceof BadRequestException;
      return response
        .status(expired ? 400 : 503)
        .type('html')
        .send(
          expired
            ? '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Stripe link expired</title></head><body><main><h1>Stripe link expired</h1><p>Open Zegify and start Stripe onboarding again from your seller profile.</p><a href="zegify://stripe/return">Open Zegify</a></main></body></html>'
            : '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Stripe temporarily unavailable</title></head><body><main><h1>Stripe is temporarily unavailable</h1><p>Please try again from your seller profile.</p><a href="zegify://stripe/return">Open Zegify</a></main></body></html>',
        );
    }
  }

  @Get('me/stripe')
  @Roles('SELLER')
  stripeStatus(@CurrentUser('sub') sellerId: string) {
    return this.sellerService.stripeStatus(sellerId);
  }

  @Post('me/stripe/onboarding')
  @Roles('SELLER')
  stripeOnboarding(@CurrentUser('sub') sellerId: string) {
    return this.sellerService.stripeOnboarding(sellerId);
  }

  @Get('me/business-profile')
  @Roles('SELLER')
  getMine(@CurrentUser('sub') sellerId: string) {
    return this.sellerService.getBusinessProfile(sellerId);
  }

  @Get('me/top-deals')
  @Roles('SELLER')
  topDeals(
    @CurrentUser('sub') sellerId: string,
    @Query() query: TopDealsQueryDto,
  ) {
    return this.sellerService.getTopDeals(sellerId, query.page, query.limit);
  }

  @Get('me/earnings')
  @Roles('SELLER')
  earnings(@CurrentUser('sub') sellerId: string) {
    return this.sellerService.getEarnings(sellerId);
  }

  @Put('me/business-profile')
  @Roles('SELLER')
  upsertMine(
    @CurrentUser('sub') sellerId: string,
    @Body() dto: UpsertBusinessProfileDto,
  ) {
    return this.sellerService.upsertBusinessProfile(sellerId, dto);
  }

  @Get('pending')
  @Roles('CHECKER', 'ADMIN', 'SUPER_ADMIN')
  listPending() {
    return this.sellerService.listPending();
  }

  @Get(':sellerId/business-profile')
  @Roles('CHECKER', 'ADMIN', 'SUPER_ADMIN')
  getForReview(@Param('sellerId') sellerId: string) {
    return this.sellerService.getBusinessProfileForReview(sellerId);
  }

  @Get(':sellerId/stripe')
  @Roles('CHECKER', 'ADMIN', 'SUPER_ADMIN')
  stripeStatusForReview(@Param('sellerId') sellerId: string) {
    return this.sellerService.stripeStatus(sellerId);
  }

  @Put(':sellerId/review')
  @Roles('CHECKER', 'ADMIN', 'SUPER_ADMIN')
  review(@Param('sellerId') sellerId: string, @Body() dto: ReviewSellerDto) {
    return this.sellerService.review(sellerId, dto);
  }
}
