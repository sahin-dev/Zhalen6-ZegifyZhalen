import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { unlink } from 'fs/promises';
import { basename, dirname, resolve } from 'path';
import { MetaResponseDto } from '../../common/dtos/meta.dto';
import { UserRole } from '../../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { PaginatedResponseDto, PaginationQueryDto } from '../../common/dtos';
import { ChangePasswordDto, UpdateProfileDto } from './dto/update-profile.dto';

@Injectable()
export class UserService {
  constructor(private readonly prisma: PrismaService) {}

  async listForAdmin(
    query: PaginationQueryDto & { role?: string; search?: string },
  ) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 10;
    const where = {
      deletedAt: null,
      ...(query.role ? { role: query.role as UserRole } : {}),
      ...(query.search
        ? {
            OR: [
              { full_name: { contains: query.search, mode: 'insensitive' as const } },
              { email: { contains: query.search, mode: 'insensitive' as const } },
              { phone: { contains: query.search, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    };
    const [users, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        select: {
          id: true,
          full_name: true,
          email: true,
          phone: true,
          role: true,
          is_blocked: true,
          suspended_until: true,
          email_verified: true,
          avatar_url: true,
          createdAt: true,
          business_profile: {
            select: { business_name: true, status: true },
          },
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.user.count({ where }),
    ]);
    return new PaginatedResponseDto(
      users,
      new MetaResponseDto(total, page, limit),
    );
  }

  async setBlockedStatus(userId: string, isBlocked: boolean, actorId: string) {
    const target = await this.prisma.user.findFirst({
      where: { id: userId, deletedAt: null },
      select: { id: true, role: true },
    });
    if (!target) throw new NotFoundException('User not found');
    if (userId === actorId) {
      throw new ConflictException('You cannot block your own account');
    }
    if (target.role === 'ADMIN' || target.role === 'SUPER_ADMIN') {
      throw new ConflictException('Administrator accounts cannot be blocked here');
    }
    return this.prisma.user.update({
      where: { id: userId },
      data: { is_blocked: isBlocked },
      select: {
        id: true,
        is_blocked: true,
        role: true,
      },
    });
  }

  async clearSuspension(userId: string, actorId: string) {
    const target = await this.prisma.user.findFirst({
      where: { id: userId, deletedAt: null }, select: { role: true },
    });
    if (!target) throw new NotFoundException('User not found');
    if (userId === actorId || ['ADMIN', 'SUPER_ADMIN'].includes(target.role)) {
      throw new ConflictException('This account cannot be changed here');
    }
    return this.prisma.user.update({ where: { id: userId },
      data: { suspended_until: null }, select: { id: true, suspended_until: true } });
  }

  async getProfile(userId: string) {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, deletedAt: null },
      include: { business_profile: true, seller_documents: true },
    });
    if (!user) throw new NotFoundException('User not found');
    return this.sanitize(user);
  }

  async updateProfile(userId: string, dto: UpdateProfileDto) {
    if (dto.email || dto.phone) {
      const duplicate = await this.prisma.user.findFirst({
        where: {
          id: { not: userId },
          OR: [
            ...(dto.email ? [{ email: dto.email }] : []),
            ...(dto.phone ? [{ phone: dto.phone }] : []),
          ],
        },
      });
      if (duplicate)
        throw new ConflictException('Email or phone is already in use');
    }

    const user = await this.prisma.user.update({
      where: { id: userId },
      data: dto,
    });
    return this.sanitize(user);
  }

  async changePassword(userId: string, dto: ChangePasswordDto) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (
      !user ||
      !(await bcrypt.compare(dto.current_password, user.hashed_password))
    ) {
      throw new UnauthorizedException('Current password is incorrect');
    }
    await this.prisma.user.update({
      where: { id: userId },
      data: { hashed_password: await bcrypt.hash(dto.new_password, 12) },
    });
    return { message: 'Password changed successfully' };
  }

