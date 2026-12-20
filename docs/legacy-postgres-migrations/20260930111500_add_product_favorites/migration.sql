CREATE TABLE "favorites" (
  "user_id" TEXT NOT NULL,
  "product_id" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "favorites_pkey" PRIMARY KEY ("user_id", "product_id")
);

CREATE INDEX "favorites_user_id_createdAt_idx" ON "favorites"("user_id", "createdAt");
CREATE INDEX "favorites_product_id_idx" ON "favorites"("product_id");

ALTER TABLE "favorites" ADD CONSTRAINT "favorites_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "favorites" ADD CONSTRAINT "favorites_product_id_fkey"
  FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;
