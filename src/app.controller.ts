import {
  Controller,
  Get,
  Header,
  Res,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Response } from 'express';
import { SkipThrottle } from '@nestjs/throttler';
import { AppService } from './app.service';
import { Public } from './common/decorators';
import { PrismaService } from './prisma/prisma.service';

@Controller()
export class AppController {
  constructor(
    private readonly appService: AppService,
    private readonly prisma: PrismaService,
  ) {}

  @Public()
  @Get()
  getHello(): string {
    return this.appService.getHello();
  }

  @Public()
  @Get('support/request')
  @Header('Cache-Control', 'no-store')
  supportRequest(@Res() response: Response) {
    return response.type('html').send(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>Contact support | Zegify</title>
<style>*{box-sizing:border-box}body{margin:0;min-height:100vh;background:#f4f7f6;color:#152c27;font:16px/1.55 system-ui,-apple-system,Segoe UI,sans-serif;display:grid;place-items:center;padding:24px}.card{width:min(100%,600px);background:#fff;border:1px solid #e1eae6;border-radius:20px;padding:clamp(24px,6vw,48px);box-shadow:0 18px 55px #173f3012}.eyebrow{color:#26805c;font-size:13px;font-weight:700;letter-spacing:.1em;text-transform:uppercase}h1{margin:8px 0;font-size:clamp(28px,5vw,38px);letter-spacing:-.04em}.intro{color:#64746e;margin:0 0 28px}label{display:block;font-weight:650;margin:18px 0 7px}input,textarea{width:100%;border:1px solid #cbd8d2;border-radius:10px;padding:12px 14px;font:inherit;color:inherit;background:#fff}textarea{min-height:150px;resize:vertical}input:focus,textarea:focus{outline:3px solid #d4eee2;border-color:#26805c}button{width:100%;margin-top:22px;padding:13px 18px;border:0;border-radius:10px;background:#176c4d;color:#fff;font:inherit;font-weight:700;cursor:pointer}button:hover{background:#125b40}.privacy{font-size:13px;color:#718079;margin:14px 0 0}</style></head>
<body><main class="card"><div class="eyebrow">Zegify support</div><h1>How can we help?</h1><p class="intro">Tell us what happened. Our team will get back to you by email.</p>
<form action="/api/v1/support/public" method="post"><label for="email">Your email</label><input id="email" name="email" type="email" autocomplete="email" maxlength="254" required placeholder="you@example.com"><label for="subject">Subject</label><input id="subject" name="subject" type="text" minlength="3" maxlength="150" required placeholder="What do you need help with?"><label for="message">Details</label><textarea id="message" name="message" minlength="10" maxlength="5000" required placeholder="Include any details that will help us resolve this."></textarea><button type="submit">Send support request</button><p class="privacy">We will only use your email to respond to this request.</p></form></main></body></html>`);
  }

  /** Liveness: the process is up and serving requests. */
  @Public()
  @SkipThrottle()
  @Get('health/live')
  live() {
    return { status: 'ok' };
  }

  /** Readiness: the API can reach MongoDB. Load balancers should probe this. */
  @Public()
  @SkipThrottle()
  @Get('health')
  async health() {
    const database = await this.prisma.isHealthy();
    const body = {
      status: database ? 'ok' : 'error',
      database: database ? 'up' : 'down',
      uptime_seconds: Math.round(process.uptime()),
    };
    if (!database) throw new ServiceUnavailableException(body);
    return body;
  }
}
