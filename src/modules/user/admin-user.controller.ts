import { Body, Controller, Delete, Get, Param, Patch, Query } from '@nestjs/common';
import { CurrentUser, Roles } from '../../common/decorators';
import { AdminUserQueryDto } from './dto/admin-user-query.dto';
import { AdminUserStatusDto } from './dto/admin-user-status.dto';
import { UserService } from './user.service';

@Controller('admin/users')
@Roles('ADMIN', 'SUPER_ADMIN')
export class AdminUserController {
  constructor(private readonly users: UserService) {}

  @Get()
  list(@Query() query: AdminUserQueryDto) {
    return this.users.listForAdmin(query);
  }

  @Patch(':id/status')
  setStatus(
    @Param('id') id: string,
    @CurrentUser('sub') actorId: string,
    @Body() dto: AdminUserStatusDto,
  ) {
    return this.users.setBlockedStatus(id, dto.is_blocked, actorId);
  }

  @Delete(':id/suspension')
  clearSuspension(@Param('id') id: string, @CurrentUser('sub') actorId: string) {
    return this.users.clearSuspension(id, actorId);
  }
}
