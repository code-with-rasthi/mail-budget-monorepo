-- DropIndex
DROP INDEX "domains_hostname_key";

-- AlterTable
ALTER TABLE "email_sends" ADD COLUMN     "complaint_count" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "failed_count" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "from_address" TEXT,
ADD COLUMN     "html" TEXT,
ADD COLUMN     "last_error" TEXT,
ADD COLUMN     "locked_until" TIMESTAMPTZ(3),
ADD COLUMN     "post_version_id" UUID,
ADD COLUMN     "reply_to" TEXT,
ADD COLUMN     "sent_count" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "email_deliveries" (
    "send_id" UUID NOT NULL,
    "subscriber_id" UUID NOT NULL,
    "message_id" TEXT,
    "error" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sent_at" TIMESTAMPTZ(3),

    CONSTRAINT "email_deliveries_pkey" PRIMARY KEY ("send_id","subscriber_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "email_deliveries_message_id_key" ON "email_deliveries"("message_id");

-- CreateIndex
CREATE INDEX "email_deliveries_subscriber_id_idx" ON "email_deliveries"("subscriber_id");

-- CreateIndex
CREATE UNIQUE INDEX "domains_hostname_purpose_key" ON "domains"("hostname", "purpose");

-- CreateIndex
CREATE INDEX "email_sends_status_locked_until_idx" ON "email_sends"("status", "locked_until");

-- AddForeignKey
ALTER TABLE "email_deliveries" ADD CONSTRAINT "email_deliveries_send_id_fkey" FOREIGN KEY ("send_id") REFERENCES "email_sends"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "email_deliveries" ADD CONSTRAINT "email_deliveries_subscriber_id_fkey" FOREIGN KEY ("subscriber_id") REFERENCES "subscribers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

