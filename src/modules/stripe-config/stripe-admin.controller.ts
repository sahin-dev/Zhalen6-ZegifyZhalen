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
import { CurrentUser, Roles } from '../../common/decorators';
import {
  ConnectedAccountsQueryDto,
  CreateStripeConfigDto,
  RemoveConnectedAccountsDto,
  RemoveSellerAccountDto,
  StripePasswordConfirmationDto,
  StripeRemovalsQueryDto,
  UpdateStripeConfigDto,
} from './dto/stripe-config.dto';
import { StripeAdminService } from './stripe-admin.service';

@Controller('admin/stripe')
@Roles('ADMIN', 'SUPER_ADMIN')
export class StripeAdminController {
  constructor(private readonly stripeAdmin: StripeAdminService) {}

  @Get('overview')
  overview() {
    return this.stripeAdmin.overview();
  }

  @Get('configs')
  listConfigs() {
    return this.stripeAdmin.listConfigs();
  }

  @Post('configs')
  createConfig(
    @CurrentUser('sub') adminId: string,
    @Body() dto: CreateStripeConfigDto,
  ) {
    return this.stripeAdmin.createConfig(adminId, dto);
  }

  @Patch('configs/:id')
  updateConfig(
    @CurrentUser('sub') adminId: string,
    @Param('id') id: string,
    @Body() dto: UpdateStripeConfigDto,
  ) {
    return this.stripeAdmin.updateConfig(adminId, id, dto);
  }

  @Post('configs/:id/test')
  testConfig(@Param('id') id: string) {
    return this.stripeAdmin.testConfig(id);
  }

  @Post('configs/:id/activate')
  activateConfig(
    @CurrentUser('sub') adminId: string,
    @Param('id') id: string,
    @Body() dto: StripePasswordConfirmationDto,
  ) {
    return this.stripeAdmin.activateConfig(adminId, id, dto.current_password);
  }

  @Delete('configs/:id')
  deleteConfig(@Param('id') id: string) {
    return this.stripeAdmin.deleteConfig(id);
  }

  @Get('connected-accounts')
  connectedAccounts(@Query() query: ConnectedAccountsQueryDto) {
    return this.stripeAdmin.listConnectedAccounts(query);
  }

  /** Bulk removal runs in the background; follow it through `removals`. */
  @Post('connected-accounts/remove')
  removeMany(
    @CurrentUser('sub') adminId: string,
    @Body() dto: RemoveConnectedAccountsDto,
  ) {
    return this.stripeAdmin.removeMany(adminId, dto);
  }

  @Post('connected-accounts/:sellerId/remove')
  removeSeller(
    @CurrentUser('sub') adminId: string,
    @Param('sellerId') sellerId: string,
    @Body() dto: RemoveSellerAccountDto,
  ) {
    return this.stripeAdmin.removeSeller(adminId, sellerId, dto);
  }

  @Get('removals')
  removals(@Query() query: StripeRemovalsQueryDto) {
    return this.stripeAdmin.listRemovals(query);
  }

  @Post('removals/:id/retry')
  retryRemoval(@Param('id') id: string) {
    return this.stripeAdmin.retryRemoval(id);
  }
}
