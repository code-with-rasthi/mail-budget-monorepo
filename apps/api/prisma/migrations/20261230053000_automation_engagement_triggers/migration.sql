-- Engagement triggers (5c): opens and clicks for LINK_CLICKED, FREE_OPEN_THRESHOLD and QUIET, since
-- when opens and consent have been uninterrupted, and watermarks and leases for daily scans.

-- AlterTable
ALTER TABLE "subscribers" ADD COLUMN "automation_consent_since" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "email_settings" ADD COLUMN "opens_tracked_since" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "automation_engagements" (
    "id" UUID NOT NULL,
    "publication_id" UUID NOT NULL,
    "subscriber_id" UUID NOT NULL,
    "source_kind" VARCHAR(16) NOT NULL,
    "source_id" UUID NOT NULL,
    "message_id" TEXT NOT NULL,
    "kind" "EmailEventType" NOT NULL,
    "link_key" VARCHAR(64) NOT NULL,
    "consent_epoch" INTEGER NOT NULL,
    "reader_free" BOOLEAN NOT NULL,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL,
    "last_occurred_at" TIMESTAMPTZ(3) NOT NULL,
    "next_attempt_at" TIMESTAMPTZ(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "automation_engagements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "email_event_reading" (
    "id" INTEGER NOT NULL,
    "empty_at" TIMESTAMPTZ(3) NOT NULL,
    "complete_since" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "email_event_reading_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "automation_trigger_scans" (
    "generation_id" UUID NOT NULL,
    "publication_id" UUID NOT NULL,
    "automation_id" UUID NOT NULL,
    "trigger_type" VARCHAR(40) NOT NULL,
    "watermark_date" VARCHAR(10),
    "active_date" VARCHAR(10),
    "cursor_subscriber_id" UUID,
    "time_zone" TEXT,
    "lease_token" UUID,
    "leased_until" TIMESTAMPTZ(3),
    "next_run_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "automation_trigger_scans_pkey" PRIMARY KEY ("generation_id")
);

-- CreateIndex
CREATE INDEX "automation_engagements_next_attempt_at_publication_id_idx" ON "automation_engagements"("next_attempt_at", "publication_id");

-- CreateIndex
CREATE UNIQUE INDEX "automation_engagements_subscriber_id_kind_message_id_link_k_key" ON "automation_engagements"("subscriber_id", "kind", "message_id", "link_key", "consent_epoch");

-- CreateIndex
CREATE INDEX "automation_trigger_scans_next_run_at_leased_until_idx" ON "automation_trigger_scans"("next_run_at", "leased_until");

-- CreateIndex
CREATE INDEX "automation_trigger_scans_publication_id_trigger_type_idx" ON "automation_trigger_scans"("publication_id", "trigger_type");

-- AddForeignKey
ALTER TABLE "automation_engagements" ADD CONSTRAINT "automation_engagements_subscriber_fkey" FOREIGN KEY ("publication_id", "subscriber_id") REFERENCES "subscribers"("publication_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "automation_trigger_scans" ADD CONSTRAINT "automation_trigger_scans_generation_fkey" FOREIGN KEY ("publication_id", "automation_id", "generation_id") REFERENCES "automation_activation_generations"("publication_id", "automation_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- When a publication turned open tracking on again. Null: it was never off.
CREATE FUNCTION note_opens_tracked_since() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.opens_tracked_since := now();
  RETURN NEW;
END $$;

CREATE TRIGGER note_opens_tracked_since
  BEFORE UPDATE OF track_opens ON email_settings
  FOR EACH ROW WHEN (NEW.track_opens AND NOT OLD.track_opens)
  EXECUTE FUNCTION note_opens_tracked_since();

-- When a reader last became active again, on every path. Null: active since they were added.
CREATE FUNCTION note_automation_consent_since() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.automation_consent_since := now();
  RETURN NEW;
END $$;

CREATE TRIGGER note_automation_consent_since
  BEFORE UPDATE OF status ON subscribers
  FOR EACH ROW WHEN (NEW.status = 'ACTIVE'::"SubscriberStatus" AND OLD.status <> 'ACTIVE'::"SubscriberStatus")
  EXECUTE FUNCTION note_automation_consent_since();
