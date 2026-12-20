# Zegify ecommerce gap and improvement report

Audit date: 2026-10-01

Projects reviewed:

- NestJS API: `C:\Users\sahinS\projects\ongoing\zhalen6`
- Flutter buyer/seller app: `D:\projects\app\zegify_zhalen_backup`

## Executive summary

The project already covers the main marketplace journey: buyer and seller accounts, seller verification, immediately published products with supporting proof uploads, catalog discovery, favorites, cart, Stripe checkout, order history, refunds, chat, notifications, promotions, support, and policies. The app is no longer a UI-only prototype for these flows; the active screens use the backend.

The most visible fake storefront feature was reviews. The review screen generated names, ratings, counts, photos, and comments locally and accepted reviews without saving them. This audit replaced that flow with verified-purchase reviews in Prisma, NestJS, and Flutter. Product responses now expose real rating aggregates, and the product details screen no longer invents ratings from a product ID.

The audit also found and fixed a permission defect in the central business rule: having the `SELLER` role was enough to create or edit products. Product management requires an `APPROVED` business profile. Products then publish immediately, while proof documents remain attached as supporting records.

The platform is suitable for continued development and controlled testing, but the P0/P1 items below should be completed before treating it as a production marketplace.

## Capability matrix

| Area | Current status | Notes |
| --- | --- | --- |
| Buyer/seller registration and sign-in | Implemented | JWT access/refresh flow and role-aware registration exist. |
| Seller verification | Implemented | Seller submission, documents, reviewer queue, approve/reject, and notification exist. |
| Verified-seller product gate | Implemented in this audit | Unapproved sellers can no longer create or edit products. |
| Product/category/brand catalog | Implemented | Public auto-published catalog, search, category/brand filters, proof documents, reporting, and seller CRUD exist. |
| Cart and quote | Implemented with limitations | Server owns prices and totals; checkout currently supports only one seller. |
| Stripe order payments | Implemented | Server-created PaymentIntents and signed webhook reconciliation exist. |
| Orders and refunds | Implemented with limitations | Status/history/cancel and whole-order refund requests exist. |
| Favorites | Implemented | Persisted buyer favorites and screen integration exist. |
| Reviews and ratings | Implemented in this audit | Persisted, paginated, verified-purchase-only reviews and live rating breakdown exist. |
| Seller promotions | Implemented | Packages, product selection, Stripe payment, and promoted catalog exist. |
| Buyer/seller chat | Implemented | Conversations, paginated messages, and read state exist. |
| Notifications | Implemented | Listing and read state exist; delivery is currently polling/API based. |
| Support and policy content | Implemented | Tickets and published Privacy/Terms content exist. |
| Product variants/SKUs | Partially implemented | Buyers now select a size and cart/order snapshots preserve it. Per-SKU stock, color/options, price, and media still require a full variant model. |
| Shipping and tracking | Missing | No shipment, carrier, tracking number, delivery estimate, or structured fulfillment events. |
| Tax and discount engine | Missing | Only a flat environment delivery fee is calculated. |
| Marketplace payouts | Missing | Stripe charges exist, but seller balance, commission, payout, dispute, and reconciliation ledgers do not. |
| Admin application | Missing from reviewed app | Admin/checker APIs exist, but the reviewed Flutter app contains buyer/seller navigation only. |

## Changes completed in this audit

### Backend

- Added `ProductReview` with one review per buyer/product, 1-5 database validation, optional image URLs, author relation, and cascade behavior.
- Added denormalized `average_rating` and `review_count` product fields for efficient catalog/detail responses; values are recalculated transactionally on review create, update, and delete.
- Added public paginated review listing with rating breakdown.
- Added buyer eligibility checking and enforced a completed purchase before review creation.
- Added create, update-own, and delete-own review endpoints.
- Added an approved-business-profile check before seller product creation or update.
- Added a migration and backend service tests.

New routes:

- `GET /api/v1/products/:productId/reviews`
- `GET /api/v1/products/:productId/reviews/eligibility`
- `POST /api/v1/products/:productId/reviews`
- `PATCH /api/v1/products/:productId/reviews/mine`
- `DELETE /api/v1/products/:productId/reviews/mine`

### Flutter app

- Kept the existing feature folder conventions by adding review `model`, `data`, and `controller` layers under the buyer product feature.
- Replaced generated review samples with API data, loading/error/empty states, pull-to-refresh, rating breakdown, filters, and real relative timestamps.
- Removed the reviewer-name input; author identity now comes from the authenticated account.
- Disabled review submission unless the backend confirms a completed purchase and no existing review.
- Replaced product-detail pseudo-random rating/count values with backend aggregates.
- Added a seller-navigation guard that checks live verification status and sends pending/rejected/unsubmitted sellers to the existing verification screen instead of the add-product form.
- Retained the existing route, responsive helpers, shared button, typography extensions, and `AppColors`. No theme or palette values changed.

### Purchase-size and stock-safety phase

- Added `selected_size` to cart items and `item_selected_size` to immutable order snapshots.
- Changed cart uniqueness to product plus selected size, allowing the same product in different sizes without merging the lines.
- Added case-insensitive backend size validation against the seller's configured sizes, with a backward-compatible first-size default for existing quick-add actions.
- Added size-selection chips to product details and carried the selection through Add to Cart, Buy Now, checkout review, cart display, and order history.
- Replaced the checkout stock decrement with a conditional `stock >= requested quantity` update inside the transaction. If another checkout wins the final stock concurrently, the losing transaction rolls back its order and stock changes instead of overselling.
- Added backend tests for size identity/validation and concurrent sell-out behavior, plus Flutter model coverage for selected-size snapshots.

