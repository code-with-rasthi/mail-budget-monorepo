-- CreateEnum
CREATE TYPE "WelcomeEmailStatus" AS ENUM ('QUEUED', 'SENDING', 'SENT', 'FAILED', 'CANCELED');

-- CreateTable
CREATE TABLE "welcome_emails" (
    "subscriber_id" UUID NOT NULL,
    "publication_id" UUID NOT NULL,
    "status" "WelcomeEmailStatus" NOT NULL DEFAULT 'QUEUED',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "message_id" TEXT,
    "error" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sent_at" TIMESTAMPTZ(3),

    CONSTRAINT "welcome_emails_pkey" PRIMARY KEY ("subscriber_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "welcome_emails_message_id_key" ON "welcome_emails"("message_id");

-- CreateIndex
CREATE INDEX "welcome_emails_status_next_attempt_at_idx" ON "welcome_emails"("status", "next_attempt_at");

-- CreateIndex
CREATE INDEX "welcome_emails_publication_id_status_idx" ON "welcome_emails"("publication_id", "status");

-- AddForeignKey
ALTER TABLE "welcome_emails" ADD CONSTRAINT "welcome_emails_subscriber_id_fkey" FOREIGN KEY ("subscriber_id") REFERENCES "subscribers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "welcome_emails" ADD CONSTRAINT "welcome_emails_publication_id_fkey" FOREIGN KEY ("publication_id") REFERENCES "publications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

