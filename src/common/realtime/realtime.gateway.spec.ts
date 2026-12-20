jest.mock('../../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

import { RealtimeGateway } from './realtime.gateway';

describe('RealtimeGateway', () => {
  it('authenticates an active user and joins the private user room', async () => {
    const jwt = { verify: jest.fn().mockReturnValue({ sub: 'user-1' }) };
    const config = { get: jest.fn().mockReturnValue('jwt-secret') };
    const prisma = {
      user: { findFirst: jest.fn().mockResolvedValue({ id: 'user-1' }) },
    };
    const client = {
      id: 'socket-1',
      data: {},
      handshake: { auth: { token: 'valid-token' }, headers: {} },
      join: jest.fn().mockResolvedValue(undefined),
      emit: jest.fn(),
      disconnect: jest.fn(),
    };
    const gateway = new RealtimeGateway(
      jwt as never,
      config as never,
      prisma as never,
    );

    await gateway.handleConnection(client as never);

    expect(jwt.verify).toHaveBeenCalledWith('valid-token', {
      secret: 'jwt-secret',
    });
    expect(client.join).toHaveBeenCalledWith('user:user-1');
    expect(client.emit).toHaveBeenCalledWith('realtime:ready', {
      connected: true,
      user_id: 'user-1',
    });
    expect(client.disconnect).not.toHaveBeenCalled();
  });

  it('disconnects an unauthenticated client', async () => {
    const client = {
      id: 'socket-2',
      data: {},
      handshake: { auth: {}, headers: {} },
      join: jest.fn(),
      emit: jest.fn(),
      disconnect: jest.fn(),
    };
    const gateway = new RealtimeGateway(
      { verify: jest.fn() } as never,
      { get: jest.fn() } as never,
      { user: { findFirst: jest.fn() } } as never,
    );

    await gateway.handleConnection(client as never);

    expect(client.emit).toHaveBeenCalledWith('auth:error', {
      message: 'Invalid or expired session',
    });
    expect(client.disconnect).toHaveBeenCalledWith(true);
  });

  it('emits one event to each unique user room', () => {
    const emit = jest.fn();
    const to = jest.fn().mockReturnValue({ emit });
    const gateway = new RealtimeGateway({} as never, {} as never, {} as never);
    (gateway as unknown as { server: { to: typeof to } }).server = { to };

    gateway.emitToUsers(['user-1', 'user-1', 'user-2'], 'message:new', {
      id: 'message-1',
    });

    expect(to).toHaveBeenCalledWith(['user:user-1', 'user:user-2']);
    expect(emit).toHaveBeenCalledWith('message:new', { id: 'message-1' });
  });

  it('reports presence when the first socket connects and the last leaves', async () => {
    const sockets: unknown[] = [];
    const server = {
      in: jest.fn().mockReturnValue({
        fetchSockets: jest.fn(() => Promise.resolve([...sockets])),
      }),
    };
    const gateway = new RealtimeGateway(
      { verify: jest.fn().mockReturnValue({ sub: 'user-1' }) } as never,
      { get: jest.fn() } as never,
      {
        user: {
          findFirst: jest
            .fn()
            .mockResolvedValue({ id: 'user-1', role: 'BUYER' }),
        },
      } as never,
    );
    (gateway as unknown as { server: typeof server }).server = server;
    const listener = jest.fn();
    gateway.onPresenceChange(listener);
    const client = {
      id: 'socket-1',
      data: {} as { userId?: string },
      handshake: { auth: { token: 'token' }, headers: {} },
      join: jest.fn(() => {
        sockets.push({ data: { userId: 'user-1' } });
        return Promise.resolve();
      }),
      emit: jest.fn(),
      disconnect: jest.fn(),
    };

    await gateway.handleConnection(client as never);
    expect(listener).toHaveBeenLastCalledWith('user-1', true, expect.any(Date));
    await expect(gateway.isOnline('user-1')).resolves.toBe(true);

    sockets.length = 0;
    await gateway.handleDisconnect(client as never);
    expect(listener).toHaveBeenLastCalledWith(
      'user-1',
      false,
      expect.any(Date),
    );
  });

  it('detects whether a user has a conversation open', async () => {
    const server = {
      in: jest.fn().mockReturnValue({
        fetchSockets: jest
          .fn()
          .mockResolvedValue([{ data: { userId: 'user-2' } }]),
      }),
    };
    const gateway = new RealtimeGateway({} as never, {} as never, {} as never);
    (gateway as unknown as { server: typeof server }).server = server;

    await expect(
      gateway.isViewingConversation('user-2', 'conv-1'),
    ).resolves.toBe(true);
    await expect(
      gateway.isViewingConversation('user-3', 'conv-1'),
    ).resolves.toBe(false);
    expect(server.in).toHaveBeenCalledWith('conversation:conv-1');
  });
});
