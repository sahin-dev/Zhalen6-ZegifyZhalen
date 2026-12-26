import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { ProductModule } from './modules/product/product.module';
import { CartModule } from './modules/cart/cart.module';
import { OrderModule } from './modules/order/order.module';
import { BrandModule } from './modules/brand/brand.module';
import { CategoryModule } from './modules/category/category.module';
import { AuthModule } from './modules/auth/auth.module';
import { SitePolicyModule } from './modules/site-policy/site-policy.module';
import { ConfigModule } from '@nestjs/config';
import dbConfig from './config/db.config';
import { PrismaModule } from './prisma/prisma.module';
import smtpConfig from './config/smtp.config';
import jwtConfig from './config/jwt.config';
import firebaseConfig from './config/firebase.config';
import { JwtAuthGuard } from './modules/auth/guards/jwt-auth.guard';
import { RolesGuard } from './common/guards/roles.guard';
import { FirebaseMessagingModule } from './common/providers/firebase-messaging.module';
import { UserModule } from './modules/user/user.module';
import { SellerModule } from './modules/seller/seller.module';
import { NotificationModule } from './modules/notification/notification.module';
import { ChatModule } from './modules/chat/chat.module';
import { PromotionModule } from './modules/promotion/promotion.module';
import { SupportModule } from './modules/support/support.module';
import { UploadModule } from './modules/upload/upload.module';
import { PaymentModule } from './modules/payment/payment.module';
import { StripeConfigModule } from './modules/stripe-config/stripe-config.module';
import { FavoriteModule } from './modules/favorite/favorite.module';
import { ReviewModule } from './modules/review/review.module';
import { ModerationModule } from './modules/moderation/moderation.module';
import { ComplianceModule } from './modules/compliance/compliance.module';
import { DashboardModule } from './modules/dashboard/dashboard.module';
import { RealtimeModule } from './common/realtime/realtime.module';
import { StorageModule } from './common/storage/storage.module';
import { PrismaExceptionFilter } from './common/filters/prisma-exception.filter';

const rateLimit = (name: string, fallback: number) => {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
};

@Module({
  imports: [
    ConfigModule.forRoot({
      load: [dbConfig, smtpConfig, jwtConfig, firebaseConfig],
      isGlobal: true,
    }),
    // Per-IP request budget; auth routes apply a stricter limit. Set
    // TRUST_PROXY behind a load balancer so the client IP is used.
    ThrottlerModule.forRoot([
      {
        name: 'default',
        ttl: 60_000,
        limit: rateLimit('RATE_LIMIT_PER_MINUTE', 300),
      },
    ]),
    PrismaModule,
    StorageModule,
    RealtimeModule,
    FirebaseMessagingModule,
    StripeConfigModule,
    AuthModule,
    UserModule,
    SellerModule,
    ProductModule,
    CartModule,
    OrderModule,
    BrandModule,
    CategoryModule,
    SitePolicyModule,
    NotificationModule,
    ChatModule,
    PromotionModule,
    PaymentModule,
    FavoriteModule,
    ReviewModule,
    ModerationModule,
    ComplianceModule,
    DashboardModule,
    SupportModule,
    UploadModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
    {
      provide: APP_GUARD,
      useClass: RolesGuard,
    },
    {
      provide: APP_FILTER,
      useClass: PrismaExceptionFilter,
    },
  ],
})
export class AppModule {}
