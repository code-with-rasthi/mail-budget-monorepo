-- Engagement triggers (5c): free-open threshold tracking, publication open-tracking epoch,
-- and persisted watermarks/leases for QUIET and SPECIAL_DATE scans.

-- CreateTable
CREATE TABLE "automation_free_opens" (
    "publication_id" UUID NOT NULL,
    "subscriber_id" UUID NOT NULL,
    "source_kind" VARCHAR(16) NOT NULL,
    "delivery_key" UUID NOT NULL,
    "opened_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "automation_free_opens_pkey" PRIMARY KEY ("publication_id","subscriber_id","source_kind","delivery_key")
);

-- CreateTable
CREATE TABLE "automation_publication_tracking" (
    "publication_id" UUID NOT NULL,
    "open_tracking_epoch" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "automation_publication_tracking_pkey" PRIMARY KEY ("publication_id")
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
    "last_open_tracking_epoch" INTEGER NOT NULL DEFAULT 0,
    "observable_since" TIMESTAMPTZ(3),
    "lease_token" UUID,
    "leased_until" TIMESTAMPTZ(3),
    "next_run_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "automation_trigger_scans_pkey" PRIMARY KEY ("generation_id")
);

-- CreateIndex
CREATE INDEX "automation_free_opens_publication_id_subscriber_id_opened_a_idx" ON "automation_free_opens"("publication_id", "subscriber_id", "opened_at");

-- CreateIndex
CREATE INDEX "automation_trigger_scans_next_run_at_leased_until_idx" ON "automation_trigger_scans"("next_run_at", "leased_until");

-- CreateIndex
CREATE INDEX "automation_trigger_scans_publication_id_trigger_type_idx" ON "automation_trigger_scans"("publication_id", "trigger_type");

-- AddForeignKey
ALTER TABLE "automation_free_opens" ADD CONSTRAINT "automation_free_opens_subscriber_fkey" FOREIGN KEY ("publication_id", "subscriber_id") REFERENCES "subscribers"("publication_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "automation_publication_tracking" ADD CONSTRAINT "automation_publication_tracking_publication_id_fkey" FOREIGN KEY ("publication_id") REFERENCES "publications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "automation_trigger_scans" ADD CONSTRAINT "automation_trigger_scans_generation_fkey" FOREIGN KEY ("publication_id", "automation_id", "generation_id") REFERENCES "automation_activation_generations"("publication_id", "automation_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- Bump open_tracking_epoch whenever a publication inserts or switches track_opens to false,
-- without relying on wall-clock timestamps so QUIET scans remain deterministic with injected clocks.
CREATE FUNCTION bump_automation_open_tracking_epoch() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (TG_OP = 'INSERT' AND NOT NEW.track_opens)
     OR (TG_OP = 'UPDATE' AND OLD.track_opens AND NOT NEW.track_opens) THEN
    INSERT INTO automation_publication_tracking (publication_id, open_tracking_epoch, updated_at)
    VALUES (NEW.publication_id, 1, CURRENT_TIMESTAMP)
    ON CONFLICT (publication_id) DO UPDATE
    SET open_tracking_epoch = automation_publication_tracking.open_tracking_epoch + 1,
        updated_at = CURRENT_TIMESTAMP;
  END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER automation_open_tracking_epoch
  AFTER INSERT OR UPDATE OF track_opens ON email_settings
  FOR EACH ROW
  EXECUTE FUNCTION bump_automation_open_tracking_epoch();
