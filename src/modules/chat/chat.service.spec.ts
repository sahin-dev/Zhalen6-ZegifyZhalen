jest.mock('../../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

import { PaginationService } from '../../common/services/pagination.service';
import { ChatService } from './chat.service';

describe('ChatService', () => {
  it('selects only safe participant fields when creating a conversation', async () => {
    const prisma = {
      user: {
        findFirst: jest.fn().mockResolvedValue({ id: 'seller-id' }),
        findUnique: jest.fn().mockResolvedValue({
          terms_accepted_at: new Date('2026-10-03T00:00:00Z'),
        }),
      },
      userBlock: { findFirst: jest.fn().mockResolvedValue(null) },
      conversation: {
        upsert: jest.fn().mockResolvedValue({
          id: 'conversation-id',
          buyer: { id: 'buyer-id', full_name: 'Buyer' },
          seller: { id: 'seller-id', full_name: 'Seller' },
        }),
      },
    };
    const service = new ChatService(prisma as never, new PaginationService(), {
      emitToUsers: jest.fn(),
    } as never);

    await service.createConversation('buyer-id', 'seller-id');

    const call = prisma.conversation.upsert.mock.calls[0][0];
    expect(call.include.buyer.select).toEqual({
      id: true,
      full_name: true,
      avatar_url: true,
      address: true,
    });
    expect(call.include.seller.select).toEqual(call.include.buyer.select);
    expect(call.include.buyer.select.hashed_password).toBeUndefined();
    expect(call.include.seller.select.hashed_password).toBeUndefined();
  });

  describe('send', () => {
    const conversation = {
      id: 'conv-1',
      buyer_id: 'buyer-id',
      seller_id: 'seller-id',
    };
    const message = {
      id: 'msg-1',
      conversation_id: 'conv-1',
      sender_id: 'buyer-id',
      text: 'Hello',
      createdAt: new Date('2026-10-11T00:00:00Z'),
    };

    function setup(viewing: boolean) {
      const tx = {
        message: { create: jest.fn().mockResolvedValue(message) },
        conversation: { update: jest.fn() },
        notification: {
          create: jest
            .fn<Promise<unknown>, [{ data: unknown }]>()
            .mockResolvedValue({
              id: 'notif-1',
              title: 'New message from Buyer',
              text: 'Hello',
              type: 'message_received',
            }),
        },
      };
      const prisma = {
        user: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'buyer-id',
            full_name: 'Buyer',
            terms_accepted_at: new Date(),
          }),
        },
        conversation: { findUnique: jest.fn().mockResolvedValue(conversation) },
        userBlock: { findFirst: jest.fn().mockResolvedValue(null) },
        $transaction: jest.fn((fn: (client: typeof tx) => unknown) => fn(tx)),
      };
      const realtime = {
        emitToUsers: jest.fn(),
        isViewingConversation: jest.fn().mockResolvedValue(viewing),
      };
      const firebase = {
        sendToUser: jest.fn<
          Promise<void>,
          [string, unknown, unknown, unknown]
        >(),
      };
      const service = new ChatService(
        prisma as never,
        new PaginationService(),
        realtime as never,
        firebase as never,
      );
      return { service, tx, realtime, firebase };
    }

    it('fans out over sockets, echoes client_id and pushes to an absent recipient', async () => {
      const { service, tx, realtime, firebase } = setup(false);

      const result = await service.send(
        'buyer-id',
        'conv-1',
        '  Hello  ',
        'tmp-1',
      );

      expect(tx.message.create).toHaveBeenCalledWith({
        data: {
          conversation_id: 'conv-1',
          sender_id: 'buyer-id',
          text: 'Hello',
        },
      });
      expect(tx.notification.create.mock.calls[0][0].data).toMatchObject({
        user_id: 'seller-id',
        reference_id: 'conv-1',
        type: 'message_received',
      });
      expect(realtime.emitToUsers).toHaveBeenCalledWith(
        ['buyer-id', 'seller-id'],
        'message:new',
        expect.objectContaining({ client_id: 'tmp-1', message }),
      );
      expect(firebase.sendToUser.mock.calls[0][3]).toEqual({
        threadId: 'conversation:conv-1',
        skipPush: false,
      });
      expect(result).toMatchObject({ id: 'msg-1', client_id: 'tmp-1' });
    });

    it('skips the device push while the recipient has the chat open', async () => {
      const { service, firebase } = setup(true);
      await service.send('buyer-id', 'conv-1', 'Hello');
      expect(firebase.sendToUser.mock.calls[0][3]).toMatchObject({
        skipPush: true,
      });
    });

    it('rejects blank messages', async () => {
      const { service } = setup(false);
      await expect(service.send('buyer-id', 'conv-1', '   ')).rejects.toThrow(
        'Message text is required',
      );
    });
  });
});
