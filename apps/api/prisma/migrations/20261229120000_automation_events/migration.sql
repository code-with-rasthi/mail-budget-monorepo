-- Opens and clicks of automation emails, and events that come before their message id.
-- CreateTable
CREATE TABLE "automation_clicks" (
    "id" UUID NOT NULL,
    "publication_id" UUID NOT NULL,
    "delivery_id" UUID NOT NULL,
    "url" TEXT NOT NULL,
    "link_key" VARCHAR(64) NOT NULL,
    "clicked_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "automation_clicks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "automation_observations" (
    "id" UUID NOT NULL,
    "publication_id" UUID NOT NULL,
    "delivery_id" UUID NOT NULL,
    "kind" "EmailEventType" NOT NULL,
    "link_key" VARCHAR(64) NOT NULL DEFAULT '',
    "occurred_at" TIMESTAMPTZ(3) NOT NULL,
    "received_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "automation_observations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "automation_unmatched_events" (
    "id" UUID NOT NULL,
    "publication_id" UUID NOT NULL,
    "delivery_id" UUID NOT NULL,
    "message_id" TEXT NOT NULL,
    "type" "EmailEventType",
    "url" TEXT,
    "sent_at" TIMESTAMPTZ(3) NOT NULL,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL,
    "received_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "automation_unmatched_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "automation_clicks_publication_id_delivery_id_idx" ON "automation_clicks"("publication_id", "delivery_id");

-- CreateIndex
CREATE UNIQUE INDEX "automation_clicks_delivery_id_link_key_key" ON "automation_clicks"("delivery_id", "link_key");

-- CreateIndex
CREATE INDEX "automation_observations_publication_id_delivery_id_idx" ON "automation_observations"("publication_id", "delivery_id");

-- CreateIndex
CREATE UNIQUE INDEX "automation_observations_delivery_id_kind_occurred_at_link_k_key" ON "automation_observations"("delivery_id", "kind", "occurred_at", "link_key");

-- CreateIndex
CREATE INDEX "automation_unmatched_events_publication_id_delivery_id_idx" ON "automation_unmatched_events"("publication_id", "delivery_id");

-- CreateIndex
CREATE INDEX "automation_unmatched_events_received_at_idx" ON "automation_unmatched_events"("received_at");

-- CreateIndex
CREATE UNIQUE INDEX "automation_deliveries_publication_id_id_key" ON "automation_deliveries"("publication_id", "id");

-- AddForeignKey
ALTER TABLE "automation_clicks" ADD CONSTRAINT "automation_clicks_delivery_fkey" FOREIGN KEY ("publication_id", "delivery_id") REFERENCES "automation_deliveries"("publication_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "automation_observations" ADD CONSTRAINT "automation_observations_delivery_fkey" FOREIGN KEY ("publication_id", "delivery_id") REFERENCES "automation_deliveries"("publication_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "automation_unmatched_events" ADD CONSTRAINT "automation_unmatched_events_delivery_fkey" FOREIGN KEY ("publication_id", "delivery_id") REFERENCES "automation_deliveries"("publication_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;


-- As mark_interrupted_tracking does for newsletters: once tracking is turned off, no open or
-- click of an email that already went out proves nothing. The sender locks the settings before an
-- email is SENDING, so none is missed. A queued one gets its flags then.
CREATE FUNCTION mark_interrupted_automation_tracking() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE automation_deliveries SET
    opens_incomplete = opens_incomplete OR (track_opens AND NOT NEW.track_opens),
    clicks_incomplete = clicks_incomplete OR (track_clicks AND NOT NEW.track_clicks)
  WHERE publication_id = NEW.publication_id
    AND state <> 'QUEUED'
    AND ((track_opens AND NOT NEW.track_opens AND NOT opens_incomplete)
      OR (track_clicks AND NOT NEW.track_clicks AND NOT clicks_incomplete));
  RETURN NULL;
END $$;

CREATE TRIGGER interrupted_automation_tracking AFTER INSERT OR UPDATE OF track_opens, track_clicks ON email_settings
  FOR EACH ROW WHEN (NOT NEW.track_opens OR NOT NEW.track_clicks)
  EXECUTE FUNCTION mark_interrupted_automation_tracking();
