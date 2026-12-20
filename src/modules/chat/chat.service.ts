import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { PaginationQueryDto, PaginatedResponseDto } from '../../common/dtos';
import { FirebaseMessagingProvider } from '../../common/providers/firebase-messaging.provider';
import { PaginationService } from '../../common/services/pagination.service';
import { PrismaService } from '../../prisma/prisma.service';
import { RealtimeGateway } from '../../common/realtime/realtime.gateway';

const participantSelect = {
  id: true,
  full_name: true,
  avatar_url: true,
  address: true,
} as const;

@Injectable()
export class ChatService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pagination: PaginationService,
    private readonly realtime: RealtimeGateway,
    @Optional()
    private readonly firebaseMessaging?: FirebaseMessagingProvider,
  ) {}

  async createConversation(buyerId: string, sellerId: string) {
    await this.assertTermsAccepted(buyerId);
    const seller = await this.prisma.user.findFirst({
      where: { id: sellerId, role: 'SELLER', deletedAt: null },
    });
    if (!seller) throw new NotFoundException('Seller not found');
    await this.assertNotBlocked(buyerId, sellerId);
    return this.prisma.conversation.upsert({
      where: { buyer_id_seller_id: { buyer_id: buyerId, seller_id: sellerId } },
      create: { buyer_id: buyerId, seller_id: sellerId },
      update: {},
      include: {
        buyer: { select: participantSelect },
        seller: { select: participantSelect },
      },
    });
  }

  /** Conversations, newest first, each with `unread_count` for the caller. */
  async list(userId: string) {
    const conversations = await this.prisma.conversation.findMany({
      where: { OR: [{ buyer_id: userId }, { seller_id: userId }] },
      include: {
        buyer: { select: participantSelect },
        seller: { select: participantSelect },
        messages: { take: 1, orderBy: { createdAt: 'desc' } },
      },
      orderBy: { lastMessageAt: 'desc' },
    });
    const unread = await this.unreadByConversation(
      userId,
      conversations.map((conversation) => conversation.id),
    );
    return conversations.map((conversation) => ({
      ...conversation,
      unread_count: unread.get(conversation.id) ?? 0,
    }));
  }

  /** Total unread messages across all of the user's conversations. */
  async unreadCount(userId: string) {
    const unread = await this.prisma.message.count({
      where: {
        sender_id: { not: userId },
        readAt: null,
        conversation: {
          is: { OR: [{ buyer_id: userId }, { seller_id: userId }] },
        },
      },
    });
    return { unread };
  }

  /** Throws unless the user takes part in the conversation. */
  async getParticipantConversation(userId: string, conversationId: string) {
    return this.assertParticipant(userId, conversationId);
  }

  /** Conversation partners of a user (for presence fan-out and queries). */
  async partnerIds(userId: string): Promise<string[]> {
    const conversations = await this.prisma.conversation.findMany({
      where: { OR: [{ buyer_id: userId }, { seller_id: userId }] },
      select: { buyer_id: true, seller_id: true },
    });
    return [
      ...new Set(
        conversations.map((conversation) =>
          conversation.buyer_id === userId
            ? conversation.seller_id
            : conversation.buyer_id,
        ),
      ),
    ];
  }

  private async unreadByConversation(userId: string, ids: string[]) {
    if (!ids.length) return new Map<string, number>();
    const grouped = await this.prisma.message.groupBy({
      by: ['conversation_id'],
      where: {
        conversation_id: { in: ids },
        sender_id: { not: userId },
        readAt: null,
      },
      _count: { _all: true },
    });
    return new Map(
      grouped.map((entry) => [entry.conversation_id, entry._count._all]),
    );
  }

  async messages(
    userId: string,
    conversationId: string,
    query: PaginationQueryDto,
  ) {
    await this.assertParticipant(userId, conversationId);
    const { page, limit } = this.pagination.getValidPaginationParams(query);
    const [data, total] = await Promise.all([
      this.prisma.message.findMany({
        where: { conversation_id: conversationId },
        orderBy: { createdAt: 'desc' },
        skip: this.pagination.calculateSkip(page, limit),
        take: limit,
      }),
      this.prisma.message.count({ where: { conversation_id: conversationId } }),
    ]);
    return new PaginatedResponseDto(
      data.reverse(),
      this.pagination.generateMeta(total, page, limit),
    );
  }

  /**
   * Stores a message and fans it out: `message:new` to both participants'
   * sockets and an FCM push to the recipient unless they have the
   * conversation open. `clientId` is echoed back so clients can reconcile
   * optimistic messages.
   */
  async send(
    userId: string,
    conversationId: string,
    rawText: string,
    clientId?: string,
  ) {
    const text = rawText.trim();
    if (!text) throw new BadRequestException('Message text is required');
    // Independent lookups run in parallel: each is a database round trip.
    const [senderRecord, conversation] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: userId },
        select: { ...participantSelect, terms_accepted_at: true },
      }),
      this.assertParticipant(userId, conversationId),
    ]);
    if (!senderRecord?.terms_accepted_at) {
      throw new ForbiddenException(
        'Accept the Terms and Privacy Policy before using messaging',
      );
    }
    const sender = {
      id: senderRecord.id,
      full_name: senderRecord.full_name,
      avatar_url: senderRecord.avatar_url,
      address: senderRecord.address,
    };
    const recipientId =
      conversation.buyer_id === userId
        ? conversation.seller_id
        : conversation.buyer_id;
    await this.assertNotBlocked(userId, recipientId);
    const result = await this.prisma.$transaction(async (tx) => {
      const message = await tx.message.create({
        data: { conversation_id: conversationId, sender_id: userId, text },
      });
      await tx.conversation.update({
        where: { id: conversationId },
        data: { lastMessageAt: message.createdAt },
      });
      const notification = await tx.notification.create({
        data: {
          user_id: recipientId,
          title: sender.full_name
            ? `New message from ${sender.full_name}`
            : 'New message',
          text: text.slice(0, 120),
          channels: ['Firebase'],
          level: 'Critical',
          type: 'message_received',
          reference_id: conversationId,
        },
      });
      return { message, notification };
    });
    this.realtime.emitToUsers([userId, recipientId], 'message:new', {
      conversation_id: conversationId,
      client_id: clientId ?? null,
      sender,
      message: result.message,
    });
    const viewing = await this.realtime
      .isViewingConversation(recipientId, conversationId)
      .catch(() => false);
    await this.firebaseMessaging?.sendToUser(
      recipientId,
      {
        title: result.notification.title,
        body: result.notification.text,
      },
      {
        notification_id: result.notification.id,
        type: result.notification.type,
        conversation_id: conversationId,
        sender_id: userId,
      },
      { threadId: `conversation:${conversationId}`, skipPush: viewing },
    );
    return { ...result.message, client_id: clientId ?? null };
  }

  async markRead(userId: string, conversationId: string) {
    const conversation = await this.assertParticipant(userId, conversationId);
    const result = await this.prisma.message.updateMany({
      where: {
        conversation_id: conversationId,
        sender_id: { not: userId },
        readAt: null,
      },
      data: { readAt: new Date() },
    });
    const otherUserId =
      conversation.buyer_id === userId
        ? conversation.seller_id
        : conversation.buyer_id;
    if (result.count) {
      // The reader's other devices also need to clear their unread badge.
      this.realtime.emitToUsers([otherUserId, userId], 'conversation:read', {
        conversation_id: conversationId,
        read_by: userId,
        read_at: new Date().toISOString(),
      });
      // Chat pushes for this conversation are no longer unread either.
      await this.prisma.notification.updateMany({
        where: {
          user_id: userId,
          type: 'message_received',
          reference_id: conversationId,
          readAt: null,
        },
        data: { readAt: new Date() },
      });
      const unread = await this.prisma.notification.count({
        where: { user_id: userId, readAt: null },
      });
      this.realtime.emitToUsers([userId], 'notification:unread', { unread });
    }
    return result;
  }

  private async assertParticipant(userId: string, conversationId: string) {
    const conversation = await this.prisma.conversation.findUnique({
      where: { id: conversationId },
    });
    if (!conversation) throw new NotFoundException('Conversation not found');
    if (conversation.buyer_id !== userId && conversation.seller_id !== userId) {
      throw new ForbiddenException('Conversation access denied');
    }
    return conversation;
  }

  private async assertNotBlocked(firstUserId: string, secondUserId: string) {
    const block = await this.prisma.userBlock.findFirst({
      where: {
        OR: [
          { blocker_id: firstUserId, blocked_id: secondUserId },
          { blocker_id: secondUserId, blocked_id: firstUserId },
        ],
      },
      select: { blocker_id: true },
    });
    if (block) {
      throw new ForbiddenException(
        'Messaging is unavailable between these users',
      );
    }
  }

  private async assertTermsAccepted(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { terms_accepted_at: true },
    });
    if (!user?.terms_accepted_at) {
      throw new ForbiddenException(
        'Accept the Terms and Privacy Policy before using messaging',
      );
    }
  }
}
