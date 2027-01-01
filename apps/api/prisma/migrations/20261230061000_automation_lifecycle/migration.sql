-- CreateEnum
CREATE TYPE "AutomationUndoOperation" AS ENUM ('TURN_OFF_FINISH', 'TURN_OFF_STOP', 'DELETE');

-- CreateEnum
CREATE TYPE "AutomationUndoStatus" AS ENUM ('ACTIVE', 'USED', 'EXPIRED', 'INVALIDATED');

-- AlterTable
ALTER TABLE "automation_activation_generations" ADD COLUMN     "cancel_reason" VARCHAR(64),
ADD COLUMN     "cancel_swept_at" TIMESTAMPTZ(3),
ADD COLUMN     "canceled_at" TIMESTAMPTZ(3),
ADD COLUMN     "pending_cancel_until" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "automation_undos" (
    "id" UUID NOT NULL,
    "publication_id" UUID NOT NULL,
    "automation_id" UUID NOT NULL,
    "actor_id" UUID NOT NULL,
    "token_hash" CHAR(64) NOT NULL,
    "operation" "AutomationUndoOperation" NOT NULL,
    "status" "AutomationUndoStatus" NOT NULL DEFAULT 'ACTIVE',
    "required_permissions" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "before_revision" INTEGER NOT NULL,
    "result_revision" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "used_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "automation_undos_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "automation_undos_token_hash_key" ON "automation_undos"("token_hash");

-- CreateIndex
CREATE INDEX "automation_undos_publication_id_automation_id_actor_id_stat_idx" ON "automation_undos"("publication_id", "automation_id", "actor_id", "status", "expires_at");

-- CreateIndex
CREATE INDEX "automation_undos_status_expires_at_idx" ON "automation_undos"("status", "expires_at");

-- AddForeignKey
ALTER TABLE "automation_undos" ADD CONSTRAINT "automation_undos_automation_fkey" FOREIGN KEY ("publication_id", "automation_id") REFERENCES "automations"("publication_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- Partial index for the finalization worker to find generations whose reversible undo window expired.
CREATE INDEX "automation_generations_pending_cancel_idx"
ON "automation_activation_generations"("pending_cancel_until", "id")
WHERE "pending_cancel_until" IS NOT NULL;

-- Partial index for the bounded-batch sweep worker to find canceled generations with unswept runs.
CREATE INDEX "automation_generations_unswept_cancel_idx"
ON "automation_activation_generations"("publication_id", "automation_id", "id")
WHERE "canceled" = true AND "cancel_swept_at" IS NULL;

-- Partial index for bounded-batch STOP/DELETE sweeps ordered by id without sorting 50k rows per batch.
CREATE INDEX "automation_enrollments_gen_running_id_idx"
ON "automation_enrollments"("publication_id", "automation_id", "generation_id", "id")
WHERE "status" = 'RUNNING'::"AutomationEnrollmentStatus";

-- Partial index so draining triggers and the finalizer's empty-draining sweep never seq-scan generations.
CREATE INDEX "automation_generations_draining_idx"
ON "automation_activation_generations"("publication_id", "automation_id", "id")
WHERE "draining" = true;

-- Automatically end draining on a generation when its last RUNNING enrollment ends or is deleted.
-- The lifecycle finalizer also sweeps any closed draining generation left empty by a FINISH race.
CREATE OR REPLACE FUNCTION finish_draining_automation_generations_on_update() RETURNS TRIGGER AS $$
DECLARE
  target RECORD;
  has_running BOOLEAN;
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM old_runs o
    JOIN new_runs n ON n.id = o.id
    WHERE o.status = 'RUNNING'::"AutomationEnrollmentStatus"
      AND n.status <> 'RUNNING'::"AutomationEnrollmentStatus"
  ) THEN
    RETURN NULL;
  END IF;

  FOR target IN
    SELECT g.publication_id, g.automation_id, g.id
    FROM automation_activation_generations g
    WHERE (g.publication_id, g.automation_id, g.id) IN (
      SELECT DISTINCT o.publication_id, o.automation_id, o.generation_id
      FROM old_runs o
      JOIN new_runs n ON n.id = o.id
      WHERE o.status = 'RUNNING'::"AutomationEnrollmentStatus"
        AND n.status <> 'RUNNING'::"AutomationEnrollmentStatus"
    )
      AND g.draining = true
    ORDER BY g.publication_id, g.id
    FOR UPDATE
  LOOP
    SELECT EXISTS (
      SELECT 1 FROM automation_enrollments e
      WHERE e.publication_id = target.publication_id
        AND e.automation_id = target.automation_id
        AND e.generation_id = target.id
        AND e.status = 'RUNNING'::"AutomationEnrollmentStatus"
    ) INTO has_running;

    IF NOT has_running THEN
      UPDATE automation_activation_generations
      SET draining = false
      WHERE publication_id = target.publication_id
        AND id = target.id
        AND draining = true;
    END IF;
  END LOOP;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER automation_enrollments_finish_draining_on_update
  AFTER UPDATE ON automation_enrollments
  REFERENCING OLD TABLE AS old_runs NEW TABLE AS new_runs
  FOR EACH STATEMENT
  EXECUTE FUNCTION finish_draining_automation_generations_on_update();

CREATE OR REPLACE FUNCTION finish_draining_automation_generations_on_delete() RETURNS TRIGGER AS $$
DECLARE
  target RECORD;
  has_running BOOLEAN;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM old_runs o WHERE o.status = 'RUNNING'::"AutomationEnrollmentStatus"
  ) THEN
    RETURN NULL;
  END IF;

  FOR target IN
    SELECT g.publication_id, g.automation_id, g.id
    FROM automation_activation_generations g
    WHERE (g.publication_id, g.automation_id, g.id) IN (
      SELECT DISTINCT o.publication_id, o.automation_id, o.generation_id
      FROM old_runs o
      WHERE o.status = 'RUNNING'::"AutomationEnrollmentStatus"
    )
      AND g.draining = true
    ORDER BY g.publication_id, g.id
    FOR UPDATE
  LOOP
    SELECT EXISTS (
      SELECT 1 FROM automation_enrollments e
      WHERE e.publication_id = target.publication_id
        AND e.automation_id = target.automation_id
        AND e.generation_id = target.id
        AND e.status = 'RUNNING'::"AutomationEnrollmentStatus"
    ) INTO has_running;

    IF NOT has_running THEN
      UPDATE automation_activation_generations
      SET draining = false
      WHERE publication_id = target.publication_id
        AND id = target.id
        AND draining = true;
    END IF;
  END LOOP;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER automation_enrollments_finish_draining_on_delete
  AFTER DELETE ON automation_enrollments
  REFERENCING OLD TABLE AS old_runs
  FOR EACH STATEMENT
  EXECUTE FUNCTION finish_draining_automation_generations_on_delete();
