-- CreateTable
CREATE TABLE "automation_confirmations" (
    "id" UUID NOT NULL,
    "publication_id" UUID NOT NULL,
    "automation_id" UUID NOT NULL,
    "actor_id" UUID NOT NULL,
    "intent" VARCHAR(40) NOT NULL,
    "revision" INTEGER NOT NULL,
    "live_version_id" UUID,
    "welcome_enabled" BOOLEAN NOT NULL,
    "welcome_revision" INTEGER NOT NULL,
    "queued_count" INTEGER NOT NULL,
    "queued_digest" CHAR(64) NOT NULL,
    "eligible_count" INTEGER,
    "already_welcomed_count" INTEGER,
    "eligible_digest" CHAR(64),
    "lookback_start" TIMESTAMPTZ(3) NOT NULL,
    "checked_at" TIMESTAMPTZ(3) NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "automation_confirmations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "automation_confirmations_publication_id_automation_id_expir_idx" ON "automation_confirmations"("publication_id", "automation_id", "expires_at");

-- AddForeignKey
ALTER TABLE "automation_confirmations" ADD CONSTRAINT "automation_confirmations_publication_id_automation_id_fkey" FOREIGN KEY ("publication_id", "automation_id") REFERENCES "automations"("publication_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;
