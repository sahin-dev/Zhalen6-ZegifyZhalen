import {
  Injectable,
  UnauthorizedException,
  CanActivate,
  ExecutionContext,
} from '@nestjs/common';
import { Request } from 'express';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import type { AuthenticatedUser } from '../../../common/decorators/current-user.decorator';
import { PrismaService } from '../../../prisma/prisma.service';

/**
 * JWT Auth Guard for protecting routes
 * Validates JWT tokens in Authorization header (Bearer token)
 *
 * Can be set as global guard and use @Public() decorator to exclude endpoints
 * Usage: @UseGuards(JwtAuthGuard) on specific routes or register globally in app.module.ts
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    // Sockets authenticate once at connection time (RealtimeGateway).
    if (context.getType() !== 'http') return true;

    // Check if endpoint is marked as public
    const isPublic = this.reflector.getAllAndOverride<boolean>('isPublic', [
      context.getHandler(),
      context.getClass(),
    ]);

    if (isPublic) {
      return true;
    }

    const request = context
      .switchToHttp()
      .getRequest<Request & { user?: AuthenticatedUser }>();
    const token = this.extractToken(request);

    if (!token) {
      throw new UnauthorizedException('No token provided');
    }

    try {
      const payload = this.jwtService.verify<AuthenticatedUser>(token, {
        secret: this.configService.get('jwt.secret'),
      });
      const active = await this.prisma.user.findFirst({
        where: {
          id: payload.sub,
          deletedAt: null,
          is_blocked: false,
          OR: [
            { suspended_until: null },
            { suspended_until: { lte: new Date() } },
          ],
        },
        select: { id: true, role: true },
      });
      if (!active)
        throw new UnauthorizedException('Account is suspended or unavailable');
      request.user = { ...payload, role: active.role };
      return true;
    } catch (error) {
      if (error instanceof UnauthorizedException) throw error;
      throw new UnauthorizedException('Invalid or expired token');
    }
  }

  private extractToken(request: Request): string | null {
    const authHeader = request.headers.authorization;
    if (!authHeader) {
      return null;
    }

    const parts = authHeader.split(' ');
    if (parts.length !== 2 || parts[0] !== 'Bearer') {
      throw new UnauthorizedException('Invalid authorization header format');
    }

    return parts[1];
  }
}
