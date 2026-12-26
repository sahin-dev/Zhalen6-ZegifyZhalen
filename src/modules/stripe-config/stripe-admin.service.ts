import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import Stripe from 'stripe';
import { PaginatedResponseDto } from '../../common/dtos';
import { PaginationService } from '../../common/services/pagination.service';
import { PrismaService } from '../../prisma/prisma.service';
import type { Prisma, StripeConfig } from '../../../generated/prisma/client';
import {
  ConnectedAccountsQueryDto,
  CreateStripeConfigDto,
  RemoveConnectedAccountsDto,
  RemoveSellerAccountDto,
  StripeRemovalsQueryDto,
  UpdateStripeConfigDto,
} from './dto/stripe-config.dto';
import { StripeAccountRemovalService } from './stripe-account-removal.service';
import {
  ENV_STRIPE_CONFIG_ID,
  isLiveKey,
  normalizeCurrency,
  StripeClientService,
} from './stripe-client.service';
import {
  canEncryptStripeSecrets,
  encryptSecret,
  secretHint,
} from './stripe-crypto';

const STATUS_ORDER = { ACTIVE: 0, INACTIVE: 1, RETIRED: 2 } as const;

@Injectable()
export class StripeAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clients: StripeClientService,
    private readonly removals: StripeAccountRemovalService,
    private readonly pagination: PaginationService,
  ) {}

  async overview() {
    const [configs, active, sellers, removalCounts] = await Promise.all([
      this.listConfigs(),
      this.clients.findActiveConfig(),
      this.prisma.user.findMany({
        where: { stripe_account_id: { not: null } },
        select: { stripe_config_id: true },
      }),
      Promise.all(
        (['QUEUED', 'PROCESSING', 'COMPLETED', 'PAYOUT_FAILED'] as const).map(
          (status) =>
            this.prisma.stripeAccountRemoval.count({ where: { status } }),
        ),
      ),
    ]);
    const current = sellers.filter(
      (seller) =>
        this.clients.resolveId(seller.stripe_config_id) === active?.id,
    ).length;
    const origin = process.env.APP_PUBLIC_URL?.replace(/\/+$/, '');
    return {
      active: active ? this.view(active) : null,
      configs,
      encryption_ready: canEncryptStripeSecrets(),
      webhook_url: origin ? `${origin}/api/v1/payments/stripe/webhook` : null,
      webhook_events: [
        'payment_intent.succeeded',
        'payment_intent.payment_failed',
        'payment_intent.canceled',
        'refund.created',
        'refund.updated',
        'refund.failed',
      ],
      connected_accounts: {
        total: sellers.length,
        current,
        stale: sellers.length - current,
      },
      removals: {
        queued: removalCounts[0],
        processing: removalCounts[1],
        completed: removalCounts[2],
        payout_failed: removalCounts[3],
      },
    };
  }

  async listConfigs() {
    const configs = await this.prisma.stripeConfig.findMany({
      orderBy: { createdAt: 'desc' },
    });
    return configs
      .sort(
        (left, right) => STATUS_ORDER[left.status] - STATUS_ORDER[right.status],
      )
      .map((config) => this.view(config));
  }

  async createConfig(adminId: string, dto: CreateStripeConfigDto) {
    await this.confirmPassword(adminId, dto.current_password);
    // Fails with a setup hint when STRIPE_CONFIG_ENCRYPTION_KEY is missing.
    const secretKeyEncrypted = encryptSecret(dto.secret_key);
    const platform = await this.verifyKey(dto.secret_key);
    this.assertSameMode(dto.secret_key, dto.publishable_key);
    const config = await this.prisma.stripeConfig.create({
      data: {
        label: dto.label,
        source: 'DATABASE',
        status: 'INACTIVE',
        livemode: platform.livemode,
        platform_account_id: platform.id,
        platform_name: platform.name,
        secret_key_encrypted: secretKeyEncrypted,
        secret_key_hint: secretHint(dto.secret_key),
        webhook_secret_encrypted: dto.webhook_secret
          ? encryptSecret(dto.webhook_secret)
          : null,
        publishable_key: dto.publishable_key || null,
        currency: normalizeCurrency(dto.currency),
        created_by: adminId,
        updated_by: adminId,
      },
    });
    return this.view(config);
  }

  async updateConfig(adminId: string, id: string, dto: UpdateStripeConfigDto) {
    const config = await this.findConfig(id);
    const currency =
      dto.currency !== undefined ? normalizeCurrency(dto.currency) : undefined;
    const sensitive =
      dto.secret_key !== undefined ||
      dto.webhook_secret !== undefined ||
      (currency !== undefined && currency !== config.currency);
    if (sensitive) {
      if (!dto.current_password) {
        throw new BadRequestException(
          'Enter your password to change keys or currency',
        );
      }
      await this.confirmPassword(adminId, dto.current_password);
    }
    if (
      config.source === 'ENV' &&
      (dto.secret_key !== undefined || dto.webhook_secret !== undefined)
    ) {
      throw new BadRequestException(
        'This configuration reads STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET from the server environment. Add a new configuration to manage keys from the dashboard.',
      );
    }
    const data: Prisma.StripeConfigUpdateInput = { updated_by: adminId };
    if (dto.label !== undefined) data.label = dto.label;
    if (currency !== undefined) data.currency = currency;
    if (dto.publishable_key !== undefined) {
      data.publishable_key = dto.publishable_key || null;
    }
    if (dto.webhook_secret !== undefined) {
      data.webhook_secret_encrypted = dto.webhook_secret
        ? encryptSecret(dto.webhook_secret)
        : null;
    }
    if (dto.secret_key) {
      // Rotating a key keeps the platform; switching platforms is a new config
      // because every connected account and charge stays on the old one.
      const platform = await this.verifyKey(dto.secret_key);
      if (
        (config.platform_account_id &&
          platform.id !== config.platform_account_id) ||
        platform.livemode !== config.livemode
      ) {
        throw new BadRequestException(
          'This key belongs to a different Stripe account or mode. Add it as a new configuration and activate it to switch platforms.',
        );
      }
      data.secret_key_encrypted = encryptSecret(dto.secret_key);
      data.secret_key_hint = secretHint(dto.secret_key);
      data.platform_account_id = platform.id;
      data.platform_name = platform.name;
    }
    const publishable =
      dto.publishable_key !== undefined
        ? dto.publishable_key
        : config.publishable_key;
    if (publishable && publishable.startsWith('pk_live_') !== config.livemode) {
      throw new BadRequestException(
        `The publishable key must be a ${config.livemode ? 'live' : 'test'} mode key`,
      );
    }
    if (config.status === 'ACTIVE' && dto.webhook_secret === '') {
      throw new BadRequestException(
        'The active configuration needs a webhook signing secret',
      );
    }
    const updated = await this.prisma.stripeConfig.update({
      where: { id: config.id },
      data,
    });
    this.clients.invalidate();
    return this.view(updated);
  }

  /** Calls Stripe with the stored key so the admin knows it still works. */
  async testConfig(id: string) {
    const config = await this.findConfig(id);
    try {
      const stripe = this.clients.clientFor(config);
      const account = await stripe.accounts.retrieveCurrent();
      const mismatch =
        config.platform_account_id && config.platform_account_id !== account.id;
      if (!config.platform_account_id) {
        await this.prisma.stripeConfig.update({
          where: { id: config.id },
          data: {
            platform_account_id: account.id,
            platform_name: this.platformName(account),
          },
        });
      }
      return {
        ok: !mismatch,
        platform_account_id: account.id,
        platform_name: this.platformName(account),
        livemode: config.livemode,
        has_webhook_secret: Boolean(this.clients.webhookSecretOf(config)),
        has_publishable_key: Boolean(config.publishable_key),
        message: mismatch
          ? `The key now belongs to ${account.id}, not ${config.platform_account_id}`
          : 'Stripe accepted the key',
      };
    } catch (error) {
      return {
        ok: false,
        platform_account_id: config.platform_account_id,
        message: (error as Error).message,
      };
    }
  }

  async activateConfig(adminId: string, id: string, password: string) {
    await this.confirmPassword(adminId, password);
    const config = await this.findConfig(id);
    if (config.status === 'ACTIVE') {
      return { config: this.view(config), stale_connected_accounts: 0 };
    }
    const stripe = this.clients.clientFor(config);
    let account: Stripe.Account;
    try {
      account = await stripe.accounts.retrieveCurrent();
    } catch (error) {
      throw new BadRequestException(
        `Stripe rejected this configuration's key: ${(error as Error).message}`,
      );
    }
    if (
      config.platform_account_id &&
      account.id !== config.platform_account_id
    ) {
      throw new BadRequestException(
        'The stored key no longer belongs to the configured Stripe account',
      );
    }
    if (!this.clients.webhookSecretOf(config)) {
      throw new BadRequestException(
        'Add the webhook signing secret first: without it payments are never confirmed',
      );
    }
    if (config.source === 'DATABASE' && !config.publishable_key) {
      throw new BadRequestException(
        'Add the publishable key first: the apps need it to take payments',
      );
    }
    const now = new Date();
    const activated = await this.prisma.$transaction(async (tx) => {
      await tx.stripeConfig.updateMany({
        where: { status: 'ACTIVE', id: { not: config.id } },
        data: { status: 'RETIRED', retiredAt: now, updated_by: adminId },
      });
      return tx.stripeConfig.update({
        where: { id: config.id },
        data: {
          status: 'ACTIVE',
          activatedAt: now,
          retiredAt: null,
          platform_account_id: account.id,
          platform_name: this.platformName(account),
          updated_by: adminId,
        },
      });
    });
    this.clients.invalidate();
    const migrated = await this.adoptSamePlatformRecords(activated);
    const stale = await this.removals.findConnectedSellers('stale');
    return {
      config: this.view(activated),
      migrated_connected_accounts: migrated,
      stale_connected_accounts: stale.length,
    };
  }

  /**
   * Another config for the same Stripe account and mode (e.g. the .env key
   * moved into the dashboard, or a rotated key) reaches the same connected
   * accounts and charges, so its records move over instead of going stale.
   */
  private async adoptSamePlatformRecords(config: StripeConfig) {
    if (!config.platform_account_id) return 0;
    const siblings = await this.prisma.stripeConfig.findMany({
      where: {
        id: { not: config.id },
        platform_account_id: config.platform_account_id,
        livemode: config.livemode,
      },
      select: { id: true },
    });
    let migrated = 0;
    for (const { id } of siblings) {
      const reference =
        id === ENV_STRIPE_CONFIG_ID
          ? {
              OR: [
                { stripe_config_id: id },
                { stripe_config_id: null },
                { stripe_config_id: { isSet: false } },
              ],
            }
          : { stripe_config_id: id };
      const data = { stripe_config_id: config.id };
      const users = await this.prisma.user.updateMany({
        where: { ...reference, stripe_account_id: { not: null } },
        data,
      });
      migrated += users.count;
      await this.prisma.payment.updateMany({
        where: { ...reference, provider: 'stripe' },
        data,
      });
      await this.prisma.sellerTransfer.updateMany({ where: reference, data });
      await this.prisma.stripeAccountRemoval.updateMany({
        where: { stripe_config_id: id },
        data,
      });
    }
    return migrated;
  }

  async deleteConfig(id: string) {
    const config = await this.findConfig(id);
    if (config.source === 'ENV') {
      throw new BadRequestException(
        'Remove STRIPE_SECRET_KEY from the server environment instead',
      );
    }
    if (config.status !== 'INACTIVE' || config.activatedAt) {
      throw new BadRequestException(
        'A configuration that has been active cannot be deleted: refunds, transfers and old connected accounts still need its key',
      );
    }
    const [users, payments, removals] = await Promise.all([
      this.prisma.user.count({ where: { stripe_config_id: id } }),
      this.prisma.payment.count({ where: { stripe_config_id: id } }),
      this.prisma.stripeAccountRemoval.count({
        where: { stripe_config_id: id },
      }),
    ]);
    if (users + payments + removals) {
      throw new BadRequestException(
        'Records still reference this configuration',
      );
    }
    await this.prisma.stripeConfig.delete({ where: { id } });
    return { deleted: true };
  }

  async listConnectedAccounts(query: ConnectedAccountsQueryDto) {
    const { page, limit } = this.pagination.getValidPaginationParams(query);
    const search = query.search?.trim();
    const [activeId, labels, sellers] = await Promise.all([
      this.clients.activeConfigId(),
      this.configLabels(),
      this.prisma.user.findMany({
        where: {
          stripe_account_id: { not: null },
          ...(search
            ? {
                OR: [
                  { full_name: { contains: search, mode: 'insensitive' } },
                  { email: { contains: search, mode: 'insensitive' } },
                  { stripe_account_id: { contains: search } },
                ],
              }
            : {}),
        },
        select: {
          id: true,
          full_name: true,
          email: true,
          avatar_url: true,
          stripe_account_id: true,
          stripe_config_id: true,
          updatedAt: true,
        },
        orderBy: { updatedAt: 'desc' },
      }),
    ]);
    const rows = sellers
      .map((seller) => {
        const configId = this.clients.resolveId(seller.stripe_config_id);
        return {
          seller: {
            id: seller.id,
            full_name: seller.full_name,
            email: seller.email,
            avatar_url: seller.avatar_url,
          },
          stripe_account_id: seller.stripe_account_id,
          stripe_config_id: configId,
          config_label: labels.get(configId) ?? configId,
          is_current: configId === activeId,
        };
      })
      .filter((row) =>
        query.status === 'current'
          ? row.is_current
          : query.status === 'stale'
            ? !row.is_current
            : true,
      );
    const skip = this.pagination.calculateSkip(page, limit);
    return new PaginatedResponseDto(
      rows.slice(skip, skip + limit),
      this.pagination.generateMeta(rows.length, page, limit),
    );
  }

  async listRemovals(query: StripeRemovalsQueryDto) {
    const { page, limit } = this.pagination.getValidPaginationParams(query);
    const where: Prisma.StripeAccountRemovalWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.batch_id ? { batch_id: query.batch_id } : {}),
    };
    const [records, total, labels] = await Promise.all([
      this.prisma.stripeAccountRemoval.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: this.pagination.calculateSkip(page, limit),
        take: limit,
      }),
      this.prisma.stripeAccountRemoval.count({ where }),
      this.configLabels(),
    ]);
    const sellers = await this.prisma.user.findMany({
      where: { id: { in: [...new Set(records.map((row) => row.seller_id))] } },
      select: { id: true, full_name: true, email: true, avatar_url: true },
    });
    const sellerById = new Map(sellers.map((seller) => [seller.id, seller]));
    return new PaginatedResponseDto(
      records.map((record) => ({
        ...record,
        seller: sellerById.get(record.seller_id) ?? null,
        config_label:
          labels.get(record.stripe_config_id) ?? record.stripe_config_id,
      })),
      this.pagination.generateMeta(total, page, limit),
    );
  }

  removeSeller(adminId: string, sellerId: string, dto: RemoveSellerAccountDto) {
    return this.removals.removeSeller(sellerId, {
      reason: dto.reason || 'Removed by an administrator',
      requestedBy: adminId,
    });
  }

  async removeMany(adminId: string, dto: RemoveConnectedAccountsDto) {
    await this.confirmPassword(adminId, dto.current_password);
    return this.removals.removeMany(dto.scope, {
      reason:
        dto.reason ||
        (dto.scope === 'stale'
          ? 'Marketplace Stripe platform account changed'
          : 'All connected accounts removed by an administrator'),
      requestedBy: adminId,
    });
  }

  retryRemoval(removalId: string) {
    return this.removals.retry(removalId);
  }

  private view(config: StripeConfig) {
    let hasWebhookSecret = false;
    try {
      hasWebhookSecret = Boolean(this.clients.webhookSecretOf(config));
    } catch {
      hasWebhookSecret = Boolean(config.webhook_secret_encrypted);
    }
    return {
      id: config.id,
      label: config.label,
      source: config.source,
      status: config.status,
      livemode: config.livemode,
      platform_account_id: config.platform_account_id,
      platform_name: config.platform_name,
      secret_key_hint: config.secret_key_hint,
      has_webhook_secret: hasWebhookSecret,
      publishable_key: config.publishable_key,
      currency: config.currency,
      activatedAt: config.activatedAt,
      retiredAt: config.retiredAt,
      createdAt: config.createdAt,
      updatedAt: config.updatedAt,
    };
  }

  private async configLabels() {
    const configs = await this.prisma.stripeConfig.findMany({
      select: { id: true, label: true },
    });
    const labels = new Map(configs.map((config) => [config.id, config.label]));
    if (!labels.has(ENV_STRIPE_CONFIG_ID)) {
      labels.set(ENV_STRIPE_CONFIG_ID, 'Environment (.env)');
    }
    return labels;
  }

  private async findConfig(id: string) {
    const config = await this.prisma.stripeConfig.findUnique({ where: { id } });
    if (!config) throw new NotFoundException('Stripe configuration not found');
    return config;
  }

  /** 403 rather than 401 so a typo does not sign the admin out. */
  private async confirmPassword(adminId: string, password: string) {
    const admin = await this.prisma.user.findUnique({
      where: { id: adminId },
      select: { hashed_password: true, deletedAt: true },
    });
    if (
      !admin ||
      admin.deletedAt ||
      !(await bcrypt.compare(password, admin.hashed_password))
    ) {
      throw new ForbiddenException('Password is incorrect');
    }
  }

  private async verifyKey(secretKey: string) {
    try {
      const account = await new Stripe(secretKey).accounts.retrieveCurrent();
      return {
        id: account.id,
        name: this.platformName(account),
        livemode: isLiveKey(secretKey),
      };
    } catch (error) {
      throw new BadRequestException(
        `Stripe rejected this key: ${(error as Error).message}`,
      );
    }
  }

  private assertSameMode(secretKey: string, publishableKey?: string) {
    if (
      publishableKey &&
      publishableKey.startsWith('pk_live_') !== isLiveKey(secretKey)
    ) {
      throw new BadRequestException(
        'The publishable key and the secret key must both be live or both be test keys',
      );
    }
  }

  private platformName(account: Stripe.Account) {
    return (
      account.settings?.dashboard?.display_name ??
      account.business_profile?.name ??
      null
    );
  }
}
