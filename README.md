# Zegify API

NestJS + Prisma (MongoDB) backend for the Zegify buyer/seller Flutter application. See the [Flutter-to-backend audit and implementation notes](docs/APP_BACKEND_AUDIT.md), the [API handoff](docs/API_HANDOFF.md) and [realtime messaging, notifications and Firebase push](docs/REALTIME_AND_PUSH.md).

## Requirements

- Node.js 20.11+ and pnpm
- MongoDB **replica set** (MongoDB Atlas works out of the box). Orders, payments and reviews use multi-document transactions, which standalone `mongod` does not support.

## Setup

```bash
pnpm install
cp .env.example .env          # set DATABASE_URL (mongodb+srv://.../<database>) and secrets
pnpm db:generate              # generate the Prisma client into generated/prisma
pnpm db:sync                  # create collections + indexes in MongoDB
pnpm seed                     # optional: demo catalogue and accounts
pnpm start:dev
```

`pnpm seed` creates 8 categories (with logos), 8 brands, 30 products across two sellers, orders in every status, reviews, a promotion, a conversation and the site policies. All demo accounts use the password `Zegify123!`: `buyer@`, `buyer2@`, `seller@`, `seller2@` and `admin@zegify.local`. **Do not run it against production.** For production, create a real administrator with `pnpm seed:admin` (reads `ADMIN_SEED_*` from the environment).

## Database (MongoDB) notes

- Schema files live in `prisma/*.prisma`. After changing them run `pnpm db:generate && pnpm db:sync`.
- **Use `pnpm db:sync`, not `prisma db push`.** MongoDB treats a missing value in a unique index as `null`, so unique indexes on optional fields (`payments.order_id`, `users.stripe_account_id`, ...) must be *partial* indexes. Prisma cannot declare those, so [prisma/db-sync.ts](prisma/db-sync.ts) creates every index from the schema itself. It is idempotent and safe to run on every deploy.
- Prisma's MongoDB connector does not store omitted optional fields, and `where: { field: null }` does not match missing fields. [src/prisma/mongo-null-defaults.ts](src/prisma/mongo-null-defaults.ts) writes explicit `null`s on every create so SQL-style null filters keep working. Always go through `PrismaService` (or `withMongoNullDefaults`) when writing data.
- IDs are string UUIDs stored in `_id`; `_id` is immutable, so never pass `id` inside an `update` payload.
- Prisma is pinned to 6.19.x: Prisma 7 does not support MongoDB yet.
- The PostgreSQL migration history is kept for reference in `docs/legacy-postgres-migrations/`.

## Scripts

| Command | Purpose |
| --- | --- |
| `pnpm start:dev` | Watch mode |
| `pnpm build` / `pnpm start:prod` | Generate client, compile, run `dist/src/main` |
| `pnpm db:generate` | Generate the Prisma client |
| `pnpm db:sync` | Create MongoDB collections and indexes |
| `pnpm seed` / `pnpm seed:admin` | Demo data / production admin account |
| `pnpm test` | Unit tests |
| `pnpm lint` | ESLint + Prettier |

## Category logos

Admins (`ADMIN`, `SUPER_ADMIN`) can attach a logo image (JPEG, PNG or WebP, max 2 MB; file content is checked, not just the extension):

| Request | Body |
| --- | --- |
| `POST /api/v1/categories` | JSON, or `multipart/form-data` with `title`, optional `icon` and optional `logo` file |
| `PUT /api/v1/categories/:id` | JSON, or multipart; a `logo` file replaces the current logo |
| `POST /api/v1/categories/:id/logo` | multipart with required `logo` file |
| `DELETE /api/v1/categories/:id/logo` | removes the logo |

Category responses include `logo_url` alongside `icon` (a Material icon name or image URL). Replaced or removed logos are deleted from disk. Deleting a category that still has products returns `409`.

## Support requests

- Public support form: `GET /support/request` (no account required).
- Form submissions are rate limited to five per IP per minute and stored as support tickets with the requester's email.
- Admins can review tickets through `GET /api/v1/support` and reply/update status with `PATCH /api/v1/support/:id`. A saved admin response is emailed to the requester's address when SMTP is configured.
- SMTP uses `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, and `SMTP_PASSWORD`.

## Production

- Build the container with the included `Dockerfile`; it runs as a non-root user and has a health check.
- Run `pnpm db:sync` once per release, before starting the new version.
- Required configuration (startup fails without it when `NODE_ENV=production`): `DATABASE_URL`, `JWT_SECRET` and `JWT_REFRESH_SECRET` (32+ chars, different), `APP_PUBLIC_URL` (https), `SUPPORT_EMAIL`, `CORS_ORIGIN`, and Firebase Admin credentials.
- Behind a load balancer set `TRUST_PROXY` (e.g. `1`) so rate limiting sees real client IPs.
- Health checks: `GET /api/v1/health` (readiness, pings MongoDB, 503 when down) and `GET /api/v1/health/live` (liveness).
- Built in: Helmet security headers, gzip compression, 1 MB JSON body limit, per-IP rate limiting (`RATE_LIMIT_PER_MINUTE`, stricter `AUTH_RATE_LIMIT_PER_MINUTE` on `/auth/*`; webhooks are exempt), graceful shutdown, and Prisma errors mapped to 404/409 instead of 500.
- Uploads are stored on local disk under `uploads/`. With more than one instance, mount shared storage at `/app/uploads` or move uploads to object storage (S3, GCS, Cloudinary).
