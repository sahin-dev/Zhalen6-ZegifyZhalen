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
  CreateReportDto,
  ReportStatus,
  UpdateReportStatusDto,
  ReportActionDto,
} from './dto/moderation.dto';
import { ModerationService } from './moderation.service';

@Controller('moderation')
export class ModerationController {
  constructor(private readonly moderation: ModerationService) {}

  @Post('blocks/:userId')
  block(
    @CurrentUser('sub') userId: string,
    @Param('userId') blockedId: string,
  ) {
    return this.moderation.block(userId, blockedId);
  }

  @Delete('blocks/:userId')
  unblock(
    @CurrentUser('sub') userId: string,
    @Param('userId') blockedId: string,
  ) {
    return this.moderation.unblock(userId, blockedId);
  }

  @Get('blocks')
  blocks(@CurrentUser('sub') userId: string) {
    return this.moderation.blockedUsers(userId);
  }

  @Post('reports')
  report(@CurrentUser('sub') userId: string, @Body() dto: CreateReportDto) {
    return this.moderation.report(userId, dto);
  }

  @Get('reports')
  @Roles('ADMIN', 'SUPER_ADMIN')
  reports(@Query('status') status?: ReportStatus) {
    return this.moderation.listReports(status);
  }

  @Get('reports/:id')
  @Roles('ADMIN', 'SUPER_ADMIN')
  reportDetails(@Param('id') id: string) { return this.moderation.reportDetails(id); }

  @Post('reports/:id/action')
  @Roles('ADMIN', 'SUPER_ADMIN')
  actionReport(@Param('id') id: string, @CurrentUser('sub') actorId: string,
    @Body() dto: ReportActionDto) {
    return this.moderation.actionReport(id, actorId, dto.action, dto.days);
  }

  @Patch('reports/:id/status')
  @Roles('ADMIN', 'SUPER_ADMIN')
  updateReport(@Param('id') id: string, @Body() dto: UpdateReportStatusDto) {
    return this.moderation.updateReportStatus(id, dto.status);
  }
}
