import { Controller, Get, Query } from '@nestjs/common';
import { Roles } from '../../common/decorators';
import { DashboardYearQueryDto } from './dashboard-year-query.dto';
import { DashboardService } from './dashboard.service';

@Controller('dashboard')
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get('summary')
  @Roles('ADMIN', 'SUPER_ADMIN')
  summary() {
    return this.dashboard.getSummary();
  }

  @Get('growth')
  @Roles('ADMIN', 'SUPER_ADMIN')
  growth(@Query() query: DashboardYearQueryDto) {
    return this.dashboard.getGrowth(query.year);
  }

  @Get('review-stats')
  @Roles('CHECKER', 'ADMIN', 'SUPER_ADMIN')
  reviewStats() {
    return this.dashboard.getReviewStats();
  }
}
