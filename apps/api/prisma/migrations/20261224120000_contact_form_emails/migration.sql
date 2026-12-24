-- CreateEnum
CREATE TYPE "FormReceiverBlock" AS ENUM ('BOUNCED', 'COMPLAINED');

-- CreateEnum
CREATE TYPE "FormEmailOutcome" AS ENUM ('QUEUED', 'OFF', 'NO_RECEIVERS', 'LIMITED');

-- CreateEnum
CREATE TYPE "FormNotificationStatus" AS ENUM ('QUEUED', 'SENDING', 'SENT', 'FAILED', 'CANCELED');

-- CreateTable
CREATE TABLE "form_email_settings" (
    "publication_id" UUID NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "include_owner" BOOLEAN NOT NULL DEFAULT true,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "form_email_settings_pkey" PRIMARY KEY ("publication_id")
);

-- CreateTable
CREATE TABLE "form_receivers" (
    "id" UUID NOT NULL,
    "publication_id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "user_id" UUID,
    "added_at" TIMESTAMPTZ(3),
    "removed_at" TIMESTAMPTZ(3),
    "confirmed_at" TIMESTAMPTZ(3),
    "stopped_at" TIMESTAMPTZ(3),
    "blocked_at" TIMESTAMPTZ(3),
    "blocked_reason" "FormReceiverBlock",

    CONSTRAINT "form_receivers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "form_receiver_confirmations" (
    "id" UUID NOT NULL,
    "publication_id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "user_id" UUID,
    "token_hash" TEXT,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "message_id" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "form_receiver_confirmations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "form_email_checks" (
    "submission_id" UUID NOT NULL,
    "outcome" "FormEmailOutcome" NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "form_email_checks_pkey" PRIMARY KEY ("submission_id")
);

-- CreateTable
CREATE TABLE "form_notifications" (
    "id" UUID NOT NULL,
    "publication_id" UUID NOT NULL,
    "submission_id" UUID,
    "email" TEXT NOT NULL,
    "status" "FormNotificationStatus" NOT NULL DEFAULT 'QUEUED',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "message_id" TEXT,
    "error" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sent_at" TIMESTAMPTZ(3),

    CONSTRAINT "form_notifications_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "form_receivers_email_idx" ON "form_receivers"("email");

-- CreateIndex
CREATE UNIQUE INDEX "form_receivers_publication_id_email_key" ON "form_receivers"("publication_id", "email");

-- CreateIndex
CREATE UNIQUE INDEX "form_receiver_confirmations_token_hash_key" ON "form_receiver_confirmations"("token_hash");

-- CreateIndex
CREATE UNIQUE INDEX "form_receiver_confirmations_message_id_key" ON "form_receiver_confirmations"("message_id");

-- CreateIndex
CREATE INDEX "form_receiver_confirmations_publication_id_created_at_idx" ON "form_receiver_confirmations"("publication_id", "created_at");

-- CreateIndex
CREATE INDEX "form_receiver_confirmations_email_created_at_idx" ON "form_receiver_confirmations"("email", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "form_notifications_message_id_key" ON "form_notifications"("message_id");

-- CreateIndex
CREATE INDEX "form_notifications_status_next_attempt_at_idx" ON "form_notifications"("status", "next_attempt_at");

-- CreateIndex
CREATE INDEX "form_notifications_publication_id_created_at_idx" ON "form_notifications"("publication_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "form_notifications_submission_id_email_key" ON "form_notifications"("submission_id", "email");

-- CreateIndex
CREATE INDEX "form_submissions_created_at_idx" ON "form_submissions"("created_at");

-- AddForeignKey
ALTER TABLE "form_email_settings" ADD CONSTRAINT "form_email_settings_publication_id_fkey" FOREIGN KEY ("publication_id") REFERENCES "publications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "form_receivers" ADD CONSTRAINT "form_receivers_publication_id_fkey" FOREIGN KEY ("publication_id") REFERENCES "publications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "form_receiver_confirmations" ADD CONSTRAINT "form_receiver_confirmations_publication_id_fkey" FOREIGN KEY ("publication_id") REFERENCES "publications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "form_email_checks" ADD CONSTRAINT "form_email_checks_submission_id_fkey" FOREIGN KEY ("submission_id") REFERENCES "form_submissions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "form_notifications" ADD CONSTRAINT "form_notifications_publication_id_fkey" FOREIGN KEY ("publication_id") REFERENCES "publications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "form_notifications" ADD CONSTRAINT "form_notifications_submission_id_fkey" FOREIGN KEY ("submission_id") REFERENCES "form_submissions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

