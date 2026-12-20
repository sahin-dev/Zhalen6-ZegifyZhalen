import {
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { FirebaseMessagingProvider } from '../../common/providers/firebase-messaging.provider';
import { SmtpProvider } from '../../common/providers/smtp.provider';
import { PrismaService } from '../../prisma/prisma.service';
import {
  CreateSupportTicketDto,
  UpdateSupportTicketDto,
} from './dto/support.dto';

@Injectable()
export class SupportService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional()
    private readonly firebaseMessaging?: FirebaseMessagingProvider,
    private readonly smtpProvider?: SmtpProvider,
  ) {}

  create(userId: string, dto: CreateSupportTicketDto) {
    return this.prisma.supportTicket.create({
      data: { user_id: userId, ...dto },
    });
  }

  createPublic(dto: { email: string; subject: string; message: string }) {
    return this.prisma.supportTicket.create({ data: dto });
  }

  listMine(userId: string) {
    return this.prisma.supportTicket.findMany({
      where: { user_id: userId },
      orderBy: { createdAt: 'desc' },
    });
  }

  listAll() {
    return this.prisma.supportTicket.findMany({
      include: {
        user: {
          select: {
            id: true,
            full_name: true,
            email: true,
            avatar_url: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async update(id: string, dto: UpdateSupportTicketDto) {
    const ticket = await this.prisma.supportTicket.findUnique({
      where: { id },
    });
    if (!ticket) throw new NotFoundException('Support ticket not found');
    const result = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.supportTicket.update({
        where: { id },
        data: dto,
      });
      const notification = ticket.user_id
        ? await tx.notification.create({
            data: {
              user_id: ticket.user_id,
              title: 'Support request updated',
              text:
                dto.admin_response ??
                `Your request is now ${dto.status.toLowerCase()}`,
              channels: ['Firebase'],
              level: 'Critical',
              type: 'support_updated',
              reference_id: id,
            },
          })
        : null;
      return { updated, notification };
    });
    if (ticket.user_id && result.notification) {
      await this.firebaseMessaging?.sendToUser(
        ticket.user_id,
        {
          title: result.notification.title,
          body: result.notification.text,
        },
        {
          notification_id: result.notification.id,
          type: result.notification.type,
          support_ticket_id: id,
        },
      );
    }
    if (dto.admin_response?.trim()) {
      const recipient =
        ticket.email ??
        (ticket.user_id
          ? (
              await this.prisma.user.findUnique({
                where: { id: ticket.user_id },
                select: { email: true },
              })
            )?.email
          : undefined);
      if (recipient) {
        const delivered = await this.smtpProvider?.sendMail({
          to: recipient,
          subject: `Update on your support request: ${ticket.subject}`,
          html: `<p>Our support team replied to your request <strong>${this.escapeHtml(ticket.subject)}</strong>.</p><p>${this.escapeHtml(dto.admin_response).replace(/\n/g, '<br>')}</p><p>Reference: ${this.escapeHtml(id)}</p>`,
        });
        if (delivered === false) {
          throw new ServiceUnavailableException(
            'Reply was saved, but email delivery failed',
          );
        }
      }
    }
    return result.updated;
  }

  private escapeHtml(value: string) {
    return value.replace(/[&<>"']/g, (char) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    })[char]!);
  }
}
