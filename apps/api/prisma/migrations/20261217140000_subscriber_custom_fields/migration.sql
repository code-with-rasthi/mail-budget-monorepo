CREATE TYPE "SubscriberCustomFieldType" AS ENUM ('MULTI_SELECT');

CREATE TABLE "subscriber_custom_fields" (
  "id" UUID NOT NULL,
  "publication_id" UUID NOT NULL,
  "key" TEXT NOT NULL,
  "label" TEXT NOT NULL,
  "type" "SubscriberCustomFieldType" NOT NULL,
  "options" JSONB NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "subscriber_custom_fields_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "subscriber_custom_fields_publication_id_key_key"
  ON "subscriber_custom_fields"("publication_id", "key");

ALTER TABLE "subscriber_custom_fields"
  ADD CONSTRAINT "subscriber_custom_fields_publication_id_fkey"
  FOREIGN KEY ("publication_id") REFERENCES "publications"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
