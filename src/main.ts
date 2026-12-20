// Load .env before any module is imported: some decorators (rate limits) read
// configuration at import time. Real environment variables take precedence.
import 'dotenv/config';

import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { Logger, LogLevel, RequestMethod, ValidationPipe } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import compression from 'compression';
import helmet from 'helmet';
import {
  UPLOADS_DIRECTORY,
  UPLOADS_ROUTE,
} from './common/storage/file-storage.service';

const isProduction = process.env.NODE_ENV === 'production';

function assertProductionConfig() {
  const missing = [
    'DATABASE_URL',
    'JWT_SECRET',
    'JWT_REFRESH_SECRET',
    'APP_PUBLIC_URL',
    'SUPPORT_EMAIL',
    'CORS_ORIGIN',
  ].filter((name) => !process.env[name]?.trim());
  if (missing.length) {
    throw new Error(
      `Missing required production configuration: ${missing.join(', ')}`,
    );
  }
  if (!process.env.APP_PUBLIC_URL!.startsWith('https://')) {
    throw new Error('APP_PUBLIC_URL must use HTTPS in production');
  }
  for (const name of ['JWT_SECRET', 'JWT_REFRESH_SECRET']) {
    if (process.env[name]!.trim().length < 32) {
      throw new Error(`${name} must be at least 32 characters in production`);
    }
  }
  if (process.env.JWT_SECRET === process.env.JWT_REFRESH_SECRET) {
    throw new Error('JWT_SECRET and JWT_REFRESH_SECRET must differ');
  }
  const firebaseConfigured =
    Boolean(process.env.FIREBASE_SERVICE_ACCOUNT_JSON) ||
    Boolean(
      process.env.FIREBASE_PROJECT_ID &&
      process.env.FIREBASE_CLIENT_EMAIL &&
      process.env.FIREBASE_PRIVATE_KEY,
    ) ||
    process.env.FIREBASE_USE_APPLICATION_DEFAULT === 'true';
  if (!firebaseConfigured) {
    throw new Error('Firebase Admin credentials must be set in production');
  }
}

function parseTrustProxy(value: string | undefined): boolean | number | string {
  if (!value) return false;
  if (value === 'true') return true;
  if (value === 'false') return false;
  const hops = Number(value);
  return Number.isInteger(hops) ? hops : value;
}

async function bootstrap() {
  if (isProduction) assertProductionConfig();

  const logLevels: LogLevel[] = isProduction
    ? ['log', 'warn', 'error', 'fatal']
    : ['debug', 'verbose', 'log', 'warn', 'error', 'fatal'];
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: logLevels,
    rawBody: true,
  });

  // Behind a load balancer/reverse proxy set TRUST_PROXY (e.g. `1`) so
  // req.ip, rate limiting and req.protocol reflect the real client.
  app.set('trust proxy', parseTrustProxy(process.env.TRUST_PROXY));
  app.disable('x-powered-by');
  app.use(
    helmet({
      // Uploaded images are embedded by the admin web app and mobile clients.
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );
  app.use(compression());
  app.useBodyParser('json', { limit: '1mb' });
  app.useBodyParser('urlencoded', { extended: true, limit: '1mb' });

  app.setGlobalPrefix('api/v1', {
    exclude: [
      { path: 'support/request', method: RequestMethod.GET },
      'account-deletion',
      'privacy',
      'terms',
    ],
  });
  const corsOrigins = process.env.CORS_ORIGIN?.split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  app.enableCors({
    origin: corsOrigins?.length ? corsOrigins : !isProduction,
    credentials: true,
  });
  app.useStaticAssets(UPLOADS_DIRECTORY, {
    prefix: UPLOADS_ROUTE,
    maxAge: '7d',
    immutable: true,
    index: false,
    dotfiles: 'deny',
  });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true,
    }),
  );
  // Stop accepting traffic and close DB/socket connections on SIGTERM.
  app.enableShutdownHooks();

  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port, '0.0.0.0');
  Logger.log(
    `API listening on port ${port} (${process.env.NODE_ENV ?? 'development'})`,
    'Bootstrap',
  );
}

bootstrap().catch((error: unknown) => {
  Logger.error(
    error instanceof Error ? (error.stack ?? error.message) : String(error),
    'Bootstrap',
  );
  process.exit(1);
});
