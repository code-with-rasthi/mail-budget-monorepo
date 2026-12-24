-- CreateEnum
CREATE TYPE "SegmentType" AS ENUM ('DYNAMIC', 'STATIC', 'MANUAL');

-- CreateEnum
CREATE TYPE "MembershipChangeType" AS ENUM ('JOINED', 'LEFT');

-- AlterTable
ALTER TABLE "subscribers"
    ADD COLUMN "acquisition_channel" TEXT,
    ADD COLUMN "city" TEXT,
    ADD COLUMN "country_code" VARCHAR(2),
    ADD COLUMN "region" TEXT,
    ADD CONSTRAINT "subscribers_country_code_check" CHECK ("country_code" ~ '^[A-Z]{2}$');

-- CreateTable
CREATE TABLE "segments" (
    "id" UUID NOT NULL,
    "publication_id" UUID NOT NULL,
    "system_key" TEXT,
    "name" VARCHAR(120) NOT NULL,
    "description" VARCHAR(1000) NOT NULL DEFAULT '',
    "type" "SegmentType" NOT NULL,
    "rules" JSONB,
    "version" INTEGER NOT NULL DEFAULT 1,
    "calculated_at" TIMESTAMPTZ(3),
    "recalculate_after" TIMESTAMPTZ(3),
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "segments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "segments_name_check" CHECK ("name" ~ '[^[:space:]]'),
    CONSTRAINT "segments_version_check" CHECK ("version" > 0),
    CONSTRAINT "segments_system_key_check" CHECK (
        "system_key" IS NULL OR ("type" = 'DYNAMIC' AND "system_key" ~ '[^[:space:]]')
    ),
    CONSTRAINT "segments_recalculate_after_check" CHECK (
        "type" = 'DYNAMIC' OR "recalculate_after" IS NULL
    ),
    -- Validate the rule container here. The evaluator owns individual fields and operators.
    -- IS TRUE rejects missing JSON keys, which would otherwise pass a CHECK as SQL NULL.
    CONSTRAINT "segments_rules_check" CHECK (
        CASE WHEN "type" = 'MANUAL' THEN "rules" IS NULL
        ELSE (
            "rules"->>'match' IN ('all', 'any', 'none')
            AND jsonb_typeof("rules"->'conditions') = 'array'
            AND jsonb_typeof("rules"->'groups') = 'array'
            AND ("rules"->'conditions' <> '[]'::jsonb OR "rules"->'groups' <> '[]'::jsonb)
        ) IS TRUE END
    )
);

-- CreateTable
CREATE TABLE "segment_members" (
    "publication_id" UUID NOT NULL,
    "segment_id" UUID NOT NULL,
    "subscriber_id" UUID NOT NULL,
    "joined_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "segment_members_pkey" PRIMARY KEY ("publication_id","segment_id","subscriber_id")
);

-- CreateTable
CREATE TABLE "segment_membership_changes" (
    "id" BIGSERIAL NOT NULL,
    "publication_id" UUID NOT NULL,
    "segment_id" UUID NOT NULL,
    "subscriber_id" UUID NOT NULL,
    "type" "MembershipChangeType" NOT NULL,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "segment_membership_changes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tags" (
    "id" UUID NOT NULL,
    "publication_id" UUID NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "tags_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "tags_name_check" CHECK ("name" ~ '[^[:space:]]')
);

-- CreateTable
CREATE TABLE "subscriber_tags" (
    "publication_id" UUID NOT NULL,
    "subscriber_id" UUID NOT NULL,
    "tag_id" UUID NOT NULL,
    "assigned_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "subscriber_tags_pkey" PRIMARY KEY ("publication_id","subscriber_id","tag_id")
);

-- CreateIndex
CREATE INDEX "segments_publication_id_created_at_idx" ON "segments"("publication_id", "created_at");

-- CreateIndex
CREATE INDEX "segments_type_recalculate_after_idx" ON "segments"("type", "recalculate_after");

-- CreateIndex
CREATE UNIQUE INDEX "segments_publication_id_id_key" ON "segments"("publication_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "segments_publication_id_system_key_key" ON "segments"("publication_id", "system_key");

-- Keep the display spelling. A user can save a copy with the same name as a preset.
CREATE UNIQUE INDEX "segments_publication_name_key"
    ON "segments" ("publication_id", lower(btrim("name"))) WHERE "system_key" IS NULL;
CREATE UNIQUE INDEX "tags_publication_name_key"
    ON "tags" ("publication_id", lower(btrim("name")));

-- CreateIndex
CREATE INDEX "segment_members_publication_id_subscriber_id_idx" ON "segment_members"("publication_id", "subscriber_id");

-- CreateIndex
CREATE INDEX "segment_membership_changes_publication_id_segment_id_occurr_idx" ON "segment_membership_changes"("publication_id", "segment_id", "occurred_at");

-- CreateIndex
CREATE INDEX "segment_membership_changes_publication_id_subscriber_id_idx" ON "segment_membership_changes"("publication_id", "subscriber_id");

-- CreateIndex
CREATE UNIQUE INDEX "tags_publication_id_id_key" ON "tags"("publication_id", "id");

-- CreateIndex
CREATE INDEX "subscriber_tags_publication_id_tag_id_subscriber_id_idx" ON "subscriber_tags"("publication_id", "tag_id", "subscriber_id");

-- CreateIndex
CREATE INDEX "subscribers_publication_id_country_code_idx" ON "subscribers"("publication_id", "country_code");

-- AddForeignKey
ALTER TABLE "segments" ADD CONSTRAINT "segments_publication_id_fkey" FOREIGN KEY ("publication_id") REFERENCES "publications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "segment_members" ADD CONSTRAINT "segment_members_publication_id_segment_id_fkey" FOREIGN KEY ("publication_id", "segment_id") REFERENCES "segments"("publication_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "segment_members" ADD CONSTRAINT "segment_members_publication_id_subscriber_id_fkey" FOREIGN KEY ("publication_id", "subscriber_id") REFERENCES "subscribers"("publication_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "segment_membership_changes" ADD CONSTRAINT "segment_membership_changes_publication_id_segment_id_fkey" FOREIGN KEY ("publication_id", "segment_id") REFERENCES "segments"("publication_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "segment_membership_changes" ADD CONSTRAINT "segment_membership_changes_publication_id_subscriber_id_fkey" FOREIGN KEY ("publication_id", "subscriber_id") REFERENCES "subscribers"("publication_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "tags" ADD CONSTRAINT "tags_publication_id_fkey" FOREIGN KEY ("publication_id") REFERENCES "publications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "subscriber_tags" ADD CONSTRAINT "subscriber_tags_publication_id_subscriber_id_fkey" FOREIGN KEY ("publication_id", "subscriber_id") REFERENCES "subscribers"("publication_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "subscriber_tags" ADD CONSTRAINT "subscriber_tags_publication_id_tag_id_fkey" FOREIGN KEY ("publication_id", "tag_id") REFERENCES "tags"("publication_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;
