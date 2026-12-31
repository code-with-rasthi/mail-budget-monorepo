-- CreateEnum
CREATE TYPE "AutomationDeliveryState" AS ENUM ('QUEUED', 'SENDING', 'ACCEPTED', 'FAILED', 'CANCELED', 'UNKNOWN');

-- CreateTable
CREATE TABLE "automation_deliveries" (
    "id" UUID NOT NULL,
    "publication_id" UUID NOT NULL,
    "automation_id" UUID NOT NULL,
    "step_id" VARCHAR(64) NOT NULL,
    "execution_id" UUID NOT NULL,
    "subscriber_id" UUID NOT NULL,
    "email_revision_id" UUID,
    "state" "AutomationDeliveryState" NOT NULL DEFAULT 'QUEUED',
    "next_attempt_at" TIMESTAMPTZ(3) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lease_token" UUID,
    "leased_until" TIMESTAMPTZ(3),
    "claimed_at" TIMESTAMPTZ(3),
    "message_id" TEXT,
    "accepted_at" TIMESTAMPTZ(3),
    "error" TEXT,
    "track_opens" BOOLEAN NOT NULL DEFAULT false,
    "track_clicks" BOOLEAN NOT NULL DEFAULT false,
    "delivered_at" TIMESTAMPTZ(3),
    "opened_at" TIMESTAMPTZ(3),
    "last_opened_at" TIMESTAMPTZ(3),
    "clicked_at" TIMESTAMPTZ(3),
    "bounced_at" TIMESTAMPTZ(3),
    "complained_at" TIMESTAMPTZ(3),
    "opens_incomplete" BOOLEAN NOT NULL DEFAULT false,
    "clicks_incomplete" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "automation_deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "automation_deliveries_execution_id_key" ON "automation_deliveries"("execution_id");

-- CreateIndex
CREATE UNIQUE INDEX "automation_deliveries_message_id_key" ON "automation_deliveries"("message_id");

-- CreateIndex
CREATE INDEX "automation_deliveries_publication_id_automation_id_step_id__idx" ON "automation_deliveries"("publication_id", "automation_id", "step_id", "accepted_at");

-- CreateIndex
CREATE INDEX "automation_deliveries_publication_id_subscriber_id_accepted_idx" ON "automation_deliveries"("publication_id", "subscriber_id", "accepted_at");

-- AddForeignKey
ALTER TABLE "automation_deliveries" ADD CONSTRAINT "automation_deliveries_execution_id_fkey" FOREIGN KEY ("execution_id") REFERENCES "automation_step_executions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "automation_deliveries" ADD CONSTRAINT "automation_deliveries_subscriber_fkey" FOREIGN KEY ("publication_id", "subscriber_id") REFERENCES "subscribers"("publication_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- Emails to send, taking turns between publications.
CREATE INDEX "automation_deliveries_queued_idx"
ON "automation_deliveries"("publication_id", "next_attempt_at", "id")
WHERE "state" = 'QUEUED'::"AutomationDeliveryState";

-- Emails whose worker died while sending.
CREATE INDEX "automation_deliveries_sending_idx"
ON "automation_deliveries"("leased_until")
WHERE "state" = 'SENDING'::"AutomationDeliveryState";
