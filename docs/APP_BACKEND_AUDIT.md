# Zegify Flutter-to-backend audit

## Scope reviewed

The Flutter design at `D:\projects\app\zegify_zhalen_backup` contains buyer and seller flows for authentication, profiles, seller verification, brands, products, carts, checkout, order history/refunds, chat, notifications, promotion packages, policies, and support. The NestJS API in this repository is the backend implementation for those flows.

## Current Flutter integration status

- The client now uses one environment-driven base URL and a Dio client with JWT attachment, token refresh/retry, normalized API errors, and multipart upload support.
- Authentication, session restoration, password reset, buyer/seller profile editing, public catalog, live search/filtering, product details, seller product creation/editing/stock updates, buyer cart/checkout, order payment intents, order lists/history, seller order actions, notifications, conversations/messages, seller brands, promotions, support requests, and site policies call the backend.
- Product API responses now include the related brand, category, and safe seller display fields required by the existing detail screen.
- Order and promotion payment screens create server-owned PaymentIntents and present Stripe PaymentSheet. Card data is not submitted to this backend.
- Add-product now reads live categories/brands, uploads the normal product image, collects price in the form and the backend-required stock in a transient dialog, and submits `/products`.
- Buyer and seller product search now uses the backend `search` query with a short client debounce; product detail screens refresh from `/products/:id` before displaying current stock and relation data.
- Buyer order tabs load the complete `/orders/mine` result before grouping statuses, so accepted, approval-pending, cancelled, and rejected orders are not hidden.
- Checkout totals now come from `/orders/quote`, so the client no longer invents delivery fees or totals.
- Policy lookups are case-insensitive, and `Privacy`/`Terms` return a safe HTTP 200 placeholder when an administrator has not yet published database content.
- The existing layouts were retained; integration was added through controllers, repositories, route extras, dialogs, and existing callbacks.
- Product reviews are now persisted and restricted to buyers with a completed purchase. Product details and the review screen use real aggregate ratings instead of generated sample data.
- Seller product creation and editing now require an approved business profile, not only the `SELLER` role.
- Buyer-selected size is now preserved through product details, cart, checkout, and order history. Checkout uses a conditional stock decrement to prevent concurrent overselling.
- `device_preview_plus` is pinned to an SDK-compatible release and dependency resolution succeeds.
- Seller verification is fully connected: the existing form loads prior data, uploads new or replacement documents, preserves unchanged documents, and submits the business profile for review. The screen layout was retained.
- Products publish immediately after an approved seller creates them. Product proof upload remains available as supporting documentation, but there is no product approval queue.
- API logging no longer writes request/response payloads (including passwords, OTPs, access tokens, and refresh tokens), and release builds suppress application logs.

The seller-only cart, seller exclusive/featured screens, and alternate home-tab widgets remain legacy/dead routes with no navigation entry. They are not required by an active seller journey and were left visually untouched.

## Backend gaps found in the original code

- The project did not compile because brand/category services queried missing timestamp fields.
- There was no `/api/v1` global prefix even though the Flutter base URL includes it.
- CORS and upload serving were not configured.
- Auth lacked role-aware registration, refresh tokens, persistent reset codes, profile/account endpoints, and international phone support.
- Cart/order/product endpoints trusted client-provided user IDs, seller IDs, and prices. That allowed horizontal access and price manipulation.
- Order creation stored blank product snapshots and did not decrement stock or clear the cart atomically.
- Seller documents had no owner, URL, status, or relation. Business details did not exist.
- Seller-owned brands, promotion subscriptions, payments, refunds, chats, notifications, support requests, and uploads were missing.
- OTPs were stored only in process memory and were lost on restart.
- Site-policy and auth/profile route names did not match the client route constants.

## Implemented backend contract

All routes use the `/api/v1` prefix.

