# Zegify seller orders, top deals, and favorites API handoff

Base URL: `http://10.10.28.200:3000/api/v1`

All routes below require `Authorization: Bearer <access_token>`.

## Seller orders

`GET /orders/mine?page=1&limit=100`

Allowed role: `SELLER` or `BUYER`. For a seller, the response contains only orders with at least one item owned by the authenticated seller. The response is `{ data, meta }` and each order has one of:

- `pending`
- `accepted`
- `on_the_way`
- `cancelled`
- `waiting_for_admin_approval`
- `approved`
- `rejected`
- `completed`

Sellers only receive orders whose payment succeeded (plus legacy orders that already progressed); abandoned unpaid checkouts are never listed. Paid orders stay `pending` until the seller accepts them. `PATCH /orders/:id/status` enforces transitions: a seller may move `pending` → `accepted` (paid orders only), `accepted` → `on_the_way`, and `on_the_way` → `completed`; invalid moves return 400 and a concurrent change returns 409. Unpaid orders are cancelled and restocked after `ORDER_PAYMENT_TIMEOUT_MINUTES` (default 30).

The seller response includes safe buyer fields in `user`. A deterministic example covering every status is in `docs/mock-responses/seller-orders.json`.

The previous HTTP 500 was caused by the application selecting a new payment column before its database migration had been deployed. `prisma migrate deploy` has now applied the required migrations.

## Seller top deals

`GET /sellers/me/top-deals?page=1&limit=5`

Allowed role: `SELLER`. Results rank the seller's products by accumulated order value (`item_unit_price * quantity`) from highest to lowest, then use units sold as the tie-breaker. Only `accepted`, `on_the_way`, `waiting_for_admin_approval`, `approved`, and `completed` orders count. The seller home uses `page=1&limit=5`; the View All screen paginates the same endpoint. See `docs/mock-responses/top-deals.json`.

## Buyer favorites

- `GET /favorites?page=1&limit=10` - list the current buyer's favorite products.
- `POST /favorites/:productId` - add a published product; safe to call more than once.
- `DELETE /favorites/:productId` - remove a product; safe when already removed.

Allowed role: `BUYER`. Favorite records are always scoped to the user ID from the JWT. See `docs/mock-responses/favorites.json`.

## Flutter/Dio integration

```dart
Future<Map<String, dynamic>> getSellerOrders() =>
    dio.get('/orders/mine', queryParameters: {'page': 1, 'limit': 100})
        .then((r) => Map<String, dynamic>.from(r.data));

Future<Map<String, dynamic>> getTopDeals({int limit = 5}) =>
    dio.get('/sellers/me/top-deals', queryParameters: {'page': 1, 'limit': limit})
        .then((r) => Map<String, dynamic>.from(r.data));

Future<Map<String, dynamic>> getFavorites() =>
    dio.get('/favorites').then((r) => Map<String, dynamic>.from(r.data));

Future<Map<String, dynamic>> addFavorite(String productId) =>
    dio.post('/favorites/$productId')
        .then((r) => Map<String, dynamic>.from(r.data));

Future<void> removeFavorite(String productId) async {
  await dio.delete('/favorites/$productId');
}
```

The Dio authentication interceptor must attach the seller or buyer access token. Refresh the local favorite state from `GET /favorites` after login, update it optimistically for add/remove, and roll back the optimistic update if the request fails.

## Development fixtures

The database is MongoDB. Run `pnpm db:generate`, `pnpm db:sync` and `pnpm seed`. The stable accounts (password `Zegify123!`) are:

- Sellers: `seller@zegify.local`, `seller2@zegify.local`
- Buyers: `buyer@zegify.local`, `buyer2@zegify.local`
- Admin: `admin@zegify.local`

The seed creates seller-visible orders covering all eight statuses and two buyer favorites.

## Buyer refunds and password reset

- `POST /orders/:id/refund` with `{ "reason": "..." }` - buyer only, for a `completed` order with a succeeded payment. A second request returns 409. Buyers can cancel a paid order while it is still `pending`; the payment is refunded automatically.
- `POST /auth/reset-password` now requires `{ "email", "otp", "new_password", "confirm_password" }`. `otp` must be the code previously accepted by `/auth/verify-otp`; the code is single-use. `/auth/verify-otp` invalidates a code after 5 wrong attempts.

## Admin dashboard

All dashboard routes use the `/api/v1` prefix and require a bearer access token.

- `GET /dashboard/summary` - `ADMIN` and `SUPER_ADMIN`; returns buyer, seller, active promoted-product, category, and order counts, plus successful payment revenue in the configured `STRIPE_CURRENCY`.
- `GET /dashboard/growth?year=2026` - `ADMIN` and `SUPER_ADMIN`; returns monthly buyer, seller, and successful-payment aggregates for the selected year. `year` is optional and defaults to the current year.
- `GET /orders?page=1&limit=5&status=pending` - existing admin order listing, now including safe buyer ID/name/email fields for the dashboard table.
- `GET /dashboard/review-stats` and `GET /sellers/pending` - `CHECKER`, `ADMIN`, and `SUPER_ADMIN`; support seller application review dashboards. Review actions use `PUT /sellers/:sellerId/review` with `{"status":"APPROVED"}` or `{"status":"REJECTED","rejection_reason":"..."}`.

The dashboard client reads the API root from `VITE_API_BASE_URL`; it defaults to `http://localhost:3000/api/v1` for local backend development.
