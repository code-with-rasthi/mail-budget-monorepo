-- Lock affected PENDING/PROCESSING batch rows first (ordered by publication_id, id),
-- then check for remaining PENDING members in a separate statement so READ COMMITTED
-- sees concurrent deletions or worker updates that committed before the lock was granted.
CREATE OR REPLACE FUNCTION complete_empty_automation_batches() RETURNS TRIGGER AS $$
DECLARE
  target RECORD;
  has_pending BOOLEAN;
BEGIN
  FOR target IN
    SELECT b.publication_id, b.id
    FROM automation_batches b
    WHERE (b.publication_id, b.id) IN (
      SELECT DISTINCT publication_id, batch_id FROM old_members
    )
      AND b.status IN ('PENDING'::"AutomationBatchStatus", 'PROCESSING'::"AutomationBatchStatus")
    ORDER BY b.publication_id, b.id
    FOR UPDATE
  LOOP
    SELECT EXISTS (
      SELECT 1 FROM automation_batch_members m
      WHERE m.publication_id = target.publication_id
        AND m.batch_id = target.id
        AND m.status = 'PENDING'::"AutomationBatchMemberStatus"
    ) INTO has_pending;

    IF NOT has_pending THEN
      UPDATE automation_batches
      SET status = 'COMPLETED'::"AutomationBatchStatus",
          completed_at = COALESCE(completed_at, CURRENT_TIMESTAMP)
      WHERE publication_id = target.publication_id
        AND id = target.id
        AND status IN ('PENDING'::"AutomationBatchStatus", 'PROCESSING'::"AutomationBatchStatus");
    END IF;
  END LOOP;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
