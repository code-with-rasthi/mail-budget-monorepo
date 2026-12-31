-- A delivery also belongs to its execution's step.
-- DropForeignKey
ALTER TABLE "automation_deliveries" DROP CONSTRAINT "automation_deliveries_execution_fkey";

-- DropIndex
DROP INDEX "automation_step_executions_publication_id_automation_id_enr_key";

-- CreateIndex
CREATE UNIQUE INDEX "automation_step_executions_publication_id_automation_id_enr_key" ON "automation_step_executions"("publication_id", "automation_id", "enrollment_id", "step_id", "id");

-- AddForeignKey
ALTER TABLE "automation_deliveries" ADD CONSTRAINT "automation_deliveries_execution_fkey" FOREIGN KEY ("publication_id", "automation_id", "enrollment_id", "step_id", "execution_id") REFERENCES "automation_step_executions"("publication_id", "automation_id", "enrollment_id", "step_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

