import { Injectable } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../../prisma/prisma.service';
import { UserService } from '../user/user.service';

@Injectable()
export class ComplianceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UserService,
  ) {}

  async requestDeletion(email: string, password: string) {
    const normalizedEmail = email.trim().toLowerCase();
    const user = await this.prisma.user.findFirst({
      where: { email: normalizedEmail, deletedAt: null },
      select: { hashed_password: true },
    });
    const verified = user && (await bcrypt.compare(password, user.hashed_password));
    if (!verified) return { message: 'If the credentials match an account, the request has been recorded.' };
    const existing = await this.prisma.accountDeletionRequest.findFirst({
      where: { email: normalizedEmail, status: 'PENDING' },
      select: { id: true },
    });
    if (!existing) {
      await this.prisma.accountDeletionRequest.create({
        data: { email: normalizedEmail, verifiedAt: new Date() },
      });
    } else {
      await this.prisma.accountDeletionRequest.update({
        where: { id: existing.id }, data: { verifiedAt: new Date() },
      });
    }
    // Deliberately avoid confirming whether an account exists.
    return {
      message:
        'If an account matches this email, the deletion request has been recorded.',
    };
  }

  deletionRequests() {
    return this.prisma.accountDeletionRequest.findMany({
      where: { status: 'PENDING' },
      orderBy: { requestedAt: 'asc' },
      take: 100,
    });
  }

  async completeDeletionRequest(id: string) {
    const request = await this.prisma.accountDeletionRequest.findUnique({
      where: { id },
    });
    if (!request?.verifiedAt || request.status !== 'PENDING') return { completed: false };
    const user = await this.prisma.user.findFirst({
      where: { email: request.email, deletedAt: null },
      select: { id: true },
    });
    if (user) await this.users.deleteAccount(user.id);
    await this.prisma.accountDeletionRequest.update({
      where: { id },
      data: { status: 'COMPLETED', completedAt: new Date(), email: `deleted-${id}@invalid.local` },
    });
    return { completed: true };
  }
}
