ALTER TABLE "cart_items"
ADD COLUMN "selected_size" TEXT NOT NULL DEFAULT '';

ALTER TABLE "order_items"
ADD COLUMN "item_selected_size" TEXT;

DROP INDEX "cart_items_cart_id_product_id_key";

CREATE UNIQUE INDEX "cart_items_cart_id_product_id_selected_size_key"
ON "cart_items"("cart_id", "product_id", "selected_size");
