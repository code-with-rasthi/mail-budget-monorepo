CREATE TYPE "EngagementSource" AS ENUM ('LIVE', 'SIMULATED');
CREATE TYPE "EngagementEventKind" AS ENUM (
  'DELIVERED', 'OPENED', 'CLICKED', 'VERIFIED_CLICKED', 'DEFERRED', 'BOUNCED', 'FAILED', 'COMPLAINED'
);

CREATE UNIQUE INDEX "subscribers_publication_id_id_key" ON "subscribers"("publication_id", "id");

CREATE TABLE "engagement_segments" (
  "id" UUID PRIMARY KEY,
  "publication_id" UUID NOT NULL REFERENCES "publications"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "name" TEXT NOT NULL,
  "source" "EngagementSource" NOT NULL,
  "definition" JSONB NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "created_by_id" UUID NOT NULL,
  "archived_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL
);

CREATE INDEX "engagement_segments_publication_id_archived_at_created_at_idx"
  ON "engagement_segments"("publication_id", "archived_at", "created_at");

CREATE TABLE "engagement_deliveries" (
  "id" UUID PRIMARY KEY,
  "publication_id" UUID NOT NULL,
  "subscriber_id" UUID NOT NULL,
  "source" "EngagementSource" NOT NULL,
  "campaign_key" TEXT NOT NULL,
  "provider_reference" TEXT,
  "sent_at" TIMESTAMPTZ(3) NOT NULL,
  "open_tracking" BOOLEAN NOT NULL,
  "click_tracking" BOOLEAN NOT NULL,
  "verified_tracking" BOOLEAN NOT NULL DEFAULT false,
  CONSTRAINT "engagement_deliveries_publication_id_subscriber_id_fkey"
    FOREIGN KEY ("publication_id", "subscriber_id") REFERENCES "subscribers"("publication_id", "id")
    ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "engagement_deliveries_provider_reference_key" ON "engagement_deliveries"("provider_reference");
CREATE UNIQUE INDEX "engagement_deliveries_publication_id_subscriber_id_source_c_key"
  ON "engagement_deliveries"("publication_id", "subscriber_id", "source", "campaign_key");
CREATE INDEX "engagement_deliveries_publication_id_source_sent_at_idx"
  ON "engagement_deliveries"("publication_id", "source", "sent_at");

CREATE TABLE "engagement_delivery_events" (
  "delivery_id" UUID NOT NULL REFERENCES "engagement_deliveries"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "event_key" TEXT NOT NULL,
  "kind" "EngagementEventKind" NOT NULL,
  "occurred_at" TIMESTAMPTZ(3) NOT NULL,
  PRIMARY KEY ("delivery_id", "event_key")
);
