jest.mock('../../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

import { ForbiddenException } from '@nestjs/common';
import { ChatGateway } from './chat.gateway';

function socket(userId?: string, rooms: string[] = []) {
  return {
    id: 'socket-1',
    data: { userId },
    rooms: new Set(rooms),
    join: jest.fn(),
    leave: jest.fn(),
  };
}

describe('ChatGateway', () => {
  const chat = {
    send: jest.fn(),
    markRead: jest.fn(),
    getParticipantConversation: jest.fn(),
    partnerIds: jest.fn(),
  };
  const realtime = {
    conversationRoom: (id: string) => `conversation:${id}`,
    emitToConversation: jest.fn(),
    emitToUsers: jest.fn(),
    isOnline: jest.fn(),
    onPresenceChange: jest.fn(),
  };
  const gateway = new ChatGateway(chat as never, realtime as never);

  afterEach(() => jest.clearAllMocks());

  it('rejects events from unauthenticated sockets', async () => {
    await expect(
      gateway.send(socket() as never, { conversation_id: 'c', text: 'hi' }),
    ).resolves.toEqual({ ok: false, error: 'Not authenticated', status: 401 });
    expect(chat.send).not.toHaveBeenCalled();
  });

  it('sends a message and acknowledges with the stored message', async () => {
    chat.send.mockResolvedValue({ id: 'msg-1', client_id: 'tmp-1' });

    await expect(
      gateway.send(socket('user-1') as never, {
        conversation_id: 'conv-1',
        text: ' hi ',
        client_id: 'tmp-1',
      }),
    ).resolves.toEqual({ ok: true, data: { id: 'msg-1', client_id: 'tmp-1' } });
    expect(chat.send).toHaveBeenCalledWith('user-1', 'conv-1', 'hi', 'tmp-1');
  });

  it('validates the payload before touching the service', async () => {
    await expect(
      gateway.send(socket('user-1') as never, { conversation_id: 'conv-1' }),
    ).resolves.toMatchObject({ ok: false, status: 400 });
    expect(chat.send).not.toHaveBeenCalled();
  });

  it('maps HTTP exceptions to failed acknowledgements', async () => {
    chat.getParticipantConversation.mockRejectedValue(
      new ForbiddenException('Conversation access denied'),
    );
    await expect(
      gateway.join(socket('user-1') as never, { conversation_id: 'conv-9' }),
    ).resolves.toEqual({
      ok: false,
      error: 'Conversation access denied',
      status: 403,
    });
  });

  it('joins the conversation room for participants', async () => {
    chat.getParticipantConversation.mockResolvedValue({ id: 'conv-1' });
    const client = socket('user-1');
    await expect(
      gateway.join(client as never, { conversation_id: 'conv-1' }),
    ).resolves.toEqual({ ok: true });
    expect(client.join).toHaveBeenCalledWith('conversation:conv-1');
  });

  it('relays typing only from sockets that joined the conversation', async () => {
    await expect(
      gateway.typing(socket('user-1') as never, { conversation_id: 'conv-1' }),
    ).resolves.toMatchObject({ ok: false, status: 403 });

    await gateway.typing(socket('user-1', ['conversation:conv-1']) as never, {
      conversation_id: 'conv-1',
      is_typing: false,
    });
    expect(realtime.emitToConversation).toHaveBeenCalledWith(
      'conv-1',
      'typing',
      { conversation_id: 'conv-1', user_id: 'user-1', is_typing: false },
      'socket-1',
    );
  });

  it('answers presence only for conversation partners', async () => {
    chat.partnerIds.mockResolvedValue(['user-2']);
    realtime.isOnline.mockResolvedValue(true);
    await expect(
      gateway.presence(socket('user-1') as never, {
        user_ids: ['user-2', 'stranger'],
      }),
    ).resolves.toEqual({ ok: true, data: { 'user-2': true } });
  });

  it('rate limits a flooding socket', async () => {
    chat.markRead.mockResolvedValue({ count: 0 });
    const client = socket('user-1');
    const results: unknown[] = [];
    for (let i = 0; i < 45; i++) {
      results.push(
        await gateway.read(client as never, { conversation_id: 'conv-1' }),
      );
    }
    expect(results.at(-1)).toEqual({
      ok: false,
      error: 'Too many requests',
      status: 429,
    });
  });
});
