import {
  Injectable,
  OnModuleInit,
  OnModuleDestroy,
  Logger,
  Inject,
} from '@nestjs/common';
import { PrismaClient } from '../../generated/prisma/client';
import { type ConfigType } from '@nestjs/config';
import dbConfiguration from '../config/db.config';
import { withMongoNullDefaults } from './mongo-null-defaults';

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(PrismaService.name);

  constructor(
    @Inject(dbConfiguration.KEY)
    dbProperty: ConfigType<typeof dbConfiguration>,
  ) {
    super({
      datasourceUrl: dbProperty.connection_string,
      log: [
        { emit: 'event', level: 'warn' },
        { emit: 'event', level: 'error' },
      ],
    });

    // `$on` is unavailable on extended clients, so listeners go on the base.
    const events = this as unknown as PrismaClient<'warn' | 'error'>;
    events.$on('warn', (event) => this.logger.warn(event.message));
    events.$on('error', (event) => this.logger.error(event.message));

    // The extended client shares this instance's connection and keeps the
    // PrismaService prototype (lifecycle hooks, logger) via Prisma's proxy.
    return withMongoNullDefaults(this);
  }

  async onModuleInit() {
    // Fail fast: an API that cannot reach its database should not report ready.
    await this.$connect();
    await this.$runCommandRaw({ ping: 1 });
    this.logger.log('Database connected successfully');
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }

  /** Lightweight connectivity probe used by the health endpoint. */
  async isHealthy(): Promise<boolean> {
    try {
      await this.$runCommandRaw({ ping: 1 });
      return true;
    } catch {
      return false;
    }
  }
}
