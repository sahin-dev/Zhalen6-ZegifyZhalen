CREATE TYPE "SellerTransferStatus" AS ENUM ('PENDING', 'TRANSFERRED', 'REVERSAL_PENDING', 'REVERSED');

CREATE TABLE "seller_transfers" (
    "id" TEXT NOT NULL,
    "order_id" TEXT NOT NULL,
    "seller_id" TEXT NOT NULL,
    "stripe_account_id" TEXT NOT NULL,
    "charge_id" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "subtotal_minor" INTEGER NOT NULL,
    "processing_fee_minor" INTEGER NOT NULL,
    "amount_minor" INTEGER NOT NULL,
    "status" "SellerTransferStatus" NOT NULL DEFAULT 'PENDING',
    "transfer_id" TEXT,
    "reversal_id" TEXT,
    "last_error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "seller_transfers_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "seller_transfers_order_id_key" ON "seller_transfers"("order_id");
CREATE UNIQUE INDEX "seller_transfers_transfer_id_key" ON "seller_transfers"("transfer_id");
CREATE UNIQUE INDEX "seller_transfers_reversal_id_key" ON "seller_transfers"("reversal_id");
CREATE INDEX "seller_transfers_status_updatedAt_idx" ON "seller_transfers"("status", "updatedAt");
ALTER TABLE "seller_transfers" ADD CONSTRAINT "seller_transfers_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
