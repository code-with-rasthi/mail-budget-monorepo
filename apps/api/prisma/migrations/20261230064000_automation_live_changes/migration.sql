-- AlterEnum
ALTER TYPE "AutomationUndoOperation" ADD VALUE 'PUBLISH_CHANGES';

-- AlterTable
ALTER TABLE "automation_activation_generations" ADD COLUMN     "accepts_pinned_admissions" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "automation_confirmations" ADD COLUMN     "change_scopes" JSONB;

-- CreateTable
CREATE TABLE "automation_email_overrides" (
    "publication_id" UUID NOT NULL,
    "automation_id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "step_id" VARCHAR(64) NOT NULL,
    "publish_revision" INTEGER NOT NULL,
    "email_revision_id" UUID NOT NULL,

    CONSTRAINT "automation_email_overrides_pkey" PRIMARY KEY ("publication_id","automation_id","version_id","step_id","publish_revision")
);

-- CreateIndex
CREATE INDEX "automation_email_overrides_publication_id_automation_id_pub_idx" ON "automation_email_overrides"("publication_id", "automation_id", "publish_revision");

-- CreateIndex
CREATE INDEX "automation_email_overrides_publication_id_automation_id_ste_idx" ON "automation_email_overrides"("publication_id", "automation_id", "step_id", "email_revision_id");

-- AddForeignKey
ALTER TABLE "automation_email_overrides" ADD CONSTRAINT "automation_email_overrides_version_fkey" FOREIGN KEY ("publication_id", "automation_id", "version_id") REFERENCES "automation_versions"("publication_id", "automation_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "automation_email_overrides" ADD CONSTRAINT "automation_email_overrides_email_revision_fkey" FOREIGN KEY ("publication_id", "automation_id", "step_id", "email_revision_id") REFERENCES "automation_email_revisions"("publication_id", "automation_id", "step_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

