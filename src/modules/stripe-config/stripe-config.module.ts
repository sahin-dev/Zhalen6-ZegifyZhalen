import { Global, Module } from '@nestjs/common';
import { PaginationService } from '../../common/services/pagination.service';
import { PrismaModule } from '../../prisma/prisma.module';
import { StripeAccountRemovalService } from './stripe-account-removal.service';
import { StripeAdminController } from './stripe-admin.controller';
import { StripeAdminService } from './stripe-admin.service';
import { StripeClientService } from './stripe-client.service';

/** Global: payments, sellers, products and the dashboard all need Stripe. */
@Global()
@Module({
  imports: [PrismaModule],
  controllers: [StripeAdminController],
  providers: [
    StripeClientService,
    StripeAccountRemovalService,
    StripeAdminService,
    PaginationService,
  ],
  exports: [StripeClientService, StripeAccountRemovalService],
})
export class StripeConfigModule {}
