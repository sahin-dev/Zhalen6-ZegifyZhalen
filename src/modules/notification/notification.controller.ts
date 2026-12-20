import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Delete,
} from '@nestjs/common';
import { CurrentUser, Roles } from '../../common/decorators';
import { PaginationQueryDto } from '../../common/dtos';
import { CreateNotificationDto } from './dto/create-notification.dto';
import { NotificationService } from './notification.service';
import { UpdateFcmTokenDto } from './dto/update-fcm-token.dto';

@Controller('notifications')
export class NotificationController {
  constructor(private readonly notifications: NotificationService) {}

  @Get()
  list(@CurrentUser('sub') userId: string, @Query() query: PaginationQueryDto) {
    return this.notifications.list(userId, query);
  }

  @Get('unread-count')
  unreadCount(@CurrentUser('sub') userId: string) {
    return this.notifications.unreadCount(userId);
  }

  @Patch('read-all')
  markAllRead(@CurrentUser('sub') userId: string) {
    return this.notifications.markAllRead(userId);
  }

  @Patch(':id/read')
  markRead(@CurrentUser('sub') userId: string, @Param('id') id: string) {
    return this.notifications.markRead(userId, id);
  }

  @Post('fcm-token')
  updateFcmToken(
    @CurrentUser('sub') userId: string,
    @Body() dto: UpdateFcmTokenDto,
  ) {
    return this.notifications.updateFcmToken(userId, dto);
  }

  @Delete('fcm-token')
  deleteFcmToken(
    @CurrentUser('sub') userId: string,
    @Body() dto: UpdateFcmTokenDto,
  ) {
    return this.notifications.deleteFcmToken(userId, dto.token);
  }

  // Declared after `fcm-token` so that path is not captured as an id.
  @Delete(':id')
  remove(@CurrentUser('sub') userId: string, @Param('id') id: string) {
    return this.notifications.remove(userId, id);
  }

  @Post()
  @Roles('ADMIN', 'SUPER_ADMIN')
  create(@Body() dto: CreateNotificationDto) {
    return this.notifications.create(dto);
  }
}