### Moderation and client-hardening follow-up

- Made the published product catalog public and removed product-level approve/reject actions.
- Added an authenticated seller-owned product detail route so pending products remain manageable without exposing them publicly.
- Preserved Nest HTTP authorization and not-found exceptions in product, brand, and category services instead of wrapping them as HTTP 500 errors.
- Removed sensitive request/response payloads from Flutter API logs, disabled application logging in release builds, and resolved all Flutter analyzer findings.

## Remaining production gaps

### P0 — data and money correctness

1. **Inventory reservation lifecycle**

   Concurrent overselling is now prevented with a conditional stock decrement. Checkout still decrements stock and clears the cart before Stripe succeeds, so an abandoned PaymentIntent can hold stock indefinitely unless the buyer explicitly cancels.

   Recommended design: introduce inventory reservations with expiry, perform a conditional stock update, release expired/failed reservations from a scheduled worker, and finalize the reservation only from the successful payment webhook.

2. **Money uses floating-point columns**

   Product prices, totals, payment amounts, and promotion prices use `Float`. Binary floating point can create rounding errors in financial calculations.

   Recommended design: store minor currency units as integers or use Prisma/PostgreSQL decimal columns with an explicit rounding policy.

3. **Full product variants are not modeled**

   The buyer-selected size is now retained through cart and order history, but `sizes` remains one text field. Stock is product-wide and there is no color, per-SKU pricing, media, barcode, or per-variant availability.

   Recommended design: `ProductVariant`/SKU rows with option values, price override, image, barcode/SKU, and independent stock; require `variant_id` in cart/order items and add a selector to product details.

4. **Marketplace settlement is absent**

   Buyers can pay, but there is no commission calculation, seller payable balance, payout schedule, transfer status, dispute reserve, or reconciliation report.

   Recommended design: immutable ledger entries plus Stripe Connect (or the selected marketplace payment provider), with webhook-driven transfer and payout reconciliation.

### P1 — standard commerce operations

5. **Multi-seller checkout**

   The current API rejects carts containing products from multiple sellers. A marketplace should create a parent checkout with seller-specific child orders, delivery costs, status, cancellation, and payout allocation.

6. **Shipping and fulfillment**

   There are no shipping methods, warehouse/origin data, carrier integrations, tracking numbers, shipment records, delivery estimates, or delivered confirmation. The order status set mixes payment/admin/fulfillment concerns.

7. **Structured addresses**

   Checkout uses one free-text address. Add saved addresses with recipient, phone, address lines, city/state/postal/country, default selection, validation, and immutable order snapshots.

8. **Tax, discounts, and coupons**

   Add tax jurisdiction/rate handling, coupon validity and usage limits, seller/platform discounts, promotion allocation, and quote line-item explanations. All calculations must remain server-owned.

9. **Returns are whole-order only**

   Add per-line quantities, return reasons/evidence, approval windows, return shipment/RMA state, received inspection, partial refund amounts, and stock disposition.

10. **Admin/checker user interface**

    The APIs support seller and product review, refund handling, policies, and support, but the reviewed Flutter project has no operational admin/checker screens. A separate protected admin application is preferable to exposing these roles in the customer app.

### P1 — security and reliability

11. **Email verification is incomplete**

    `email_verified` and an email-verification purpose exist in the schema, but registration does not complete a verification flow or restrict sensitive actions until verified.

12. **Authentication hardening**

    Add rate limiting for sign-in/OTP/reset endpoints, OTP attempt limits, refresh-token rotation with server-side revocation, logout-all-sessions, stronger password policy, and security-event audit records.

13. **Upload hardening**

    MIME and size checks exist, but uploads are local and public. Production should use object storage, random private keys, content-signature validation/malware scanning, signed URLs for seller documents, and retention/deletion policies.

14. **Background jobs and event delivery**

    Add a durable queue/outbox for emails, notifications, inventory expiry, promotion expiry, and payment follow-up. In-process work is not sufficient across restarts and multiple API instances.

### P2 — experience and growth

15. Improve search with price range, rating, availability, sorting, typo tolerance, and recent/popular queries.
16. Add seller storefronts, policies, vacation/availability settings, product draft/publish lifecycle, and rejection reasons visible in the app.
17. Add buyer reorder, recently viewed items, optional wish-list collections, and transactional email/push preferences.
18. Add seller analytics for conversion, revenue, refunds, inventory warnings, and promotion performance.
19. Add accessibility and localization review, including semantic labels, scalable text validation, currency/locale formatting, and translated strings.
20. Add OpenAPI documentation, health/readiness endpoints, structured logs, error monitoring, metrics, and end-to-end API tests.

## Recommended implementation order

1. Inventory reservation, integer/decimal money, and SKU variants.
2. Structured addresses plus shipping/fulfillment and child orders for multi-seller checkout.
3. Seller settlement ledger and payout provider integration.
4. Tax/discount engine and line-item returns.
5. Admin/checker application and operational audit logs.
6. Authentication/upload hardening and durable background jobs.
7. Search, analytics, accessibility, localization, and growth features.

## Verification performed

- Prisma schema validation: passed.
- Prisma client generation: passed.
- NestJS build: passed.
- Backend Jest: 11 suites, 42 tests passed.
- Flutter analyzer: passed with no issues.
- Flutter tests: 14 passed.
- Local API smoke test: public review summary and authenticated completed-purchase eligibility passed.
- Reversible local API smoke test: selected size was returned from cart and the temporary cart item was removed.
- Prisma migration deploy/status: applied successfully; configured development database is current.

## Deployment action

Apply the new review migration before deploying the API:

```bash
pnpm prisma migrate deploy
pnpm prisma generate
pnpm run build
```
