-- Product-level approval has been removed. All current and future products
-- publish immediately; this flag only supports later moderation/unpublishing.
ALTER TABLE "products"
  ADD COLUMN "is_published" BOOLEAN NOT NULL DEFAULT true;

UPDATE "products" SET "is_published" = true;

DROP INDEX IF EXISTS "products_is_published_createdAt_idx";
CREATE INDEX "products_is_published_createdAt_idx"
  ON "products"("is_published", "createdAt");
