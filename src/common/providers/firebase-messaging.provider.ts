import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import {
  applicationDefault,
  cert,
  getApps,
  initializeApp,
  type App,
} from 'firebase-admin/app';
import {
  getMessaging,
  type Messaging,
  type MulticastMessage,
} from 'firebase-admin/messaging';
import firebaseConfig from '../../config/firebase.config';
import { PrismaService } from '../../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';

type PushData = Record<string, string | number | boolean | null | undefined>;

export interface PushOptions {
  /**
   * Groups related pushes: Android replaces the previous notification with
   * the same tag and iOS threads them (e.g. one thread per conversation).
   */
  threadId?: string;
  /** Deliver over the socket only (e.g. the user is viewing the chat). */
  skipPush?: boolean;
}

/** Android channel the Flutter app creates at startup. */
export const ANDROID_CHANNEL_ID = 'zegify_default';

@Injectable()
export class FirebaseMessagingProvider implements OnModuleInit {
  private readonly logger = new Logger(FirebaseMessagingProvider.name);
  private messaging?: Messaging;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(firebaseConfig.KEY)
    private readonly config: ConfigType<typeof firebaseConfig>,
    private readonly realtime: RealtimeGateway,
  ) {}

  onModuleInit() {
    this.initialize();
  }

  get isEnabled() {
    return Boolean(this.messaging);
  }

  async sendToUser(
    userId: string,
    notification: { title: string; body: string },
    data: PushData = {},
    options: PushOptions = {},
  ) {
    await this.sendToUsers([userId], notification, data, options);
  }

  /**
   * Emits `notification:new` to connected sockets and sends an FCM push to
   * every registered device. Never throws: delivery is best effort.
   */
  async sendToUsers(
    userIds: string[],
    notification: { title: string; body: string },
    data: PushData = {},
    options: PushOptions = {},
  ) {
    try {
      const messaging = this.messaging;
      const recipients = [...new Set(userIds.filter(Boolean))];
      if (!recipients.length) return;

      const payload = this.stringifyData(data);
      this.realtime.emitToUsers(recipients, 'notification:new', {
        id: payload.notification_id,
        title: notification.title,
        text: notification.body,
        created_at: new Date().toISOString(),
        ...payload,
      });
      if (!messaging || options.skipPush) return;

      const tokens = await this.prisma.userFcmToken.findMany({
        where: { user_id: { in: recipients } },
        select: { token: true },
      });
      if (!tokens.length) return;

      const uniqueTokens = [...new Set(tokens.map((item) => item.token))];
      // A badge only makes sense for a single recipient.
      const badge =
        recipients.length === 1
          ? await this.prisma.notification.count({
              where: { user_id: recipients[0], readAt: null },
            })
          : undefined;
      const response = await messaging.sendEachForMulticast(
        this.buildMessage(uniqueTokens, notification, payload, options, badge),
      );

      const invalidTokens = response.responses
        .map((result, index) =>
          result.success || !this.isInvalidTokenError(result.error?.code)
            ? null
            : uniqueTokens[index],
        )
        .filter((token): token is string => Boolean(token));

      if (invalidTokens.length) {
        await this.prisma.userFcmToken.deleteMany({
          where: { token: { in: invalidTokens } },
        });
      }

      if (response.failureCount) {
        this.logger.warn(
          `FCM sent with ${response.successCount} success(es) and ${response.failureCount} failure(s)`,
        );
      }
    } catch (error) {
      this.logger.warn(`FCM send failed: ${(error as Error).message}`);
    }
  }

  private buildMessage(
    tokens: string[],
    notification: { title: string; body: string },
    data: Record<string, string>,
    options: PushOptions,
    badge?: number,
  ): MulticastMessage {
    return {
      tokens,
      notification,
      // `click_action` lets older Flutter plugins route taps to the app.
      data: { ...data, click_action: 'FLUTTER_NOTIFICATION_CLICK' },
      android: {
        priority: 'high',
        ...(options.threadId ? { collapseKey: options.threadId } : {}),
        notification: {
          channelId: ANDROID_CHANNEL_ID,
          sound: 'default',
          ...(options.threadId ? { tag: options.threadId } : {}),
        },
      },
      apns: {
        headers: { 'apns-priority': '10', 'apns-push-type': 'alert' },
        payload: {
          aps: {
            sound: 'default',
            ...(badge !== undefined ? { badge } : {}),
            ...(options.threadId ? { threadId: options.threadId } : {}),
          },
        },
      },
    };
  }

  private initialize() {
    if (this.messaging) return;

    const credential = this.getCredential();
    if (!credential) {
      this.logger.warn('Firebase credentials are not configured');
      return;
    }

    const app: App = getApps().length
      ? getApps()[0]
      : initializeApp({ credential });
    this.messaging = getMessaging(app);
    this.logger.log('Firebase messaging initialized');
  }

  private getCredential() {
    if (this.config.serviceAccountJson) {
      return cert(JSON.parse(this.config.serviceAccountJson));
    }

    if (
      this.config.projectId &&
      this.config.clientEmail &&
      this.config.privateKey
    ) {
      return cert({
        projectId: this.config.projectId,
        clientEmail: this.config.clientEmail,
        privateKey: this.config.privateKey,
      });
    }

    if (this.config.useApplicationDefault) {
      return applicationDefault();
    }

    return null;
  }

  private stringifyData(data: PushData) {
    return Object.fromEntries(
      Object.entries(data)
        .filter(([, value]) => value !== undefined && value !== null)
        .map(([key, value]) => [key, String(value)]),
    );
  }

  private isInvalidTokenError(code?: string) {
    return (
      code === 'messaging/invalid-registration-token' ||
      code === 'messaging/registration-token-not-registered'
    );
  }
}
