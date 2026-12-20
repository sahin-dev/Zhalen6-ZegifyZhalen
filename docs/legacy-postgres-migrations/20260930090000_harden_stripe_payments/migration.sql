ALTER TYPE "PaymentStatus" ADD VALUE 'REFUND_PENDING' BEFORE 'REFUNDED';

ALTER TABLE "payments" ADD COLUMN "provider_refund_id" TEXT;

CREATE UNIQUE INDEX "payments_provider_refund_id_key" ON "payments"("provider_refund_id");
