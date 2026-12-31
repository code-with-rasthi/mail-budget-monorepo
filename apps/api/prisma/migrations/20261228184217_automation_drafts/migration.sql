-- CreateEnum
CREATE TYPE "AutomationState" AS ENUM ('DRAFT', 'ON', 'OFF');

-- CreateTable
CREATE TABLE "automations" (
    "id" UUID NOT NULL,
    "publication_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "state" "AutomationState" NOT NULL DEFAULT 'DRAFT',
    "revision" INTEGER NOT NULL DEFAULT 1,
    "draft_graph" JSONB NOT NULL,
    "first_activated_at" TIMESTAMPTZ(3),
    "created_by_id" UUID,
    "updated_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "automations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "automation_email_revisions" (
    "id" UUID NOT NULL,
    "publication_id" UUID NOT NULL,
    "automation_id" UUID NOT NULL,
    "step_id" VARCHAR(64) NOT NULL,
    "revision" INTEGER NOT NULL,
    "design" JSONB NOT NULL,
    "subject" TEXT NOT NULL,
    "preheader" TEXT NOT NULL,
    "source" JSONB,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "automation_email_revisions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "automation_commands" (
    "id" UUID NOT NULL,
    "publication_id" UUID NOT NULL,
    "actor_id" UUID NOT NULL,
    "operation" VARCHAR(40) NOT NULL,
    "key" VARCHAR(200) NOT NULL,
    "fingerprint" CHAR(64) NOT NULL,
    "result" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "automation_commands_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "automations_publication_id_deleted_at_updated_at_id_idx" ON "automations"("publication_id", "deleted_at", "updated_at", "id");

-- CreateIndex
CREATE UNIQUE INDEX "automations_publication_id_id_key" ON "automations"("publication_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "automation_email_revisions_publication_id_automation_id_ste_key" ON "automation_email_revisions"("publication_id", "automation_id", "step_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "automation_email_revisions_automation_id_step_id_revision_key" ON "automation_email_revisions"("automation_id", "step_id", "revision");

-- CreateIndex
CREATE UNIQUE INDEX "automation_commands_publication_id_actor_id_operation_key_key" ON "automation_commands"("publication_id", "actor_id", "operation", "key");

-- AddForeignKey
ALTER TABLE "automations" ADD CONSTRAINT "automations_publication_id_fkey" FOREIGN KEY ("publication_id") REFERENCES "publications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "automation_email_revisions" ADD CONSTRAINT "automation_email_revisions_publication_id_automation_id_fkey" FOREIGN KEY ("publication_id", "automation_id") REFERENCES "automations"("publication_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "automation_commands" ADD CONSTRAINT "automation_commands_publication_id_fkey" FOREIGN KEY ("publication_id") REFERENCES "publications"("id") ON DELETE CASCADE ON UPDATE CASCADE;
