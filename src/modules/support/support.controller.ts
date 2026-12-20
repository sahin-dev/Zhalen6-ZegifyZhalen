import { Body, Controller, Get, Param, Patch, Post, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { CurrentUser, Public, Roles } from '../../common/decorators';
import {
  CreatePublicSupportTicketDto,
  CreateSupportTicketDto,
  UpdateSupportTicketDto,
} from './dto/support.dto';
import { SupportService } from './support.service';

@Controller('support')
export class SupportController {
  constructor(private readonly support: SupportService) {}

  @Post('public')
  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async createPublic(
    @Body() dto: CreatePublicSupportTicketDto,
    @Res() response: Response,
  ) {
    await this.support.createPublic({
      ...dto,
      email: dto.email.trim().toLowerCase(),
    });
    return response.type('html').send(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Request received</title><body style="font:16px/1.6 system-ui,sans-serif;max-width:600px;margin:12vh auto;padding:24px;color:#17342d"><h1>We received your request</h1><p>Our support team will reply to your email address.</p><a href="/support/request">Submit another request</a></body></html>`);
  }

  @Post()
  create(
    @CurrentUser('sub') userId: string,
    @Body() dto: CreateSupportTicketDto,
  ) {
    return this.support.create(userId, dto);
  }

  @Get('mine')
  mine(@CurrentUser('sub') userId: string) {
    return this.support.listMine(userId);
  }

  @Get()
  @Roles('ADMIN', 'SUPER_ADMIN')
  all() {
    return this.support.listAll();
  }

  @Patch(':id')
  @Roles('ADMIN', 'SUPER_ADMIN')
  update(@Param('id') id: string, @Body() dto: UpdateSupportTicketDto) {
    return this.support.update(id, dto);
  }
}