- Auth: `/auth/register`, `/auth/sign-in` (plus `/auth/signin`), `/auth/forget-password`, `/auth/verify-otp`, `/auth/reset-password`, `/auth/resend-reset-code`, `/auth/refresh-token`.
- Account: `/users/me`, `/users`, `/users/change-password`, `/users/me` delete, and `/auth/me` compatibility.
- Seller verification: seller profile submission/retrieval, an admin/checker pending queue, reviewer detail retrieval, and atomic approve/reject actions with seller notifications.
- Catalog: public categories/brands/products, case-insensitive product search and category/brand filters, seller-owned brands/products, product details, immediate publishing, and retained product proof documents.
- Cart: `/cart` and `/cart/items`; every operation is scoped to the JWT user.
- Orders: server-calculated checkout quote, atomic checkout, buyer/seller history, status handling, cancellation, refunds, admin listing/stats.
- Payments: Stripe PaymentIntents for orders/promotions and signed webhook processing.
- Promotions: exact Starter/Premium/Pro plans represented in the Flutter design, seller subscriptions, active promoted catalog.
- Chat: direct buyer/seller conversations, paginated messages, read state, message notifications.
- Notifications: list, unread count, read-one/read-all, admin creation.
- Support: user requests and admin responses/status.
- Uploads: authenticated 10 MB JPG/PNG/WebP/PDF upload endpoint and static URL serving.
- Policies: current plural routes plus case-insensitive `/site-policy/:type` client compatibility and an unpublished-content fallback.

Every active buyer/seller screen now has a matching backend route and client integration. Production-readiness gaps that require new domain flows (variants/SKUs, inventory reservations, shipping/tracking, structured addresses, marketplace payouts, taxes/coupons, and an admin application) are documented in `docs/ECOMMERCE_GAP_REPORT.md`.

## Required deployment configuration

Set `DATABASE_URL`, JWT/access and refresh secrets, SMTP variables, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, and `STRIPE_CURRENCY` (defaults to `usd`). Configure the Stripe webhook to POST to `/api/v1/payments/stripe/webhook` and subscribe it to `payment_intent.succeeded`, `payment_intent.payment_failed`, `payment_intent.canceled`, `refund.created`, `refund.updated`, and `refund.failed`. Set `CORS_ORIGIN` to comma-separated trusted origins and `DELIVERY_FEE` as needed.

The current local `.env` does not contain either Stripe variable, so payment-intent creation correctly returns `Stripe is not configured`. For test-mode payment verification, set a Stripe `sk_test_...` value as `STRIPE_SECRET_KEY`, set the webhook signing secret as `STRIPE_WEBHOOK_SECRET`, and restart the API. Do not commit either value.

Seller business details use the authenticated seller routes below:

- `GET /api/v1/sellers/me/business-profile`
- `PUT /api/v1/sellers/me/business-profile`

Admin, checker, and super-admin review uses:

- `GET /api/v1/sellers/pending`
- `GET /api/v1/sellers/:sellerId/business-profile`
- `PUT /api/v1/sellers/:sellerId/review` with `{"status":"APPROVED"}` or `{"status":"REJECTED","rejection_reason":"..."}`

The PUT body contains `business_name`, `category`, `registration_number`, optional `tax_number`, `business_email`, `business_phone`, `business_address`, `city`, `zip_code`, optional `website_url`, optional `description`, and optional `documents`. Each document has `type` (`BUSINESS_LICENSE`, `TAX_CERTIFICATE`, or `OWNER_ID`) and an absolute `file_url` returned by `POST /api/v1/uploads`.

Conversation-create, support-admin, and seller-review responses now select only public user fields; password hashes are never serialized by those relations.

Run the migration before starting the updated API:

```bash
pnpm prisma migrate deploy
pnpm prisma generate
pnpm run build
```

The migration has been applied to the configured local development database and Prisma reports it as current.

## Verification completed

- NestJS production build: passed.
- Backend Jest suites: 11 passed, 42 tests passed.
- Prisma validation/migration status: passed and up to date.
- Flutter/Dart analysis: passed with no issues.
- Flutter widget/model tests: 14 passed.
- Local API smoke test: seller retrieval and reviewer detail access passed; the seeded approved seller returned two verification documents.
- Android APK packaging is not source-blocked, but this workstation could not reserve enough RAM/pagefile for the Gradle JVM. Retry on a machine with more available virtual memory.

## Runtime configuration

Use `--dart-define=API_BASE_URL=https://your-api/api/v1` for a physical device or deployed API. Android emulators default to `http://10.0.2.2:3000/api/v1`.

Use `--dart-define=STRIPE_PUBLISHABLE_KEY=pk_...` to enable PaymentSheet. The backend also requires `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`; the webhook must target `/api/v1/payments/stripe/webhook`.

## Development seed data

Run `npm run seed` to idempotently create or refresh the development fixtures. The seed includes buyer, seller and admin accounts, an approved seller profile, categories, brands, published products with proof documents, cart items, a completed order/payment, an active promotion, chat messages, notifications, support, and published policy content.

All three seeded accounts use the password `Zegify123!`:

- `buyer@zegify.local`
- `seller@zegify.local`
- `admin@zegify.local`
