-- Partial index for bounded-batch STOP/DELETE sweeps ordered by id without sorting 50k rows per batch.
CREATE INDEX "automation_enrollments_gen_running_id_idx"
ON "automation_enrollments"("publication_id", "automation_id", "generation_id", "id")
WHERE "status" = 'RUNNING'::"AutomationEnrollmentStatus";

-- Partial index so draining triggers never seq-scan generations when none are draining.
CREATE INDEX "automation_generations_draining_idx"
ON "automation_activation_generations"("publication_id", "automation_id", "id")
WHERE "draining" = true;

-- Short-circuit draining triggers immediately when no RUNNING rows changed/deleted.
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
