-- A delivery belongs to one step, run, reader and publication, and those belong together.
-- DropForeignKey
ALTER TABLE "automation_deliveries" DROP CONSTRAINT "automation_deliveries_execution_id_fkey";

-- AlterTable
ALTER TABLE "automation_deliveries" ADD COLUMN     "enrollment_id" UUID;
UPDATE "automation_deliveries" d SET "enrollment_id" = x."enrollment_id"
FROM "automation_step_executions" x WHERE x."id" = d."execution_id";
ALTER TABLE "automation_deliveries" ALTER COLUMN "enrollment_id" SET NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "automation_deliveries_enrollment_id_step_id_key" ON "automation_deliveries"("enrollment_id", "step_id");

-- CreateIndex
CREATE UNIQUE INDEX "automation_enrollments_publication_id_automation_id_id_subs_key" ON "automation_enrollments"("publication_id", "automation_id", "id", "subscriber_id");

-- CreateIndex
CREATE UNIQUE INDEX "automation_step_executions_publication_id_automation_id_enr_key" ON "automation_step_executions"("publication_id", "automation_id", "enrollment_id", "id");

-- AddForeignKey
ALTER TABLE "automation_deliveries" ADD CONSTRAINT "automation_deliveries_execution_fkey" FOREIGN KEY ("publication_id", "automation_id", "enrollment_id", "execution_id") REFERENCES "automation_step_executions"("publication_id", "automation_id", "enrollment_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "automation_deliveries" ADD CONSTRAINT "automation_deliveries_enrollment_fkey" FOREIGN KEY ("publication_id", "automation_id", "enrollment_id", "subscriber_id") REFERENCES "automation_enrollments"("publication_id", "automation_id", "id", "subscriber_id") ON DELETE CASCADE ON UPDATE NO ACTION;
