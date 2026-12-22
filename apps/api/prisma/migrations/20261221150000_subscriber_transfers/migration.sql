ALTER TYPE "SubscriberStatus" ADD VALUE 'SUPPRESSED';

CREATE TABLE "subscriber_transfers" (
    "id" UUID NOT NULL,
    "publication_id" UUID NOT NULL,
    "actor_id" UUID NOT NULL,
    "format" TEXT NOT NULL,
    "operation" TEXT NOT NULL,
    "fingerprint" TEXT,
    "eligible_rows" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "result" JSONB,
    "expires_at" TIMESTAMPTZ(3),
    "completed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "subscriber_transfers_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "subscriber_transfers_publication_id_created_at_idx"
    ON "subscriber_transfers"("publication_id", "created_at");

ALTER TABLE "subscriber_transfers" ADD CONSTRAINT "subscriber_transfers_publication_id_fkey"
    FOREIGN KEY ("publication_id") REFERENCES "publications"("id") ON DELETE CASCADE ON UPDATE CASCADE;
