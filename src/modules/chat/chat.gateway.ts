import { HttpException, Logger, OnModuleInit } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import {
  ConnectedSocket,
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
} from '@nestjs/websockets';
import {
  REALTIME_NAMESPACE,
  RealtimeGateway,
  type RealtimeSocket,
} from '../../common/realtime/realtime.gateway';
import { ChatService } from './chat.service';

/** Socket acknowledgement returned to every client -> server chat event. */
export type ChatAck<T = undefined> =
  | ({ ok: true } & (T extends undefined ? object : { data: T }))
  | { ok: false; error: string; status?: number };

const MAX_MESSAGE_LENGTH = 4000;
const MAX_PRESENCE_QUERY = 100;
/** Per-socket budget for chat events (the HTTP throttler skips sockets). */
const EVENT_WINDOW_MS = 10_000;
const MAX_EVENTS_PER_WINDOW = 40;

function isId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 64;
}

/**
 * Client -> server chat events on the `/realtime` namespace. Every handler
 * replies through the Socket.IO acknowledgement callback with
 * `{ ok: true, data? }` or `{ ok: false, error }`.
 *
 * - `conversation:join` `{ conversation_id }`: open a chat screen. While
 *   joined, the user receives `typing` events and no push for new messages.
 * - `conversation:leave` `{ conversation_id }`
 * - `message:send` `{ conversation_id, text, client_id? }` -> the stored
 *   message; both participants also receive `message:new`.
 * - `typing` `{ conversation_id, is_typing }`
 * - `message:read` `{ conversation_id }` -> `{ updated }`
 * - `presence:query` `{ user_ids }` -> `{ [userId]: boolean }` (only for
 *   users the caller has a conversation with).
 */
@SkipThrottle()
@WebSocketGateway({ namespace: REALTIME_NAMESPACE })
export class ChatGateway implements OnModuleInit {
  private readonly logger = new Logger(ChatGateway.name);
  private readonly eventBudgets = new WeakMap<
    RealtimeSocket,
    { windowStart: number; count: number }
  >();

  constructor(
    private readonly chat: ChatService,
    private readonly realtime: RealtimeGateway,
  ) {}

  onModuleInit() {
    // Tell conversation partners when someone comes online or goes offline.
    this.realtime.onPresenceChange(async (userId, online, at) => {
      const partners = await this.chat.partnerIds(userId);
      this.realtime.emitToUsers(partners, 'presence:update', {
        user_id: userId,
        online,
        last_seen_at: online ? null : at.toISOString(),
      });
    });
  }

  @SubscribeMessage('conversation:join')
  async join(
    @ConnectedSocket() client: RealtimeSocket,
    @MessageBody() body: { conversation_id?: unknown },
  ): Promise<ChatAck> {
    return this.handle(client, async (userId) => {
      const conversationId = this.requireId(body?.conversation_id);
      await this.chat.getParticipantConversation(userId, conversationId);
      await client.join(this.realtime.conversationRoom(conversationId));
      return undefined;
    });
  }

  @SubscribeMessage('conversation:leave')
  async leave(
    @ConnectedSocket() client: RealtimeSocket,
    @MessageBody() body: { conversation_id?: unknown },
  ): Promise<ChatAck> {
    return this.handle(client, async () => {
      const conversationId = this.requireId(body?.conversation_id);
      await client.leave(this.realtime.conversationRoom(conversationId));
      return undefined;
    });
  }

  @SubscribeMessage('message:send')
  async send(
    @ConnectedSocket() client: RealtimeSocket,
    @MessageBody()
    body: { conversation_id?: unknown; text?: unknown; client_id?: unknown },
  ) {
    return this.handle(client, (userId) => {
      const conversationId = this.requireId(body?.conversation_id);
      const text = typeof body?.text === 'string' ? body.text.trim() : '';
      if (!text) throw new ChatEventError('Message text is required');
      if (text.length > MAX_MESSAGE_LENGTH) {
        throw new ChatEventError(
          `Message must be at most ${MAX_MESSAGE_LENGTH} characters`,
        );
      }
      const clientId =
        typeof body?.client_id === 'string'
          ? body.client_id.slice(0, 64)
          : undefined;
      return this.chat.send(userId, conversationId, text, clientId);
    });
  }

  @SubscribeMessage('typing')
  async typing(
    @ConnectedSocket() client: RealtimeSocket,
    @MessageBody() body: { conversation_id?: unknown; is_typing?: unknown },
  ): Promise<ChatAck> {
    return this.handle(client, (userId) => {
      const conversationId = this.requireId(body?.conversation_id);
      // Only sockets that already joined (and were authorised) may signal.
      if (!client.rooms.has(this.realtime.conversationRoom(conversationId))) {
        throw new ChatEventError('Join the conversation first', 403);
      }
      this.realtime.emitToConversation(
        conversationId,
        'typing',
        {
          conversation_id: conversationId,
          user_id: userId,
          is_typing: body?.is_typing !== false,
        },
        client.id,
      );
      return undefined;
    });
  }

  @SubscribeMessage('message:read')
  async read(
    @ConnectedSocket() client: RealtimeSocket,
    @MessageBody() body: { conversation_id?: unknown },
  ) {
    return this.handle(client, async (userId) => {
      const conversationId = this.requireId(body?.conversation_id);
      const result = await this.chat.markRead(userId, conversationId);
      return { updated: result.count };
    });
  }

  @SubscribeMessage('presence:query')
  async presence(
    @ConnectedSocket() client: RealtimeSocket,
    @MessageBody() body: { user_ids?: unknown },
  ) {
    return this.handle(client, async (userId) => {
      const requested = Array.isArray(body?.user_ids)
        ? body.user_ids.filter(isId).slice(0, MAX_PRESENCE_QUERY)
        : [];
      const partners = new Set(await this.chat.partnerIds(userId));
      const entries = await Promise.all(
        requested
          .filter((id) => partners.has(id))
          .map(async (id) => [id, await this.realtime.isOnline(id)] as const),
      );
      return Object.fromEntries(entries);
    });
  }

  private withinBudget(client: RealtimeSocket) {
    const now = Date.now();
    const budget = this.eventBudgets.get(client);
    if (!budget || now - budget.windowStart > EVENT_WINDOW_MS) {
      this.eventBudgets.set(client, { windowStart: now, count: 1 });
      return true;
    }
    budget.count += 1;
    return budget.count <= MAX_EVENTS_PER_WINDOW;
  }

  private requireId(value: unknown): string {
    if (!isId(value)) throw new ChatEventError('conversation_id is required');
    return value;
  }

  private async handle<T>(
    client: RealtimeSocket,
    action: (userId: string) => Promise<T> | T,
  ): Promise<ChatAck<T>> {
    const userId = client.data.userId;
    if (!userId) return { ok: false, error: 'Not authenticated', status: 401 };
    if (!this.withinBudget(client)) {
      return { ok: false, error: 'Too many requests', status: 429 };
    }
    try {
      const data = await action(userId);
      return (
        data === undefined ? { ok: true } : { ok: true, data }
      ) as ChatAck<T>;
    } catch (error) {
      if (error instanceof ChatEventError || error instanceof HttpException) {
        const status =
          error instanceof HttpException ? error.getStatus() : error.status;
        return { ok: false, error: error.message, status };
      }
      this.logger.error('Chat socket event failed', error as Error);
      return { ok: false, error: 'Something went wrong', status: 500 };
    }
  }
}

class ChatEventError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}
