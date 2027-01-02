-- What someone saw before adding readers by hand: the source, and a digest of who would enter.
CREATE TABLE "automation_reader_selections" (
    "id" UUID NOT NULL,
    "publication_id" UUID NOT NULL,
    "automation_id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "actor_id" UUID NOT NULL,
    "subscriber_id" UUID,
    "segment_id" UUID,
    "digest" CHAR(64) NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "automation_reader_selections_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "automation_reader_selections_publication_id_automation_id_idx" ON "automation_reader_selections"("publication_id", "automation_id");

-- CreateIndex
CREATE INDEX "automation_reader_selections_publication_id_subscriber_id_idx" ON "automation_reader_selections"("publication_id", "subscriber_id");

-- CreateIndex
CREATE INDEX "automation_reader_selections_publication_id_segment_id_idx" ON "automation_reader_selections"("publication_id", "segment_id");

-- AddForeignKey
ALTER TABLE "automation_reader_selections" ADD CONSTRAINT "automation_reader_selections_automation_fkey" FOREIGN KEY ("publication_id", "automation_id") REFERENCES "automations"("publication_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "automation_reader_selections" ADD CONSTRAINT "automation_reader_selections_subscriber_fkey" FOREIGN KEY ("publication_id", "subscriber_id") REFERENCES "subscribers"("publication_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "automation_reader_selections" ADD CONSTRAINT "automation_reader_selections_segment_fkey" FOREIGN KEY ("publication_id", "segment_id") REFERENCES "segments"("publication_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

