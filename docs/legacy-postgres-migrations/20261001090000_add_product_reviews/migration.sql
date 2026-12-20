ALTER TABLE "products"
ADD COLUMN "average_rating" DOUBLE PRECISION NOT NULL DEFAULT 0,
ADD COLUMN "review_count" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "product_reviews" (
    "id" TEXT NOT NULL,
    "product_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "rating" INTEGER NOT NULL,
    "comment" TEXT NOT NULL,
    "image_urls" TEXT[] NOT NULL,
    "is_verified_purchase" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "product_reviews_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "product_reviews_rating_check" CHECK ("rating" BETWEEN 1 AND 5)
);

CREATE UNIQUE INDEX "product_reviews_product_id_user_id_key"
ON "product_reviews"("product_id", "user_id");
CREATE INDEX "product_reviews_product_id_rating_createdAt_idx"
ON "product_reviews"("product_id", "rating", "createdAt");
CREATE INDEX "product_reviews_user_id_createdAt_idx"
ON "product_reviews"("user_id", "createdAt");

ALTER TABLE "product_reviews"
ADD CONSTRAINT "product_reviews_product_id_fkey"
FOREIGN KEY ("product_id") REFERENCES "products"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "product_reviews"
ADD CONSTRAINT "product_reviews_user_id_fkey"
FOREIGN KEY ("user_id") REFERENCES "users"("id")
ON DELETE CASCADE ON UPDATE CASCADE;
