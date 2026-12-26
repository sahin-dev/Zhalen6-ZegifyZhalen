# Stripe platform configuration

Admins manage the marketplace's Stripe account from the dashboard
(**Settings → Stripe**). This page explains how it works and what to do when the
platform Stripe account changes.

## Concepts

- **Stripe config**: one Stripe platform account: secret key, webhook signing
  secret, publishable key and currency. Exactly one config is **ACTIVE**. New
  payments and seller onboarding use it.
- **Retired config**: a config that was replaced. It is kept on purpose,
  because only its key can refund older payments, send transfers for orders
  paid under it, reverse those transfers and reach the sellers' old connected
  accounts.
- **Environment config** (`id = "env"`): mirrors `STRIPE_SECRET_KEY` and
  `STRIPE_WEBHOOK_SECRET`. Existing deployments keep working without any setup.
- Every payment, seller transfer, seller (`users.stripe_config_id`) and
  account removal records the config it belongs to. A missing value means
  `env`.

Secrets added in the dashboard are encrypted with AES-256-GCM using
`STRIPE_CONFIG_ENCRYPTION_KEY` and never returned by the API. The API returns
only a hint such as `sk_live_••••wxyz`.

## Switching to a new Stripe account

1. In the new Stripe account, create a webhook endpoint for
   `https://<api>/api/v1/payments/stripe/webhook` with the events shown in the
   dashboard. Keep the old account's webhook: refunds of older payments still
   arrive there. The endpoint accepts events signed by any configured platform.
2. Dashboard → **Add configuration**: secret key, publishable key, webhook
   secret and currency. The key is verified with Stripe.
3. **Activate** it. The previous config becomes RETIRED. Sellers onboarded
   under the old platform are now **stale**: they cannot receive transfers on
   the new platform, and product management asks them to reconnect.
4. **Remove stale accounts** (bulk action, runs in the background), or let
   each seller reconnect from the app, which runs the same removal for them.

Activating a config for the **same** Stripe account (for example, moving the
`.env` key into the dashboard) moves the existing records to it. No seller
goes stale.

To rotate a key of the same account, edit the config's secret key. The new key
must belong to the same Stripe account.

## What removing a connected account does

For each account, using its own platform's key:

1. Pays the full **available** balance to the seller's default bank account,
   one payout per currency (`metadata.removal_id` identifies it).
2. Switches the account to **automatic daily payouts**, so funds that are
   still pending, and transfers of older orders that complete later, reach
   the bank without manual work.
3. Unlinks the account from the seller and notifies them to reconnect.

The Stripe account is **not deleted**. Stripe only allows deleting a live
Express account once its balance is zero. The removal record also keeps it as
the transfer destination for orders that were paid under the old platform.

A failed payout (no bank account, payouts disabled, revoked key) never blocks
the unlink. The removal is marked `PAYOUT_FAILED` and can be retried from the
dashboard. Temporary Stripe errors are retried automatically, and queued
removals resume after a restart.

## API (ADMIN, SUPER_ADMIN)

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/admin/stripe/overview` | active config, counts, webhook URL |
| GET/POST | `/admin/stripe/configs` | create needs `current_password` |
| PATCH | `/admin/stripe/configs/:id` | key/webhook/currency changes need `current_password` |
| POST | `/admin/stripe/configs/:id/test` | verifies the stored key |
| POST | `/admin/stripe/configs/:id/activate` | `{ current_password }` |
| DELETE | `/admin/stripe/configs/:id` | only never-activated configs |
| GET | `/admin/stripe/connected-accounts?status=all\|current\|stale&search=` | |
| POST | `/admin/stripe/connected-accounts/remove` | `{ scope: "stale"\|"all", current_password, reason? }` |
| POST | `/admin/stripe/connected-accounts/:sellerId/remove` | `{ reason? }` |
| GET | `/admin/stripe/removals?status=&batch_id=` | |
| POST | `/admin/stripe/removals/:id/retry` | |

Public: `GET /payments/stripe/config` returns `{ enabled, publishable_key,
currency, livemode }`. Payment intent responses now include
`publishable_key`. **The mobile apps must read the publishable key from the
API instead of hard-coding it**, or payments fail after a platform change.

`GET /sellers/me/stripe` now also returns `requires_reconnect`.
