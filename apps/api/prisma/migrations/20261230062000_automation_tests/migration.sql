-- CreateEnum
CREATE TYPE "AutomationTestTiming" AS ENUM ('NOW', 'REAL_WAITS');

-- CreateTable
CREATE TABLE "automation_test_runs" (
    "id" UUID NOT NULL,
    "publication_id" UUID NOT NULL,
    "automation_id" UUID NOT NULL,
    "requester_id" UUID NOT NULL,
    "timing" "AutomationTestTiming" NOT NULL,
    "next_attempt_at" TIMESTAMPTZ(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lease_token" UUID,
    "leased_until" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(3),

    CONSTRAINT "automation_test_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "automation_test_messages" (
    "id" UUID NOT NULL,
    "publication_id" UUID NOT NULL,
    "automation_id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "step_id" VARCHAR(64) NOT NULL,
    "email_revision_id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "own_address_at_request" BOOLEAN NOT NULL DEFAULT false,
    "due_at" TIMESTAMPTZ(3) NOT NULL,
    "state" "AutomationDeliveryState" NOT NULL DEFAULT 'QUEUED',
    "handover_token" UUID,
    "failure" VARCHAR(64),
    "sent_at" TIMESTAMPTZ(3),

    CONSTRAINT "automation_test_messages_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "automation_test_runs_scope_key" ON "automation_test_runs"("publication_id", "automation_id", "id");

-- CreateIndex
CREATE INDEX "automation_test_runs_publication_id_requester_id_idx" ON "automation_test_runs"("publication_id", "requester_id");

-- CreateIndex
CREATE INDEX "automation_test_runs_next_attempt_at_idx" ON "automation_test_runs"("next_attempt_at");

-- CreateIndex
CREATE INDEX "automation_test_runs_finished_at_idx" ON "automation_test_runs"("finished_at");

-- CreateIndex
CREATE INDEX "automation_test_messages_email_revision_id_idx" ON "automation_test_messages"("email_revision_id");

-- CreateIndex
CREATE UNIQUE INDEX "automation_test_messages_run_id_position_key" ON "automation_test_messages"("run_id", "position");

-- AddForeignKey
ALTER TABLE "automation_test_runs" ADD CONSTRAINT "automation_test_runs_automation_fkey" FOREIGN KEY ("publication_id", "automation_id") REFERENCES "automations"("publication_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "automation_test_runs" ADD CONSTRAINT "automation_test_runs_requester_fkey" FOREIGN KEY ("publication_id", "requester_id") REFERENCES "publication_members"("publication_id", "user_id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "automation_test_messages" ADD CONSTRAINT "automation_test_messages_run_fkey" FOREIGN KEY ("publication_id", "automation_id", "run_id") REFERENCES "automation_test_runs"("publication_id", "automation_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "automation_test_messages" ADD CONSTRAINT "automation_test_messages_revision_fkey" FOREIGN KEY ("publication_id", "automation_id", "step_id", "email_revision_id") REFERENCES "automation_email_revisions"("publication_id", "automation_id", "step_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;
