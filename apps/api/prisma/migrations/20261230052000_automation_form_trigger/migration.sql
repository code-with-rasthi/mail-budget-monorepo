-- CreateEnum
CREATE TYPE "AutomationFormEventStatus" AS ENUM ('PENDING', 'PROCESSED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "AutomationFormProofStatus" AS ENUM ('QUEUED', 'SENDING', 'SENT', 'CONSUMED', 'INVALIDATED', 'FAILED');

-- CreateEnum
CREATE TYPE "AutomationFormThrottleKind" AS ENUM ('IP_EVENT', 'PUB_NOTICE', 'ADDR_NOTICE', 'ADDR_SENT');

-- AlterTable
ALTER TABLE "automations" ADD COLUMN     "last_form_id" UUID,
ADD COLUMN     "last_form_name" VARCHAR(120);

-- CreateTable
CREATE TABLE "automation_form_events" (
    "id" UUID NOT NULL,
    "publication_id" UUID NOT NULL,
    "form_id" UUID NOT NULL,
    "form_version_id" UUID NOT NULL,
    "submission_id" UUID,
    "email_hash" BYTEA,
    "ip_hash" VARCHAR(64),
    "targets" JSONB NOT NULL,
    "subscriber_id" UUID,
    "consent_epoch" INTEGER,
    "status" "AutomationFormEventStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "submitted_at" TIMESTAMPTZ(3) NOT NULL,
    "processed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "automation_form_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "automation_form_proofs" (
    "id" UUID NOT NULL,
    "publication_id" UUID NOT NULL,
    "form_id" UUID NOT NULL,
    "form_version_id" UUID NOT NULL,
    "submission_id" UUID NOT NULL,
    "subscriber_id" UUID NOT NULL,
    "consent_epoch" INTEGER NOT NULL,
    "email_hash" BYTEA NOT NULL,
    "ip_hash" VARCHAR(64),
    "submitted_at" TIMESTAMPTZ(3) NOT NULL,
    "purpose" VARCHAR(40) NOT NULL DEFAULT 'FORM_AUTOMATION_CONFIRM',
    "status" "AutomationFormProofStatus" NOT NULL DEFAULT 'QUEUED',
    "token_hash" CHAR(64),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "claimed_at" TIMESTAMPTZ(3),
    "sent_at" TIMESTAMPTZ(3),
    "expires_at" TIMESTAMPTZ(3),
    "consumed_at" TIMESTAMPTZ(3),
    "invalidated_at" TIMESTAMPTZ(3),
    "invalidated_reason" VARCHAR(64),
    "message_id" TEXT,
    "error" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "automation_form_proofs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "automation_form_proof_targets" (
    "id" UUID NOT NULL,
    "publication_id" UUID NOT NULL,
    "proof_id" UUID NOT NULL,
    "automation_id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "generation_id" UUID NOT NULL,
    "generation" INTEGER NOT NULL,
    "email_field_id" VARCHAR(100) NOT NULL,
    "consent_field_id" VARCHAR(100) NOT NULL,
    "signal_id" UUID,
    "invalidated_at" TIMESTAMPTZ(3),
    "invalidated_reason" VARCHAR(64),

    CONSTRAINT "automation_form_proof_targets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "automation_form_throttle_events" (
    "id" UUID NOT NULL,
    "kind" "AutomationFormThrottleKind" NOT NULL,
    "publication_id" UUID,
    "key_hash" VARCHAR(64) NOT NULL,
    "proof_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "automation_form_throttle_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "automation_form_events_status_next_attempt_at_id_idx" ON "automation_form_events"("status", "next_attempt_at", "id");

-- CreateIndex
CREATE INDEX "automation_form_events_status_processed_at_idx" ON "automation_form_events"("status", "processed_at");

-- CreateIndex
CREATE INDEX "automation_form_events_publication_id_subscriber_id_idx" ON "automation_form_events"("publication_id", "subscriber_id");

-- CreateIndex
CREATE INDEX "automation_form_events_publication_id_submitted_at_idx" ON "automation_form_events"("publication_id", "submitted_at");

-- CreateIndex
CREATE UNIQUE INDEX "automation_form_events_submission_id_email_hash_key" ON "automation_form_events"("submission_id", "email_hash");

-- CreateIndex
CREATE UNIQUE INDEX "automation_form_proofs_token_hash_key" ON "automation_form_proofs"("token_hash");

-- CreateIndex
CREATE UNIQUE INDEX "automation_form_proofs_message_id_key" ON "automation_form_proofs"("message_id");

-- CreateIndex
CREATE INDEX "automation_form_proofs_status_next_attempt_at_id_idx" ON "automation_form_proofs"("status", "next_attempt_at", "id");

-- CreateIndex
CREATE INDEX "automation_form_proofs_status_submitted_at_idx" ON "automation_form_proofs"("status", "submitted_at");

-- CreateIndex
CREATE INDEX "automation_form_proofs_publication_id_form_id_status_idx" ON "automation_form_proofs"("publication_id", "form_id", "status");

-- CreateIndex
CREATE INDEX "automation_form_proofs_publication_id_subscriber_id_status_idx" ON "automation_form_proofs"("publication_id", "subscriber_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "automation_form_proofs_publication_id_id_key" ON "automation_form_proofs"("publication_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "automation_form_proofs_submission_id_email_hash_key" ON "automation_form_proofs"("submission_id", "email_hash");

-- CreateIndex
CREATE INDEX "automation_form_proof_targets_publication_id_proof_id_idx" ON "automation_form_proof_targets"("publication_id", "proof_id");

-- CreateIndex
CREATE INDEX "automation_form_proof_targets_publication_id_automation_id__idx" ON "automation_form_proof_targets"("publication_id", "automation_id", "generation_id");

-- CreateIndex
CREATE UNIQUE INDEX "automation_form_proof_targets_proof_id_automation_id_key" ON "automation_form_proof_targets"("proof_id", "automation_id");

-- CreateIndex
CREATE INDEX "automation_form_throttle_events_kind_key_hash_created_at_idx" ON "automation_form_throttle_events"("kind", "key_hash", "created_at");

-- CreateIndex
CREATE INDEX "automation_form_throttle_events_created_at_idx" ON "automation_form_throttle_events"("created_at");

-- CreateIndex
CREATE UNIQUE INDEX "automation_form_throttle_events_kind_proof_id_key" ON "automation_form_throttle_events"("kind", "proof_id");

-- CreateIndex
CREATE UNIQUE INDEX "form_submissions_publication_id_id_key" ON "form_submissions"("publication_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "form_versions_form_id_id_key" ON "form_versions"("form_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "forms_publication_id_id_key" ON "forms"("publication_id", "id");

-- AddForeignKey
ALTER TABLE "automation_form_events" ADD CONSTRAINT "automation_form_events_publication_id_fkey" FOREIGN KEY ("publication_id") REFERENCES "publications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "automation_form_events" ADD CONSTRAINT "automation_form_events_form_fkey" FOREIGN KEY ("publication_id", "form_id") REFERENCES "forms"("publication_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "automation_form_events" ADD CONSTRAINT "automation_form_events_form_version_fkey" FOREIGN KEY ("form_id", "form_version_id") REFERENCES "form_versions"("form_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "automation_form_events" ADD CONSTRAINT "automation_form_events_submission_fkey" FOREIGN KEY ("publication_id", "submission_id") REFERENCES "form_submissions"("publication_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "automation_form_proofs" ADD CONSTRAINT "automation_form_proofs_publication_id_fkey" FOREIGN KEY ("publication_id") REFERENCES "publications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "automation_form_proofs" ADD CONSTRAINT "automation_form_proofs_form_fkey" FOREIGN KEY ("publication_id", "form_id") REFERENCES "forms"("publication_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "automation_form_proofs" ADD CONSTRAINT "automation_form_proofs_form_version_fkey" FOREIGN KEY ("form_id", "form_version_id") REFERENCES "form_versions"("form_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "automation_form_proofs" ADD CONSTRAINT "automation_form_proofs_submission_fkey" FOREIGN KEY ("publication_id", "submission_id") REFERENCES "form_submissions"("publication_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "automation_form_proofs" ADD CONSTRAINT "automation_form_proofs_subscriber_fkey" FOREIGN KEY ("publication_id", "subscriber_id") REFERENCES "subscribers"("publication_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "automation_form_proof_targets" ADD CONSTRAINT "automation_form_proof_targets_proof_fkey" FOREIGN KEY ("publication_id", "proof_id") REFERENCES "automation_form_proofs"("publication_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "automation_form_proof_targets" ADD CONSTRAINT "automation_form_proof_targets_automation_fkey" FOREIGN KEY ("publication_id", "automation_id") REFERENCES "automations"("publication_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "automation_form_proof_targets" ADD CONSTRAINT "automation_form_proof_targets_version_fkey" FOREIGN KEY ("publication_id", "automation_id", "version_id") REFERENCES "automation_versions"("publication_id", "automation_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "automation_form_proof_targets" ADD CONSTRAINT "automation_form_proof_targets_generation_fkey" FOREIGN KEY ("publication_id", "automation_id", "generation_id") REFERENCES "automation_activation_generations"("publication_id", "automation_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;


-- Clear reader-identifying links on automation_form_events whenever a subscriber is deleted (single or bulk).
CREATE FUNCTION clear_automation_form_events_on_subscriber_delete() RETURNS trigger AS $$
BEGIN
  UPDATE automation_form_events
  SET subscriber_id = NULL,
      consent_epoch = NULL,
      email_hash = NULL,
      submission_id = NULL
  WHERE publication_id = OLD.publication_id
    AND subscriber_id = OLD.id;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER subscribers_clear_automation_form_events
  AFTER DELETE ON subscribers
  FOR EACH ROW
  EXECUTE FUNCTION clear_automation_form_events_on_subscriber_delete();
