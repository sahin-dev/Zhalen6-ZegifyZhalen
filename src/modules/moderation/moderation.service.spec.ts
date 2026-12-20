jest.mock('../../prisma/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { ReportTargetType } from './dto/moderation.dto';
import { ModerationService } from './moderation.service';

describe('ModerationService', () => {
  it('does not allow a user to block themselves', async () => {
    const service = new ModerationService({} as never);
    await expect(service.block('user-id', 'user-id')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('lists only users blocked by the signed-in user', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const service = new ModerationService({
      userBlock: { findMany },
    } as never);

    await expect(service.blockedUsers('buyer-id')).resolves.toEqual([]);
    expect(findMany).toHaveBeenCalledWith({
      where: { blocker_id: 'buyer-id' },
      select: {
        createdAt: true,
        blocked: {
          select: { id: true, full_name: true, avatar_url: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  });

  it('unblocks only the requested relationship owned by the user', async () => {
    const deleteMany = jest.fn().mockResolvedValue({ count: 1 });
    const service = new ModerationService({
      userBlock: { deleteMany },
    } as never);

    await expect(service.unblock('buyer-id', 'seller-id')).resolves.toEqual({
      blocked: false,
      user_id: 'seller-id',
    });
    expect(deleteMany).toHaveBeenCalledWith({
      where: { blocker_id: 'buyer-id', blocked_id: 'seller-id' },
    });
  });

  it('does not allow outsiders to report a private message', async () => {
    const prisma = {
      message: {
        findUnique: jest.fn().mockResolvedValue({
          sender_id: 'sender-id',
          conversation: { buyer_id: 'buyer-id', seller_id: 'seller-id' },
        }),
      },
    };
    const service = new ModerationService(prisma as never);
    await expect(
      service.report('outsider-id', {
        target_type: ReportTargetType.MESSAGE,
        target_id: '9f472790-5e13-4f32-b23f-fbdf12017580',
        reason: 'Abusive content',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('records a product report against the seller', async () => {
    const prisma = {
      product: {
        findUnique: jest.fn().mockResolvedValue({ seller_id: 'seller-id' }),
      },
      moderationReport: {
        create: jest.fn().mockResolvedValue({
          id: 'report-id',
          status: 'OPEN',
          createdAt: new Date('2026-10-03T00:00:00Z'),
        }),
      },
    };
    const service = new ModerationService(prisma as never);
    await service.report('buyer-id', {
      target_type: ReportTargetType.PRODUCT,
      target_id: '9f472790-5e13-4f32-b23f-fbdf12017580',
      reason: 'Prohibited product',
    });
    expect(prisma.moderationReport.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        reporter_id: 'buyer-id',
        reported_user_id: 'seller-id',
        target_type: 'PRODUCT',
      }),
      select: { id: true, status: true, createdAt: true },
    });
  });
});
