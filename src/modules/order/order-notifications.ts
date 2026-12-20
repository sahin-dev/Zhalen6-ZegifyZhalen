import { Prisma } from '../../../generated/prisma/client';
import { FirebaseMessagingProvider } from '../../common/providers/firebase-messaging.provider';

/** Creates in-app order notifications for each distinct recipient. */
export async function notifyOrderUpdate(
  tx: Prisma.TransactionClient,
  userIds: Array<string | null | undefined>,
  title: string,
  text: string,
  firebaseMessaging?: FirebaseMessagingProvider,
  orderId?: string,
) {
  const recipients = [...new Set(userIds.filter((id): id is string => !!id))];
  if (!recipients.length) return;
  await tx.notification.createMany({
    data: recipients.map((user_id) => ({
      user_id,
      title,
      text,
      channels: ['Firebase'],
      level: 'Critical',
      type: 'order_updated',
      reference_id: orderId ?? null,
    })),
  });
  await firebaseMessaging?.sendToUsers(
    recipients,
    { title, body: text },
    { type: 'order_updated', order_id: orderId },
    orderId ? { threadId: `order:${orderId}` } : {},
  );
}

export function shortOrderId(orderId: string) {
  return orderId.slice(0, 8).toUpperCase();
}
