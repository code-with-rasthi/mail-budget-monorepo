-- CreateEnum
CREATE TYPE "AutomationBatchKind" AS ENUM ('BACKFILL_30D', 'MANUAL_ADD');

-- CreateEnum
CREATE TYPE "AutomationBatchStatus" AS ENUM ('PENDING', 'PROCESSING', 'COMPLETED', 'CANCELED', 'FAILED');

-- CreateEnum
CREATE TYPE "AutomationBatchMemberStatus" AS ENUM ('PENDING', 'ENROLLED', 'SKIPPED', 'FAILED');

-- CreateTable
CREATE TABLE "automation_batches" (
    "id" UUID NOT NULL,
    "publication_id" UUID NOT NULL,
    "automation_id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "generation_id" UUID NOT NULL,
    "generation" INTEGER NOT NULL,
    "actor_id" UUID NOT NULL,
    "kind" "AutomationBatchKind" NOT NULL,
    "required_permissions" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" "AutomationBatchStatus" NOT NULL DEFAULT 'PENDING',
    "lookback_start" TIMESTAMPTZ(3),
    "cutoff_at" TIMESTAMPTZ(3),
    "total_count" INTEGER NOT NULL DEFAULT 0,
    "replaced_queued_count" INTEGER NOT NULL DEFAULT 0,
    "pre_skipped" JSONB,
    "failure_summary" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMPTZ(3),

    CONSTRAINT "automation_batches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "automation_batch_members" (
    "batch_id" UUID NOT NULL,
    "publication_id" UUID NOT NULL,
    "subscriber_id" UUID NOT NULL,
    "consent_epoch" INTEGER NOT NULL,
    "status" "AutomationBatchMemberStatus" NOT NULL DEFAULT 'PENDING',
    "skip_reason" VARCHAR(64),

    CONSTRAINT "automation_batch_members_pkey" PRIMARY KEY ("batch_id","subscriber_id")
);

-- CreateIndex
CREATE INDEX "automation_batches_publication_id_automation_id_created_at_idx" ON "automation_batches"("publication_id", "automation_id", "created_at");

-- CreateIndex
CREATE INDEX "automation_batches_status_created_at_idx" ON "automation_batches"("status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "automation_batches_publication_id_automation_id_id_key" ON "automation_batches"("publication_id", "automation_id", "id");

-- CreateIndex
CREATE INDEX "automation_batch_members_publication_id_subscriber_id_idx" ON "automation_batch_members"("publication_id", "subscriber_id");

-- CreateIndex
CREATE INDEX "automation_batch_members_batch_id_status_idx" ON "automation_batch_members"("batch_id", "status");

-- AddForeignKey
ALTER TABLE "automation_batches" ADD CONSTRAINT "automation_batches_automation_fkey" FOREIGN KEY ("publication_id", "automation_id") REFERENCES "automations"("publication_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "automation_batches" ADD CONSTRAINT "automation_batches_version_fkey" FOREIGN KEY ("publication_id", "automation_id", "version_id") REFERENCES "automation_versions"("publication_id", "automation_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "automation_batches" ADD CONSTRAINT "automation_batches_generation_fkey" FOREIGN KEY ("publication_id", "automation_id", "generation_id") REFERENCES "automation_activation_generations"("publication_id", "automation_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "automation_batch_members" ADD CONSTRAINT "automation_batch_members_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "automation_batches"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "automation_batch_members" ADD CONSTRAINT "automation_batch_members_subscriber_fkey" FOREIGN KEY ("publication_id", "subscriber_id") REFERENCES "subscribers"("publication_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

