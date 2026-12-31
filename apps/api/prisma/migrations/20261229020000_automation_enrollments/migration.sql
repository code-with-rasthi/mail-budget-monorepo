-- CreateEnum
CREATE TYPE "AutomationEnrollmentStatus" AS ENUM ('RUNNING', 'COMPLETED', 'EXITED', 'REMOVED', 'FAILED');

-- CreateEnum
CREATE TYPE "AutomationEnrollmentEntryKind" AS ENUM ('SIGNAL', 'BACKFILL_30D', 'MANUAL_ADD');

-- CreateEnum
CREATE TYPE "AutomationStepExecutionState" AS ENUM ('WAITING', 'HELD', 'COMPLETED', 'CANCELED', 'FAILED');

-- AlterTable
ALTER TABLE "automation_signals" ADD COLUMN     "enrollment_id" UUID,
ADD COLUMN     "error" TEXT,
ADD COLUMN     "processed_at" TIMESTAMPTZ(3),
ADD COLUMN     "skip_reason" VARCHAR(64);

-- CreateTable
CREATE TABLE "automation_enrollments" (
    "id" UUID NOT NULL,
    "publication_id" UUID NOT NULL,
    "automation_id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "generation_id" UUID NOT NULL,
    "generation" INTEGER NOT NULL,
    "subscriber_id" UUID NOT NULL,
    "consent_epoch" INTEGER NOT NULL,
    "event_key" VARCHAR(200) NOT NULL,
    "entry_kind" "AutomationEnrollmentEntryKind" NOT NULL,
    "entry_source_id" UUID,
    "entered_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "current_step_id" VARCHAR(64),
    "next_run_at" TIMESTAMPTZ(3),
    "status" "AutomationEnrollmentStatus" NOT NULL DEFAULT 'RUNNING',
    "ended_at" TIMESTAMPTZ(3),
    "reason" VARCHAR(64),
    "hold_reason" VARCHAR(64),
    "held_at" TIMESTAMPTZ(3),
    "revision" INTEGER NOT NULL DEFAULT 1,
    "lease_token" UUID,
    "leased_until" TIMESTAMPTZ(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "automation_enrollments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "automation_step_executions" (
    "id" UUID NOT NULL,
    "publication_id" UUID NOT NULL,
    "automation_id" UUID NOT NULL,
    "enrollment_id" UUID NOT NULL,
    "step_id" VARCHAR(64) NOT NULL,
    "step_type" VARCHAR(20) NOT NULL,
    "resolved_version_id" UUID NOT NULL,
    "resolved_email_revision_id" UUID,
    "state" "AutomationStepExecutionState" NOT NULL,
    "started_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "due_at" TIMESTAMPTZ(3),
    "completed_at" TIMESTAMPTZ(3),
    "decision" VARCHAR(20),
    "metadata" JSONB,
    "failure_code" VARCHAR(64),
    "failure_message" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "automation_step_executions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "automation_enrollments_publication_id_automation_id_status__idx" ON "automation_enrollments"("publication_id", "automation_id", "status", "entered_at", "id");

-- CreateIndex
CREATE INDEX "automation_enrollments_publication_id_subscriber_id_status_idx" ON "automation_enrollments"("publication_id", "subscriber_id", "status");

-- CreateIndex
CREATE INDEX "automation_enrollments_publication_id_automation_id_generat_idx" ON "automation_enrollments"("publication_id", "automation_id", "generation_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "automation_enrollments_publication_id_automation_id_id_key" ON "automation_enrollments"("publication_id", "automation_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "automation_enrollments_automation_id_subscriber_id_event_ke_key" ON "automation_enrollments"("automation_id", "subscriber_id", "event_key");

-- CreateIndex
CREATE INDEX "automation_step_executions_publication_id_enrollment_id_idx" ON "automation_step_executions"("publication_id", "enrollment_id");

-- CreateIndex
CREATE INDEX "automation_step_executions_publication_id_automation_id_ste_idx" ON "automation_step_executions"("publication_id", "automation_id", "step_id", "state");

-- CreateIndex
CREATE UNIQUE INDEX "automation_step_executions_enrollment_id_step_id_key" ON "automation_step_executions"("enrollment_id", "step_id");

-- AddForeignKey
ALTER TABLE "automation_enrollments" ADD CONSTRAINT "automation_enrollments_publication_id_fkey" FOREIGN KEY ("publication_id") REFERENCES "publications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "automation_enrollments" ADD CONSTRAINT "automation_enrollments_automation_fkey" FOREIGN KEY ("publication_id", "automation_id") REFERENCES "automations"("publication_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "automation_enrollments" ADD CONSTRAINT "automation_enrollments_version_fkey" FOREIGN KEY ("publication_id", "automation_id", "version_id") REFERENCES "automation_versions"("publication_id", "automation_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "automation_enrollments" ADD CONSTRAINT "automation_enrollments_generation_fkey" FOREIGN KEY ("publication_id", "automation_id", "generation_id") REFERENCES "automation_activation_generations"("publication_id", "automation_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "automation_enrollments" ADD CONSTRAINT "automation_enrollments_subscriber_fkey" FOREIGN KEY ("publication_id", "subscriber_id") REFERENCES "subscribers"("publication_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "automation_step_executions" ADD CONSTRAINT "automation_step_executions_enrollment_fkey" FOREIGN KEY ("publication_id", "automation_id", "enrollment_id") REFERENCES "automation_enrollments"("publication_id", "automation_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- Enforce at most one RUNNING enrollment per (automation_id, subscriber_id) under the overlap policy.
CREATE UNIQUE INDEX "automation_enrollments_one_running_idx"
ON "automation_enrollments"("automation_id", "subscriber_id")
WHERE "status" = 'RUNNING'::"AutomationEnrollmentStatus";

-- Partial due-work indexes for execution claiming and per-publication fairness.
CREATE INDEX "automation_enrollments_running_due_idx"
ON "automation_enrollments"("next_run_at", "id")
WHERE "status" = 'RUNNING'::"AutomationEnrollmentStatus";

CREATE INDEX "automation_enrollments_pub_running_due_idx"
ON "automation_enrollments"("publication_id", "next_run_at", "id")
WHERE "status" = 'RUNNING'::"AutomationEnrollmentStatus";

-- Partial due-work index for signal admission with per-publication fairness.
CREATE INDEX "automation_signals_pending_pub_due_idx"
ON "automation_signals"("publication_id", "available_at", "id")
WHERE "status" = 'PENDING'::"AutomationSignalStatus";
