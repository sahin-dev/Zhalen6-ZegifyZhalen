import {
  BadRequestException,
  Injectable,
  Logger,
  OnModuleInit,
} from '@nestjs/common';
import Stripe from 'stripe';
import { PrismaService } from '../../prisma/prisma.service';
import type { StripeConfig } from '../../../generated/prisma/client';
import { decryptSecret, secretHint } from './stripe-crypto';

/** Id of the config that mirrors STRIPE_SECRET_KEY from the environment. */
export const ENV_STRIPE_CONFIG_ID = 'env';

/** How long an instance trusts its cached active config (multi-instance). */
const ACTIVE_CACHE_MS = 15_000;

export type StripeConfigView = Pick<
  StripeConfig,
  | 'id'
  | 'label'
  | 'source'
  | 'status'
  | 'livemode'
  | 'platform_account_id'
  | 'currency'
  | 'publishable_key'
>;

export type ActiveStripe = { config: StripeConfigView; stripe: Stripe };

function envSecretKey() {
  return process.env.STRIPE_SECRET_KEY?.trim() || undefined;
}

export function normalizeCurrency(value?: string | null) {
  const currency = value?.trim().toLowerCase() || 'usd';
  if (!/^[a-z]{3}$/.test(currency)) {
    throw new BadRequestException('Invalid Stripe currency configuration');
  }
  return currency;
}

export function isLiveKey(secretKey: string) {
  return /^(sk|rk)_live_/.test(secretKey);
}

/**
 * Single place that turns a stored Stripe configuration into an API client.
 * Records remember which config (platform) they were created under, and every
 * follow-up call (refund, transfer, reversal, payout) must use that platform's
 * key: a connected account or charge is invisible to any other platform.
 */
@Injectable()
export class StripeClientService implements OnModuleInit {
  private readonly logger = new Logger(StripeClientService.name);
  private readonly clients = new Map<string, { key: string; stripe: Stripe }>();
  private activeCache?: { value: StripeConfig | null; expiresAt: number };

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit() {
    // Not awaited: a slow Stripe API must not hold up startup. Until the
    // record exists, the environment key is served as a virtual config.
    this.syncEnvConfig().catch((error: unknown) =>
      this.logger.warn(
        `Could not sync the environment Stripe config: ${(error as Error).message}`,
      ),
    );
  }

  /** Resolves a stored reference; records created before configs existed belong to "env". */
  resolveId(configId?: string | null) {
    return configId || ENV_STRIPE_CONFIG_ID;
  }

  invalidate() {
    this.activeCache = undefined;
  }

  /**
   * Keeps the "env" config record in step with STRIPE_SECRET_KEY. It becomes
   * the active config only when no other config is active, so existing
   * deployments keep working without any dashboard setup.
   */
  async syncEnvConfig() {
    const key = envSecretKey();
    if (!key) return;
    const existing = await this.prisma.stripeConfig.findUnique({
      where: { id: ENV_STRIPE_CONFIG_ID },
    });
    let platform: { id: string; name: string | null } | undefined;
    try {
      const account = await new Stripe(key, {
        timeout: 10_000,
      }).accounts.retrieveCurrent();
      platform = {
        id: account.id,
        name:
          account.settings?.dashboard?.display_name ??
          account.business_profile?.name ??
          null,
      };
    } catch (error) {
      this.logger.warn(
        `STRIPE_SECRET_KEY could not be verified: ${(error as Error).message}`,
      );
    }
    if (
      existing?.platform_account_id &&
      platform &&
      existing.platform_account_id !== platform.id
    ) {
      this.logger.error(
        `STRIPE_SECRET_KEY now belongs to Stripe account ${platform.id}, but records under the "env" config were created on ${existing.platform_account_id}. Restore the previous key and add the new platform from the admin dashboard instead.`,
      );
    }
    if (existing) {
      await this.prisma.stripeConfig.update({
        where: { id: existing.id },
        data: {
          secret_key_hint: secretHint(key),
          ...(!existing.platform_account_id && platform
            ? {
                platform_account_id: platform.id,
                platform_name: platform.name,
                livemode: isLiveKey(key),
              }
            : {}),
        },
      });
      return;
    }
    const active = await this.prisma.stripeConfig.count({
      where: { status: 'ACTIVE' },
    });
    await this.prisma.stripeConfig.upsert({
      where: { id: ENV_STRIPE_CONFIG_ID },
      update: {},
      create: {
        id: ENV_STRIPE_CONFIG_ID,
        label: 'Environment (.env)',
        source: 'ENV',
        status: active ? 'INACTIVE' : 'ACTIVE',
        activatedAt: active ? null : new Date(),
        livemode: isLiveKey(key),
        platform_account_id: platform?.id ?? null,
        platform_name: platform?.name ?? null,
        secret_key_hint: secretHint(key),
        publishable_key: process.env.STRIPE_PUBLISHABLE_KEY?.trim() || null,
        currency: normalizeCurrency(process.env.STRIPE_CURRENCY),
      },
    });
    this.invalidate();
  }

