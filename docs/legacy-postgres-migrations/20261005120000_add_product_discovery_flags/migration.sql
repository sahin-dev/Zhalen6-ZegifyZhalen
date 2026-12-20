ALTER TABLE "products"
  ADD COLUMN "is_featured" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "is_exclusive" BOOLEAN NOT NULL DEFAULT false;

-- Backfill existing products so the old storefront data keeps appearing after
-- product-level seller discovery flags are introduced.
UPDATE "products" AS p
SET "is_exclusive" = true
FROM "promotion_products" AS pp
JOIN "promotion_subscriptions" AS ps
  ON ps."id" = pp."promotion_id"
WHERE p."id" = pp."product_id"
  AND p."is_published" = true
  AND ps."status" = 'ACTIVE'
  AND (ps."endsAt" IS NULL OR ps."endsAt" > NOW());

UPDATE "products" AS p
SET "is_featured" = true
WHERE p."is_published" = true
  AND (
    EXISTS (
      SELECT 1
      FROM "favorites" AS f
      WHERE f."product_id" = p."id"
    )
    OR EXISTS (
      SELECT 1
      FROM "order_items" AS oi
      JOIN "orders" AS o ON o."id" = oi."order_id"
      WHERE oi."product_id" = p."id"
        AND o."status" IN (
          'waiting_for_admin_approval',
          'approved',
          'completed'
        )
    )
    OR EXISTS (
      SELECT 1
      FROM "promotion_products" AS pp
      JOIN "promotion_subscriptions" AS ps
        ON ps."id" = pp."promotion_id"
      WHERE pp."product_id" = p."id"
        AND ps."status" = 'ACTIVE'
        AND (ps."endsAt" IS NULL OR ps."endsAt" > NOW())
    )
  );

CREATE INDEX "products_is_published_is_featured_idx"
  ON "products"("is_published", "is_featured");

CREATE INDEX "products_is_published_is_exclusive_idx"
  ON "products"("is_published", "is_exclusive");
