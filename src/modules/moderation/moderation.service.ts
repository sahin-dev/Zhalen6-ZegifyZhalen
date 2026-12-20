import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import {
  CreateReportDto,
  ReportStatus,
  ReportTargetType,
} from './dto/moderation.dto';

@Injectable()
export class ModerationService {
  constructor(private readonly prisma: PrismaService) {}

  async block(blockerId: string, blockedId: string) {
    if (blockerId === blockedId) {
      throw new BadRequestException('You cannot block yourself');
    }
    const user = await this.prisma.user.findFirst({
      where: { id: blockedId, deletedAt: null },
      select: { id: true },
    });
    if (!user) throw new NotFoundException('User not found');
    await this.prisma.userBlock.upsert({
      where: {
        blocker_id_blocked_id: {
          blocker_id: blockerId,
          blocked_id: blockedId,
        },
      },
      create: { blocker_id: blockerId, blocked_id: blockedId },
      update: {},
    });
    return { blocked: true, user_id: blockedId };
  }

  async unblock(blockerId: string, blockedId: string) {
    await this.prisma.userBlock.deleteMany({
      where: { blocker_id: blockerId, blocked_id: blockedId },
    });
    return { blocked: false, user_id: blockedId };
  }

  blockedUsers(blockerId: string) {
    return this.prisma.userBlock.findMany({
      where: { blocker_id: blockerId },
      select: {
        createdAt: true,
        blocked: {
          select: { id: true, full_name: true, avatar_url: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async report(reporterId: string, dto: CreateReportDto) {
    const reportedUserId = await this.resolveTarget(reporterId, dto);
    if (reportedUserId === reporterId) {
      throw new BadRequestException('You cannot report your own content');
    }
    return this.prisma.moderationReport.create({
      data: {
        reporter_id: reporterId,
        target_type: dto.target_type,
        target_id: dto.target_id,
        reported_user_id: reportedUserId,
        reason: dto.reason.trim(),
        details: dto.details?.trim(),
      },
      select: { id: true, status: true, createdAt: true },
    });
  }

  listReports(status?: ReportStatus) {
    return this.prisma.moderationReport.findMany({
      where: status ? { status } : undefined,
      orderBy: { createdAt: 'asc' },
      take: 100,
    });
  }

  async reportDetails(id: string) {
    const report = await this.prisma.moderationReport.findUnique({ where: { id } });
    if (!report) throw new NotFoundException('Report not found');
    const message = report.target_type === 'MESSAGE'
      ? await this.prisma.message.findUnique({
          where: { id: report.target_id },
          include: { conversation: { include: { messages: { orderBy: { createdAt: 'asc' }, take: 100 } } } },
        })
      : null;
    return { ...report, message };
  }

  async actionReport(id: string, actorId: string, action: 'SUSPEND' | 'BAN' | 'DISMISS', days?: number) {
    const report = await this.prisma.moderationReport.findUnique({ where: { id } });
    if (!report) throw new NotFoundException('Report not found');
    if (action !== 'DISMISS') {
      if (!report.reported_user_id) throw new BadRequestException('No reported user');
      const target = await this.prisma.user.findUnique({ where: { id: report.reported_user_id } });
      if (!target || ['ADMIN', 'SUPER_ADMIN'].includes(target.role) || target.id === actorId) {
        throw new ForbiddenException('This user cannot be moderated here');
      }
      if (action === 'SUSPEND' && (!Number.isInteger(days) || !days || days < 1 || days > 365)) {
        throw new BadRequestException('Suspension days must be between 1 and 365');
      }
    }
    return this.prisma.$transaction(async (tx) => {
      if (report.reported_user_id && action !== 'DISMISS') {
        await tx.user.update({ where: { id: report.reported_user_id },
          data: action === 'BAN' ? { is_blocked: true, suspended_until: null }
            : { suspended_until: new Date(Date.now() + days! * 86400000) } });
      }
      return tx.moderationReport.update({ where: { id }, data: { status: action === 'DISMISS' ? 'DISMISSED' : 'ACTIONED' } });
    });
  }

  updateReportStatus(id: string, status: ReportStatus) {
    return this.prisma.moderationReport.update({
      where: { id },
      data: { status },
    });
  }

  private async resolveTarget(reporterId: string, dto: CreateReportDto) {
    if (dto.target_type === ReportTargetType.USER) {
      const user = await this.prisma.user.findFirst({
        where: { id: dto.target_id, deletedAt: null },
        select: { id: true },
      });
      if (!user) throw new NotFoundException('Reported user not found');
      return user.id;
    }

    if (dto.target_type === ReportTargetType.REVIEW) {
      const review = await this.prisma.productReview.findUnique({
        where: { id: dto.target_id },
        select: { user_id: true },
      });
      if (!review) throw new NotFoundException('Reported review not found');
      return review.user_id;
    }

    if (dto.target_type === ReportTargetType.PRODUCT) {
      const product = await this.prisma.product.findUnique({
        where: { id: dto.target_id },
        select: { seller_id: true },
      });
      if (!product) throw new NotFoundException('Reported product not found');
      return product.seller_id;
    }

    const message = await this.prisma.message.findUnique({
      where: { id: dto.target_id },
      select: {
        sender_id: true,
        conversation: { select: { buyer_id: true, seller_id: true } },
      },
    });
    if (!message) throw new NotFoundException('Reported message not found');
    if (
      message.conversation.buyer_id !== reporterId &&
      message.conversation.seller_id !== reporterId
    ) {
      throw new ForbiddenException('You cannot report this message');
    }
    return message.sender_id;
  }
}
