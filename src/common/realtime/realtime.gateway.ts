import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
  OnGatewayConnection,
  OnGatewayDisconnect,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import type { DefaultEventsMap, Server, Socket } from 'socket.io';
import type { AuthenticatedUser } from '../decorators/current-user.decorator';
import { PrismaService } from '../../prisma/prisma.service';

export interface RealtimeSocketData {
  userId?: string;
  role?: string;
}

export type RealtimeSocket = Socket<
  DefaultEventsMap,
  DefaultEventsMap,
  DefaultEventsMap,
  RealtimeSocketData
>;

export type PresenceListener = (
  userId: string,
  online: boolean,
  lastSeenAt: Date,
) => void | Promise<void>;

/** Socket.IO namespace shared by every realtime feature. */
export const REALTIME_NAMESPACE = '/realtime';

function socketOriginAllowed(
  origin: string | undefined,
  callback: (error: Error | null, allowed?: boolean) => void,
) {
  // Native mobile clients do not send a browser Origin header.
  if (!origin) return callback(null, true);

  const configured =
    process.env.SOCKET_ALLOWED_ORIGINS ?? process.env.CORS_ORIGIN ?? '';
  const allowed = configured
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);

  if (allowed.includes(origin) || process.env.NODE_ENV !== 'production') {
    return callback(null, true);
  }
  return callback(new Error('Socket origin is not allowed'));
}

/**
 * Authenticates sockets (JWT in `auth.token` or an `Authorization: Bearer`
 * header), puts each socket in a per-user room and tracks presence.
 *
 * Server -> client events: `realtime:ready`, `auth:error`,
 * `notification:new`, `message:new`, `conversation:read`, `typing`,
 * `presence:update`, `notification:unread`. Chat client -> server events are
 * handled by ChatGateway on the same namespace.
 */
@WebSocketGateway({
  namespace: REALTIME_NAMESPACE,
  cors: { origin: socketOriginAllowed, credentials: true },
  transports: ['websocket', 'polling'],
  pingInterval: 25_000,
  pingTimeout: 20_000,
})
export class RealtimeGateway
  implements OnGatewayConnection, OnGatewayDisconnect
{
  private readonly logger = new Logger(RealtimeGateway.name);
  private readonly presenceListeners: PresenceListener[] = [];

  @WebSocketServer()
  private server!: Server;

  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  async handleConnection(client: RealtimeSocket) {
    try {
      const token = this.extractToken(client);
      const payload = this.jwt.verify<AuthenticatedUser>(token, {
        secret: this.config.get<string>('jwt.secret'),
      });
      const user = await this.prisma.user.findFirst({
        where: {
          id: payload.sub,
          deletedAt: null,
          is_blocked: false,
          OR: [
            { suspended_until: null },
            { suspended_until: { lte: new Date() } },
          ],
        },
        select: { id: true, role: true },
      });
      if (!user) throw new Error('Account is unavailable');

      client.data.userId = user.id;
      client.data.role = user.role;
      await client.join(this.userRoom(user.id));
      client.emit('realtime:ready', { connected: true, user_id: user.id });

      // First socket for this user (across instances when an adapter is
      // configured) means the user just came online.
      if ((await this.socketCount(user.id)) === 1) {
        this.notifyPresence(user.id, true);
      }
    } catch (error) {
      this.logger.warn(
        `Rejected socket connection ${client.id}: ${(error as Error).message}`,
      );
      client.emit('auth:error', { message: 'Invalid or expired session' });
      client.disconnect(true);
    }
  }

  async handleDisconnect(client: RealtimeSocket) {
    const userId = client.data.userId;
    if (!userId) return;
    this.logger.debug(`Realtime client disconnected for ${userId}`);
    try {
      if ((await this.socketCount(userId)) === 0) {
        this.notifyPresence(userId, false);
      }
    } catch (error) {
      this.logger.warn(`Presence update failed: ${(error as Error).message}`);
    }
  }

  emitToUsers(userIds: string[], event: string, payload: unknown) {
    const rooms = [...new Set(userIds.filter(Boolean))].map((id) =>
      this.userRoom(id),
    );
    if (rooms.length && this.server) this.server.to(rooms).emit(event, payload);
  }

  /** Emits to every socket that joined a conversation room except `exceptSocketId`. */
  emitToConversation(
    conversationId: string,
    event: string,
    payload: unknown,
    exceptSocketId?: string,
  ) {
    if (!this.server) return;
    const target = this.server.to(this.conversationRoom(conversationId));
    (exceptSocketId ? target.except(exceptSocketId) : target).emit(
      event,
      payload,
    );
  }

  async isOnline(userId: string): Promise<boolean> {
    return (await this.socketCount(userId)) > 0;
  }

  /** True when one of the user's sockets has the conversation open. */
  async isViewingConversation(
    userId: string,
    conversationId: string,
  ): Promise<boolean> {
    if (!this.server) return false;
    const sockets = await this.server
      .in(this.conversationRoom(conversationId))
      .fetchSockets();
    return sockets.some(
      (socket) => (socket.data as RealtimeSocketData).userId === userId,
    );
  }

  onPresenceChange(listener: PresenceListener) {
    this.presenceListeners.push(listener);
  }

  conversationRoom(conversationId: string) {
    return `conversation:${conversationId}`;
  }

  private async socketCount(userId: string) {
    if (!this.server) return 0;
    return (await this.server.in(this.userRoom(userId)).fetchSockets()).length;
  }

  private notifyPresence(userId: string, online: boolean) {
    const now = new Date();
    for (const listener of this.presenceListeners) {
      Promise.resolve(listener(userId, online, now)).catch((error: unknown) =>
        this.logger.warn(
          `Presence listener failed: ${(error as Error).message}`,
        ),
      );
    }
  }

  private extractToken(client: Socket) {
    const authToken: unknown = client.handshake.auth?.token;
    if (typeof authToken === 'string' && authToken.trim()) {
      return authToken.trim().replace(/^Bearer\s+/i, '');
    }
    const authorization = client.handshake.headers.authorization;
    if (authorization?.startsWith('Bearer ')) {
      return authorization.slice(7).trim();
    }
    throw new Error('No token provided');
  }

  private userRoom(userId: string) {
    return `user:${userId}`;
  }
}
