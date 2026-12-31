-- CreateEnum
CREATE TYPE "AutomationSignalStatus" AS ENUM ('PENDING', 'ADMITTED', 'SKIPPED', 'FAILED');

-- AlterTable
ALTER TABLE "automations" ADD COLUMN     "drain_mode" VARCHAR(20),
ADD COLUMN     "last_activated_at" TIMESTAMPTZ(3),
ADD COLUMN     "live_version_id" UUID,
ADD COLUMN     "off_reason" VARCHAR(64);

-- AlterTable
ALTER TABLE "subscribers" ADD COLUMN     "automation_consent_epoch" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "automation_versions" (
    "id" UUID NOT NULL,
    "publication_id" UUID NOT NULL,
    "automation_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "schema_version" INTEGER NOT NULL,
    "source_revision" INTEGER NOT NULL,
    "graph" JSONB NOT NULL,
    "email_revision_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "trigger_type" VARCHAR(40) NOT NULL,
    "trigger_resource_id" UUID,
    "activation_metadata" JSONB,
    "published_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "automation_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "automation_activation_generations" (
    "id" UUID NOT NULL,
    "publication_id" UUID NOT NULL,
    "automation_id" UUID NOT NULL,
    "generation" INTEGER NOT NULL,
    "version_id" UUID NOT NULL,
    "trigger_type" VARCHAR(40) NOT NULL,
    "trigger_resource_id" UUID,
    "opened_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closed_at" TIMESTAMPTZ(3),
    "draining" BOOLEAN NOT NULL DEFAULT false,
    "canceled" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "automation_activation_generations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "automation_signals" (
    "id" UUID NOT NULL,
    "publication_id" UUID NOT NULL,
    "automation_id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "generation_id" UUID NOT NULL,
    "generation" INTEGER NOT NULL,
    "source_kind" VARCHAR(40) NOT NULL,
    "event_key" VARCHAR(200) NOT NULL,
    "subscriber_id" UUID NOT NULL,
    "consent_epoch" INTEGER NOT NULL,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL,
    "context" JSONB,
    "status" "AutomationSignalStatus" NOT NULL DEFAULT 'PENDING',
    "available_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lease_token" UUID,
    "leased_until" TIMESTAMPTZ(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "automation_signals_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "automation_versions_publication_id_trigger_type_trigger_res_idx" ON "automation_versions"("publication_id", "trigger_type", "trigger_resource_id");

-- CreateIndex
CREATE UNIQUE INDEX "automation_versions_publication_id_automation_id_id_key" ON "automation_versions"("publication_id", "automation_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "automation_versions_automation_id_number_key" ON "automation_versions"("automation_id", "number");

-- CreateIndex
CREATE INDEX "automation_activation_generations_publication_id_trigger_ty_idx" ON "automation_activation_generations"("publication_id", "trigger_type", "trigger_resource_id", "closed_at");

-- CreateIndex
CREATE UNIQUE INDEX "automation_activation_generations_publication_id_automation_key" ON "automation_activation_generations"("publication_id", "automation_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "automation_activation_generations_automation_id_generation_key" ON "automation_activation_generations"("automation_id", "generation");

-- CreateIndex
CREATE UNIQUE INDEX "automation_activation_generations_one_open_idx" ON "automation_activation_generations"("automation_id") WHERE "closed_at" IS NULL;

-- CreateIndex
CREATE INDEX "automation_activation_generations_open_trigger_idx" ON "automation_activation_generations"("publication_id", "trigger_type", "trigger_resource_id") WHERE "closed_at" IS NULL AND NOT "canceled";

-- CreateIndex
CREATE INDEX "automation_signals_status_available_at_id_idx" ON "automation_signals"("status", "available_at", "id");

-- CreateIndex
CREATE INDEX "automation_signals_publication_id_subscriber_id_idx" ON "automation_signals"("publication_id", "subscriber_id");

-- CreateIndex
CREATE INDEX "automation_signals_publication_id_automation_id_generation__idx" ON "automation_signals"("publication_id", "automation_id", "generation_id");

-- CreateIndex
CREATE UNIQUE INDEX "automation_signals_publication_id_event_key_automation_id_key" ON "automation_signals"("publication_id", "event_key", "automation_id");

-- CreateIndex
CREATE UNIQUE INDEX "automations_publication_id_id_live_version_id_key" ON "automations"("publication_id", "id", "live_version_id");

-- AddForeignKey
ALTER TABLE "automations" ADD CONSTRAINT "automations_live_version_fkey" FOREIGN KEY ("publication_id", "id", "live_version_id") REFERENCES "automation_versions"("publication_id", "automation_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "automation_versions" ADD CONSTRAINT "automation_versions_publication_id_automation_id_fkey" FOREIGN KEY ("publication_id", "automation_id") REFERENCES "automations"("publication_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "automation_activation_generations" ADD CONSTRAINT "automation_generations_automation_fkey" FOREIGN KEY ("publication_id", "automation_id") REFERENCES "automations"("publication_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "automation_activation_generations" ADD CONSTRAINT "automation_generations_version_fkey" FOREIGN KEY ("publication_id", "automation_id", "version_id") REFERENCES "automation_versions"("publication_id", "automation_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "automation_signals" ADD CONSTRAINT "automation_signals_automation_fkey" FOREIGN KEY ("publication_id", "automation_id") REFERENCES "automations"("publication_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "automation_signals" ADD CONSTRAINT "automation_signals_version_fkey" FOREIGN KEY ("publication_id", "automation_id", "version_id") REFERENCES "automation_versions"("publication_id", "automation_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "automation_signals" ADD CONSTRAINT "automation_signals_generation_fkey" FOREIGN KEY ("publication_id", "automation_id", "generation_id") REFERENCES "automation_activation_generations"("publication_id", "automation_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "automation_signals" ADD CONSTRAINT "automation_signals_subscriber_fkey" FOREIGN KEY ("publication_id", "subscriber_id") REFERENCES "subscribers"("publication_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- A published automation version never changes. Rows may still be deleted with their
-- automation or publication, and the publisher may be cleared.
CREATE FUNCTION refuse_automation_version_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'A published automation version can''t be changed'
    USING ERRCODE = '23514';
END;
$$;

CREATE TRIGGER refuse_automation_version_change
BEFORE UPDATE ON "automation_versions"
FOR EACH ROW WHEN (
  (to_jsonb(NEW) - 'published_by_id') IS DISTINCT FROM (to_jsonb(OLD) - 'published_by_id')
  OR (NEW.published_by_id IS NOT NULL AND NEW.published_by_id IS DISTINCT FROM OLD.published_by_id)
)
EXECUTE FUNCTION refuse_automation_version_change();

-- Increment automation_consent_epoch on every transition away from ACTIVE, including raw
-- SQL and bulk paths. Reactivation or later updates never decrement or restore it.
CREATE FUNCTION maintain_subscriber_automation_consent_epoch() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'ACTIVE'::"SubscriberStatus" AND NEW.status <> 'ACTIVE'::"SubscriberStatus" THEN
    NEW.automation_consent_epoch := GREATEST(OLD.automation_consent_epoch, NEW.automation_consent_epoch) + 1;
  ELSIF NEW.automation_consent_epoch < OLD.automation_consent_epoch THEN
    NEW.automation_consent_epoch := OLD.automation_consent_epoch;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER maintain_subscriber_automation_consent_epoch
BEFORE UPDATE ON "subscribers"
FOR EACH ROW WHEN (
  OLD.status IS DISTINCT FROM NEW.status
  OR NEW.automation_consent_epoch IS DISTINCT FROM OLD.automation_consent_epoch
)
EXECUTE FUNCTION maintain_subscriber_automation_consent_epoch();