  async deleteAccount(
    userId: string,
    options: { password?: string; requirePassword?: boolean } = {},
  ) {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, deletedAt: null },
    });
    if (!user) throw new NotFoundException('User not found');
    if (options.requirePassword) {
      if (
        !options.password ||
        !(await bcrypt.compare(options.password, user.hashed_password))
      ) {
        throw new UnauthorizedException('Password is incorrect');
      }
    }

    const suffix = `${Date.now()}-${userId}`;
    const deletedAt = new Date();
    const anonymizedPassword = await bcrypt.hash(
      `${suffix}-${Math.random()}`,
      12,
    );
    const ownedContent = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        avatar_url: true,
        seller_documents: { select: { file_url: true } },
        product_reviews: { select: { image_urls: true } },
        products: {
          select: { image_urls: true, verification_document_url: true },
        },
      },
    });
    const localUploadUrls = [
      ownedContent?.avatar_url,
      ...(ownedContent?.seller_documents.map((item) => item.file_url) ?? []),
      ...(ownedContent?.product_reviews.flatMap((item) => item.image_urls) ??
        []),
      ...(ownedContent?.products.flatMap((item) => [
        ...item.image_urls,
        item.verification_document_url,
      ]) ?? []),
    ].filter((url): url is string => Boolean(url));

    await this.prisma.$transaction(async (tx) => {
      const reviewedProducts = await tx.productReview.findMany({
        where: { user_id: userId },
        select: { product_id: true },
      });

      await tx.productReview.deleteMany({ where: { user_id: userId } });
      for (const { product_id } of reviewedProducts) {
        const aggregate = await tx.productReview.aggregate({
          where: { product_id },
          _avg: { rating: true },
          _count: true,
        });
        await tx.product.update({
          where: { id: product_id },
          data: {
            average_rating: Number((aggregate._avg.rating ?? 0).toFixed(2)),
            review_count: aggregate._count,
          },
        });
      }

      await tx.message.updateMany({
        where: { sender_id: userId },
        data: { text: '[message removed by deleted user]' },
      });
      await tx.order.updateMany({
        where: { user_id: userId }, data: { delivery_address: null },
      });
      await tx.favorite.deleteMany({ where: { user_id: userId } });
      const cart = await tx.cart.findUnique({
        where: { user_id: userId },
        select: { id: true },
      });
      if (cart) {
        await tx.cartItem.deleteMany({ where: { cart_id: cart.id } });
        await tx.cart.delete({ where: { id: cart.id } });
      }
      await tx.notification.deleteMany({ where: { user_id: userId } });
      await tx.supportTicket.deleteMany({ where: { user_id: userId } });
      await tx.verificationCode.deleteMany({ where: { user_id: userId } });
      await tx.userBlock.deleteMany({
        where: { OR: [{ blocker_id: userId }, { blocked_id: userId }] },
      });
      await tx.moderationReport.deleteMany({ where: { reporter_id: userId } });
      await tx.sellerDocument.deleteMany({ where: { seller_id: userId } });
      await tx.businessProfile.deleteMany({ where: { seller_id: userId } });
      await tx.product.updateMany({
        where: { seller_id: userId },
        data: {
          title: '[listing removed]',
          description: '',
          image_urls: [],
          verification_document_url: null,
          stock: 0,
          size_stocks: [],
          is_published: false,
        },
      });
      await tx.orderItem.updateMany({
        where: { seller_id: userId },
        data: { item_image_urls: [], seller_id: null },
      });

      await tx.user.update({
        where: { id: userId },
        data: {
          full_name: 'Deleted User',
          avatar_url: null,
          stripe_account_id: null,
          stripe_config_id: null,
          suspended_until: null,
          address: null,
          hashed_password: anonymizedPassword,
          is_blocked: true,
          email_verified: false,
          deletedAt,
          email: `deleted-${suffix}@invalid.local`,
          // Phone is optional, so clear it and free the number for reuse.
          phone: null,
        },
      });
    });
    await Promise.allSettled(
      localUploadUrls.map((url) => this.deleteLocalUpload(url)),
    );
    return { message: 'Account deleted successfully' };
  }

  private async deleteLocalUpload(url: string) {
    let pathname: string;
    try {
      pathname = decodeURIComponent(new URL(url, 'http://local').pathname);
    } catch {
      return;
    }
    if (!pathname.startsWith('/uploads/')) return;
    const uploadDirectory = resolve(process.cwd(), 'uploads');
    const filePath = resolve(uploadDirectory, basename(pathname));
    if (dirname(filePath) !== uploadDirectory) return;
    await unlink(filePath).catch(() => undefined);
  }

  private sanitize(user: { hashed_password: string; [key: string]: unknown }) {
    const safeUser: { hashed_password?: string; [key: string]: unknown } = {
      ...user,
    };
    delete safeUser.hashed_password;
    return safeUser;
  }
}
