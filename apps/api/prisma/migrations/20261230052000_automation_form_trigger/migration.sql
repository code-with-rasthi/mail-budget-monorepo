-- CreateEnum
CREATE TYPE "AutomationFormProofStatus" AS ENUM ('QUEUED', 'SENDING', 'SENT', 'CONSUMED', 'INVALIDATED', 'FAILED');

-- AlterTable
ALTER TABLE "automations" ADD COLUMN     "last_form_id" UUID,
ADD COLUMN     "last_form_name" VARCHAR(120);

-- CreateTable
CREATE TABLE "automation_form_proofs" (
    "id" UUID NOT NULL,
    "publication_id" UUID NOT NULL,
    "automation_id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "generation_id" UUID NOT NULL,
    "generation" INTEGER NOT NULL,
    "form_id" UUID NOT NULL,
    "form_version_id" UUID NOT NULL,
    "submission_id" UUID NOT NULL,
    "subscriber_id" UUID NOT NULL,
    "consent_epoch" INTEGER NOT NULL,
    "email_hash" BYTEA NOT NULL,
    "ip_hash" VARCHAR(64),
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
    "signal_id" UUID,
    "message_id" TEXT,
    "error" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "automation_form_proofs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "automation_form_proofs_token_hash_key" ON "automation_form_proofs"("token_hash");

-- CreateIndex
CREATE UNIQUE INDEX "automation_form_proofs_message_id_key" ON "automation_form_proofs"("message_id");

-- CreateIndex
CREATE INDEX "automation_form_proofs_status_next_attempt_at_id_idx" ON "automation_form_proofs"("status", "next_attempt_at", "id");

-- CreateIndex
CREATE INDEX "automation_form_proofs_publication_id_created_at_idx" ON "automation_form_proofs"("publication_id", "created_at");

-- CreateIndex
CREATE INDEX "automation_form_proofs_email_hash_created_at_idx" ON "automation_form_proofs"("email_hash", "created_at");

-- CreateIndex
CREATE INDEX "automation_form_proofs_ip_hash_created_at_idx" ON "automation_form_proofs"("ip_hash", "created_at");

-- CreateIndex
CREATE INDEX "automation_form_proofs_publication_id_form_id_status_idx" ON "automation_form_proofs"("publication_id", "form_id", "status");

-- CreateIndex
CREATE INDEX "automation_form_proofs_publication_id_automation_id_generat_idx" ON "automation_form_proofs"("publication_id", "automation_id", "generation_id", "status");

-- CreateIndex
CREATE INDEX "automation_form_proofs_publication_id_subscriber_id_status_idx" ON "automation_form_proofs"("publication_id", "subscriber_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "automation_form_proofs_submission_id_automation_id_key" ON "automation_form_proofs"("submission_id", "automation_id");

-- CreateIndex
CREATE UNIQUE INDEX "form_submissions_publication_id_id_key" ON "form_submissions"("publication_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "form_versions_form_id_id_key" ON "form_versions"("form_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "forms_publication_id_id_key" ON "forms"("publication_id", "id");

-- AddForeignKey
ALTER TABLE "automation_form_proofs" ADD CONSTRAINT "automation_form_proofs_publication_id_fkey" FOREIGN KEY ("publication_id") REFERENCES "publications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "automation_form_proofs" ADD CONSTRAINT "automation_form_proofs_automation_fkey" FOREIGN KEY ("publication_id", "automation_id") REFERENCES "automations"("publication_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "automation_form_proofs" ADD CONSTRAINT "automation_form_proofs_version_fkey" FOREIGN KEY ("publication_id", "automation_id", "version_id") REFERENCES "automation_versions"("publication_id", "automation_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "automation_form_proofs" ADD CONSTRAINT "automation_form_proofs_generation_fkey" FOREIGN KEY ("publication_id", "automation_id", "generation_id") REFERENCES "automation_activation_generations"("publication_id", "automation_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "automation_form_proofs" ADD CONSTRAINT "automation_form_proofs_form_fkey" FOREIGN KEY ("publication_id", "form_id") REFERENCES "forms"("publication_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "automation_form_proofs" ADD CONSTRAINT "automation_form_proofs_form_version_fkey" FOREIGN KEY ("form_id", "form_version_id") REFERENCES "form_versions"("form_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "automation_form_proofs" ADD CONSTRAINT "automation_form_proofs_submission_fkey" FOREIGN KEY ("publication_id", "submission_id") REFERENCES "form_submissions"("publication_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "automation_form_proofs" ADD CONSTRAINT "automation_form_proofs_subscriber_fkey" FOREIGN KEY ("publication_id", "subscriber_id") REFERENCES "subscribers"("publication_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;