  /** The config used for new payments and seller onboarding, if any. */
  async findActiveConfig(): Promise<StripeConfig | null> {
    if (this.activeCache && this.activeCache.expiresAt > Date.now()) {
      return this.activeCache.value;
    }
    const stored = await this.prisma.stripeConfig.findFirst({
      where: { status: 'ACTIVE' },
      orderBy: { activatedAt: 'desc' },
    });
    const value = stored ?? (await this.virtualEnvConfig('ACTIVE'));
    this.activeCache = { value, expiresAt: Date.now() + ACTIVE_CACHE_MS };
    return value;
  }

  async getActive(): Promise<ActiveStripe> {
    const config = await this.findActiveConfig();
    if (!config) throw new BadRequestException('Stripe is not configured');
    return { config, stripe: this.clientFor(config) };
  }

  async activeConfigId() {
    return (await this.findActiveConfig())?.id ?? null;
  }

  async activeCurrency() {
    const config = await this.findActiveConfig();
    return normalizeCurrency(config?.currency ?? process.env.STRIPE_CURRENCY);
  }

  async getConfig(configId?: string | null) {
    const id = this.resolveId(configId);
    const config =
      (await this.prisma.stripeConfig.findUnique({ where: { id } })) ??
      (id === ENV_STRIPE_CONFIG_ID ? await this.virtualEnvConfig() : null);
    if (!config) {
      throw new BadRequestException(`Stripe configuration ${id} was not found`);
    }
    return config;
  }

  /** Client for the platform a stored record belongs to. */
  async forConfig(configId?: string | null) {
    return this.clientFor(await this.getConfig(configId));
  }

  clientFor(config: StripeConfig) {
    const key = this.secretKeyOf(config);
    const cached = this.clients.get(config.id);
    if (cached?.key === key) return cached.stripe;
    const stripe = new Stripe(key);
    this.clients.set(config.id, { key, stripe });
    return stripe;
  }

  /** Every platform may still send events (e.g. refunds of older payments). */
  async webhookCandidates() {
    const configs = await this.prisma.stripeConfig.findMany();
    if (!configs.some((config) => config.id === ENV_STRIPE_CONFIG_ID)) {
      const env = await this.virtualEnvConfig();
      if (env) configs.push(env);
    }
    const candidates: Array<{
      config: StripeConfig;
      secret: string;
      stripe: Stripe;
    }> = [];
    for (const config of configs) {
      try {
        const secret = this.webhookSecretOf(config);
        if (secret) {
          candidates.push({ config, secret, stripe: this.clientFor(config) });
        }
      } catch (error) {
        this.logger.warn(
          `Stripe config ${config.id} skipped for webhooks: ${(error as Error).message}`,
        );
      }
    }
    return candidates;
  }

  secretKeyOf(config: StripeConfig) {
    const key =
      config.source === 'ENV'
        ? envSecretKey()
        : config.secret_key_encrypted
          ? decryptSecret(config.secret_key_encrypted)
          : undefined;
    if (!key) {
      throw new BadRequestException(
        config.source === 'ENV'
          ? 'Stripe is not configured (STRIPE_SECRET_KEY is empty)'
          : `Stripe configuration "${config.label}" has no secret key`,
      );
    }
    return key;
  }

  webhookSecretOf(config: StripeConfig) {
    if (config.source === 'ENV') {
      return process.env.STRIPE_WEBHOOK_SECRET?.trim() || undefined;
    }
    return config.webhook_secret_encrypted
      ? decryptSecret(config.webhook_secret_encrypted)
      : undefined;
  }

  /** Stands in for the "env" record before it has been written to the database. */
  private async virtualEnvConfig(
    status: StripeConfig['status'] = 'INACTIVE',
  ): Promise<StripeConfig | null> {
    const key = envSecretKey();
    if (!key) return null;
    if (status === 'ACTIVE') {
      // A stored env record that is not active must not be resurrected.
      const stored = await this.prisma.stripeConfig.count({
        where: { id: ENV_STRIPE_CONFIG_ID },
      });
      if (stored) return null;
    }
    const now = new Date();
    return {
      id: ENV_STRIPE_CONFIG_ID,
      label: 'Environment (.env)',
      source: 'ENV',
      status,
      livemode: isLiveKey(key),
      platform_account_id: null,
      platform_name: null,
      secret_key_encrypted: null,
      secret_key_hint: secretHint(key),
      webhook_secret_encrypted: null,
      publishable_key: process.env.STRIPE_PUBLISHABLE_KEY?.trim() || null,
      currency: normalizeCurrency(process.env.STRIPE_CURRENCY),
      activatedAt: now,
      retiredAt: null,
      created_by: null,
      updated_by: null,
      createdAt: now,
      updatedAt: now,
    };
  }
}
