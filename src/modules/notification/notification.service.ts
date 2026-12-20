import { Injectable, NotFoundException } from '@nestjs/common';
import { PaginationQueryDto, PaginatedResponseDto } from '../../common/dtos';
import { PaginationService } from '../../common/services/pagination.service';
import { PrismaService } from '../../prisma/prisma.service';
import { FirebaseMessagingProvider } from '../../common/providers/firebase-messaging.provider';
import { RealtimeGateway } from '../../common/realtime/realtime.gateway';
import { CreateNotificationDto } from './dto/create-notification.dto';
import { UpdateFcmTokenDto } from './dto/update-fcm-token.dto';

@Injectable()
export class NotificationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pagination: PaginationService,
    private readonly firebaseMessaging: FirebaseMessagingProvider,
    private readonly realtime: RealtimeGateway,
  ) {}

  async create(dto: CreateNotificationDto) {
    const notification = await this.prisma.notification.create({
      data: { ...dto, level: 'Critical' },
    });
    await this.firebaseMessaging.sendToUser(
      dto.user_id,
      { title: dto.title, body: dto.text },
      {
        notification_id: notification.id,
        type: dto.type,
        reference_id: dto.reference_id,
      },
      // In-app (socket) delivery always; device push only when requested.
      { skipPush: !dto.channels.includes('Firebase') },
    );
    return notification;
  }

  async updateFcmToken(userId: string, dto: UpdateFcmTokenDto) {
    await this.prisma.userFcmToken.upsert({
      where: { token: dto.token },
      create: {
        user_id: userId,
        token: dto.token,
        platform: dto.platform,
        device_id: dto.device_id,
        lastUsedAt: new Date(),
      },
      update: {
        user_id: userId,
        platform: dto.platform,
        device_id: dto.device_id,
        lastUsedAt: new Date(),
      },
    });

    return { message: 'FCM token updated successfully' };
  }

  async deleteFcmToken(userId: string, token: string) {
    await this.prisma.userFcmToken.deleteMany({
      where: { user_id: userId, token },
    });
    return { message: 'FCM token removed successfully' };
  }

  async list(userId: string, query: PaginationQueryDto) {
    const { page, limit } = this.pagination.getValidPaginationParams(query);
    const [data, total, unread] = await Promise.all([
      this.prisma.notification.findMany({
        where: { user_id: userId },
        orderBy: { createdAt: 'desc' },
        skip: this.pagination.calculateSkip(page, limit),
        take: limit,
      }),
      this.prisma.notification.count({ where: { user_id: userId } }),
      this.prisma.notification.count({
        where: { user_id: userId, readAt: null },
      }),
    ]);
    return {
      ...new PaginatedResponseDto(
        data,
        this.pagination.generateMeta(total, page, limit),
      ),
      unread,
    };
  }

  async unreadCount(userId: string) {
    const unread = await this.prisma.notification.count({
      where: { user_id: userId, readAt: null },
    });
    return { unread };
  }

  async markRead(userId: string, id: string) {
    const exists = await this.prisma.notification.count({
      where: { id, user_id: userId },
    });
    if (!exists) throw new NotFoundException('Notification not found');
    await this.prisma.notification.updateMany({
      where: { id, user_id: userId, readAt: null },
      data: { readAt: new Date() },
    });
    await this.syncUnread(userId);
    return { message: 'Notification marked as read' };
  }

  async markAllRead(userId: string) {
    const result = await this.prisma.notification.updateMany({
      where: { user_id: userId, readAt: null },
      data: { readAt: new Date() },
    });
    await this.syncUnread(userId);
    return result;
  }

  async remove(userId: string, id: string) {
    const result = await this.prisma.notification.deleteMany({
      where: { id, user_id: userId },
    });
    if (!result.count) throw new NotFoundException('Notification not found');
    await this.syncUnread(userId);
    return { message: 'Notification deleted' };
  }

  /** Keeps badges consistent across the user's devices. */
  private async syncUnread(userId: string) {
    const { unread } = await this.unreadCount(userId);
    this.realtime.emitToUsers([userId], 'notification:unread', { unread });
  }
}
