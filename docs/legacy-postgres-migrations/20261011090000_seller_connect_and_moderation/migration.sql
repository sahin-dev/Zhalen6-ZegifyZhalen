ALTER TABLE "users" ADD COLUMN "suspended_until" TIMESTAMP(3);
ALTER TABLE "users" ADD COLUMN "stripe_account_id" TEXT;
CREATE UNIQUE INDEX "users_stripe_account_id_key" ON "users"("stripe_account_id");
ALTER TABLE "account_deletion_requests" ADD COLUMN "verifiedAt" TIMESTAMP(3);
