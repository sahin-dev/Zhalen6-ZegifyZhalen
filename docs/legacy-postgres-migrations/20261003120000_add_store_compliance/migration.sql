-- Store-policy compliance: explicit terms consent, account deletion requests,
-- user blocking, and report queues for user-generated content.
ALTER TABLE "users" ADD COLUMN "terms_accepted_at" TIMESTAMP(3);
UPDATE "users" SET "terms_accepted_at" = "createdAt" WHERE "terms_accepted_at" IS NULL;

CREATE TYPE "ModerationTargetType" AS ENUM ('USER', 'MESSAGE', 'REVIEW', 'PRODUCT');
CREATE TYPE "ModerationReportStatus" AS ENUM ('OPEN', 'REVIEWING', 'ACTIONED', 'DISMISSED');
CREATE TYPE "AccountDeletionRequestStatus" AS ENUM ('PENDING', 'COMPLETED', 'REJECTED');

CREATE TABLE "account_deletion_requests" (
  "id" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "status" "AccountDeletionRequestStatus" NOT NULL DEFAULT 'PENDING',
  "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completedAt" TIMESTAMP(3),
  CONSTRAINT "account_deletion_requests_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "user_blocks" (
  "blocker_id" TEXT NOT NULL,
  "blocked_id" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "user_blocks_pkey" PRIMARY KEY ("blocker_id", "blocked_id")
);

CREATE TABLE "moderation_reports" (
  "id" TEXT NOT NULL,
  "reporter_id" TEXT NOT NULL,
  "target_type" "ModerationTargetType" NOT NULL,
  "target_id" TEXT NOT NULL,
  "reported_user_id" TEXT,
  "reason" TEXT NOT NULL,
  "details" TEXT,
  "status" "ModerationReportStatus" NOT NULL DEFAULT 'OPEN',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "moderation_reports_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "account_deletion_requests_email_status_idx" ON "account_deletion_requests"("email", "status");
CREATE INDEX "user_blocks_blocked_id_idx" ON "user_blocks"("blocked_id");
CREATE INDEX "moderation_reports_reporter_id_createdAt_idx" ON "moderation_reports"("reporter_id", "createdAt");
CREATE INDEX "moderation_reports_target_type_target_id_idx" ON "moderation_reports"("target_type", "target_id");
CREATE INDEX "moderation_reports_reported_user_id_status_idx" ON "moderation_reports"("reported_user_id", "status");

ALTER TABLE "user_blocks" ADD CONSTRAINT "user_blocks_blocker_id_fkey" FOREIGN KEY ("blocker_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "user_blocks" ADD CONSTRAINT "user_blocks_blocked_id_fkey" FOREIGN KEY ("blocked_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "moderation_reports" ADD CONSTRAINT "moderation_reports_reporter_id_fkey" FOREIGN KEY ("reporter_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
