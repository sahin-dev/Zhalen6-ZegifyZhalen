import {
  Injectable,
  Logger,
  NotFoundException,
  OnApplicationShutdown,
  OnModuleInit,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import type Stripe from 'stripe';
import { FirebaseMessagingProvider } from '../../common/providers/firebase-messaging.provider';
import { PrismaService } from '../../prisma/prisma.service';
import type { StripeAccountRemoval } from '../../../generated/prisma/client';
import { StripeClientService } from './stripe-client.service';

export type RemovalScope = 'stale' | 'all';

type RemovalPayout = {
  currency: string;
  amount_minor: number;
  payout_id: string | null;
  status: string;
  error: string | null;
};

/** A claimed record whose worker died is picked up again after this long. */
const LOCK_MS = 10 * 60_000;
const CONCURRENCY = 3;
const RETRY_DELAY_MS = 60_000;

function errorMessage(error: unknown) {
  return ((error as Error)?.message ?? String(error)).slice(0, 500);
}

/** Network failures, Stripe 5xx and rate limits are retried later. */
export function isTransientStripeError(error: unknown) {
  const failure = error as { type?: string; statusCode?: number };
  if (
    failure?.type === 'StripeConnectionError' ||
    failure?.type === 'StripeAPIError' ||
    failure?.type === 'StripeRateLimitError'
  ) {
    return true;
  }
  const status = failure?.statusCode;
  return status === 429 || (typeof status === 'number' && status >= 500);
}

/**
 * Disconnects sellers' Stripe connected accounts from the marketplace.
 *
 * For each account, using the key of the platform that created it:
 *  1. pays the whole available balance out to the seller's default bank
 *     account (one payout per currency),
 *  2. switches the account to automatic daily payouts so funds that are still
 *     pending reach the bank by themselves once Stripe releases them,
 *  3. unlinks the account from the seller, who must onboard again.
 *
 * The account itself is never deleted: Stripe only allows deleting a live
 * Express account once its balance is zero, and the record keeps it reachable
 * for transfers of orders that were paid under its platform. A failed payout
 * never blocks the unlink; it is recorded as PAYOUT_FAILED and can be retried.
 */
@Injectable()
export class StripeAccountRemovalService
  implements OnModuleInit, OnApplicationShutdown
{
  private readonly logger = new Logger(StripeAccountRemovalService.name);
  private draining?: Promise<void>;
  private retryTimer?: NodeJS.Timeout;
  private stopped = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly clients: StripeClientService,
    @Optional()
    private readonly firebaseMessaging?: FirebaseMessagingProvider,
  ) {}

  onModuleInit() {
    // Resume a bulk removal that was interrupted by a restart or deploy.
    this.scheduleDrain(5_000);
  }

  onApplicationShutdown() {
    this.stopped = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
  }

  /** Disconnects one seller now and returns the finished removal record. */
  async removeSeller(
    sellerId: string,
    options: { reason: string; requestedBy?: string },
  ) {
    const record = await this.enqueue(sellerId, options);
    if (!record) {
      throw new NotFoundException('Seller has no connected Stripe account');
    }
    return this.process(record.id, true);
  }

  /**
   * Queues every matching connected account and processes the queue in the
   * background. `stale` means accounts created under a platform that is no
   * longer the active one, which can no longer receive transfers.
   */
  async removeMany(
    scope: RemovalScope,
    options: { reason: string; requestedBy?: string },
  ) {
    const sellers = await this.findConnectedSellers(scope);
    const batchId = randomUUID();
    let queued = 0;
    for (const seller of sellers) {
      const record = await this.enqueue(seller.id, { ...options, batchId });
      if (record?.batch_id === batchId) queued += 1;
    }
    this.scheduleDrain(0);
    return { batch_id: batchId, queued, matched: sellers.length };
  }

  async retry(removalId: string) {
    const record = await this.prisma.stripeAccountRemoval.findUnique({
      where: { id: removalId },
    });
    if (!record) throw new NotFoundException('Removal not found');
    return this.process(record.id, true);
  }

  /** Sellers with a linked account, optionally only those on a retired platform. */
  async findConnectedSellers(scope: RemovalScope) {
    const sellers = await this.prisma.user.findMany({
      where: { stripe_account_id: { not: null } },
      select: { id: true, stripe_account_id: true, stripe_config_id: true },
    });
    if (scope === 'all') return sellers;
    const activeId = await this.clients.activeConfigId();
    return sellers.filter(
      (seller) => this.clients.resolveId(seller.stripe_config_id) !== activeId,
    );
  }

  private async enqueue(
    sellerId: string,
    options: { reason: string; requestedBy?: string; batchId?: string },
  ) {
    const seller = await this.prisma.user.findUnique({
      where: { id: sellerId },
      select: { stripe_account_id: true, stripe_config_id: true },
    });
    if (!seller?.stripe_account_id) return null;
    return this.prisma.stripeAccountRemoval.upsert({
      where: { stripe_account_id: seller.stripe_account_id },
      create: {
        seller_id: sellerId,
        stripe_account_id: seller.stripe_account_id,
        stripe_config_id: this.clients.resolveId(seller.stripe_config_id),
        batch_id: options.batchId ?? null,
        reason: options.reason.slice(0, 500),
        requested_by: options.requestedBy ?? null,
        status: 'QUEUED',
        payouts: [],
        pending_balance: [],
      },
      // Already queued or processed: the existing record wins.
      update: {},
    });
  }

  private scheduleDrain(delayMs: number) {
    if (this.stopped) return;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      void this.drain();
    }, delayMs);
    this.retryTimer.unref?.();
  }

  /** Processes queued removals a few at a time until the queue is empty. */
  drain() {
    this.draining ??= this.drainQueue().finally(() => {
      this.draining = undefined;
    });
    return this.draining;
  }

  private async drainQueue() {
    const attempted = new Set<string>();
    let deferred = false;
    try {
      while (!this.stopped) {
        const batch = await this.prisma.stripeAccountRemoval.findMany({
          where: {
            id: { notIn: [...attempted] },
            OR: [
              { status: 'QUEUED' },
              {
                status: 'PROCESSING',
                locked_at: { lt: new Date(Date.now() - LOCK_MS) },
              },
            ],
          },
          orderBy: { createdAt: 'asc' },
          take: CONCURRENCY,
          select: { id: true },
        });
        if (!batch.length) break;
        const results = await Promise.allSettled(
          batch.map(({ id }) => {
            attempted.add(id);
            return this.process(id, false);
          }),
        );
        for (const result of results) {
          if (result.status === 'rejected') {
            this.logger.error(
              `Stripe account removal failed: ${errorMessage(result.reason)}`,
            );
          } else if (result.value?.status === 'QUEUED') {
            deferred = true;
          }
        }
      }
    } catch (error) {
      deferred = true;
      this.logger.error(
        `Stripe account removal queue stopped: ${errorMessage(error)}`,
      );
    }
    if (deferred) this.scheduleDrain(RETRY_DELAY_MS);
  }

  /**
   * Claims and processes one removal. Safe to run more than once: payouts
   * made by an earlier attempt are found again through their metadata, and a
   * paid-out balance is no longer available to be paid twice.
   */
  async process(
    removalId: string,
    throwTransient: boolean,
  ): Promise<StripeAccountRemoval | null> {
    const claimed = await this.prisma.stripeAccountRemoval.updateMany({
      where: {
        id: removalId,
        OR: [
          { status: { in: ['QUEUED', 'PAYOUT_FAILED'] } },
          {
            status: 'PROCESSING',
            locked_at: { lt: new Date(Date.now() - LOCK_MS) },
          },
        ],
      },
      data: {
        status: 'PROCESSING',
        locked_at: new Date(),
        attempts: { increment: 1 },
      },
    });
    const record = await this.prisma.stripeAccountRemoval.findUnique({
      where: { id: removalId },
    });
    if (!claimed.count || !record) return record;

    const payouts: RemovalPayout[] = [];
    let pending: Array<{ currency: string; amount_minor: number }> = [];
    const notes: string[] = [];
    let fatal = false;
    try {
      const stripe = await this.clients.forConfig(record.stripe_config_id);
      const result = await this.payOutBalance(stripe, record);
      payouts.push(...result.payouts);
      pending = result.pending;
      notes.push(...result.notes);
    } catch (error) {
      if (isTransientStripeError(error)) {
        const queued = await this.prisma.stripeAccountRemoval.update({
          where: { id: record.id },
          data: {
            status: 'QUEUED',
            locked_at: null,
            last_error: `Will retry: ${errorMessage(error)}`,
          },
        });
        if (throwTransient) {
          throw new ServiceUnavailableException(
            'Stripe is temporarily unavailable; the removal will be retried automatically',
          );
        }
        return queued;
      }
      // E.g. the old platform key was revoked or the account no longer
      // exists. The link is useless either way, so it is still removed.
      fatal = true;
      notes.push(`Balance could not be paid out: ${errorMessage(error)}`);
    }

    const failed =
      fatal || payouts.some((payout) => payout.status === 'failed');
    const { removal, notification } = await this.prisma.$transaction(
      async (tx) => {
        const unlinked = await tx.user.updateMany({
          where: {
            id: record.seller_id,
            stripe_account_id: record.stripe_account_id,
          },
          data: { stripe_account_id: null, stripe_config_id: null },
        });
        const removal = await tx.stripeAccountRemoval.update({
          where: { id: record.id },
          data: {
            status: failed ? 'PAYOUT_FAILED' : 'COMPLETED',
            payouts,
            pending_balance: pending,
            last_error: notes.join(' | ').slice(0, 1000) || null,
            locked_at: null,
            completedAt: failed ? null : new Date(),
            ...(unlinked.count ? { unlinkedAt: new Date() } : {}),
          },
        });
        const notification = unlinked.count
          ? await tx.notification.create({
              data: {
                user_id: record.seller_id,
                title: 'Stripe payout account disconnected',
                text: failed
                  ? 'Your Stripe account was disconnected from Zegify. We could not send your remaining balance yet and will retry. Connect Stripe again from your seller profile to keep selling.'
                  : 'Your Stripe account was disconnected from Zegify and your available balance was sent to your bank account. Connect Stripe again from your seller profile to keep selling.',
                type: 'seller_verification_updated',
                channels: ['Firebase'],
                level: 'Critical',
              },
            })
          : null;
        return { removal, notification };
      },
    );
    if (notification) {
      await this.firebaseMessaging
        ?.sendToUser(
          record.seller_id,
          { title: notification.title, body: notification.text },
          { notification_id: notification.id, type: notification.type },
        )
        .catch((error: unknown) =>
          this.logger.warn(
            `Push for removal ${record.id} failed: ${errorMessage(error)}`,
          ),
        );
    }
    this.logger.log(
      `Stripe account ${record.stripe_account_id} of seller ${record.seller_id} removed (${removal.status})`,
    );
    return removal;
  }

  private async payOutBalance(stripe: Stripe, record: StripeAccountRemoval) {
    const account = { stripeAccount: record.stripe_account_id };
    const payouts: RemovalPayout[] = [];
    const notes: string[] = [];

    // Payouts an earlier, interrupted attempt already created.
    const earlier = await stripe.payouts.list({ limit: 100 }, account);
    for (const payout of earlier.data) {
      if (
        payout.metadata?.removal_id === record.id &&
        !['failed', 'canceled'].includes(payout.status)
      ) {
        payouts.push({
          currency: payout.currency,
          amount_minor: payout.amount,
          payout_id: payout.id,
          status: payout.status,
          error: null,
        });
      }
    }

    const balance = await stripe.balance.retrieve({}, account);
    for (const funds of balance.available) {
      if (funds.amount < 0) {
        notes.push(
          `Negative ${funds.currency.toUpperCase()} balance (${funds.amount}) stays on the account`,
        );
      }
      if (funds.amount <= 0) continue;
      try {
        const payout = await stripe.payouts.create(
          {
            amount: funds.amount,
            currency: funds.currency,
            description: 'Balance payout: marketplace payment account changed',
            metadata: { removal_id: record.id, seller_id: record.seller_id },
          },
          {
            ...account,
            idempotencyKey: `stripe-removal-${record.id}-${record.attempts}-${funds.currency}`,
          },
        );
        payouts.push({
          currency: payout.currency,
          amount_minor: payout.amount,
          payout_id: payout.id,
          status: payout.status,
          error: null,
        });
      } catch (error) {
        if (isTransientStripeError(error)) throw error;
        payouts.push({
          currency: funds.currency,
          amount_minor: funds.amount,
          payout_id: null,
          status: 'failed',
          error: errorMessage(error),
        });
      }
    }

    const pending = balance.pending
      .filter((funds) => funds.amount > 0)
      .map((funds) => ({
        currency: funds.currency,
        amount_minor: funds.amount,
      }));

    // Funds still pending (and any late transfer) then reach the bank by
    // themselves instead of sitting on an account nobody manages any more.
    try {
      await stripe.accounts.update(record.stripe_account_id, {
        settings: { payouts: { schedule: { interval: 'daily' } } },
      });
    } catch (error) {
      if (isTransientStripeError(error)) throw error;
      notes.push(
        `Automatic payouts could not be enabled: ${errorMessage(error)}`,
      );
      if (pending.length) {
        payouts.push({
          currency: pending[0].currency,
          amount_minor: 0,
          payout_id: null,
          status: 'failed',
          error:
            'Pending funds will not be paid out automatically; retry once they are available',
        });
      }
    }
    return { payouts, pending, notes };
  }
}
