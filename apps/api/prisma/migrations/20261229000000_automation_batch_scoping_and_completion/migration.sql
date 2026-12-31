-- DropForeignKey
ALTER TABLE "automation_batch_members" DROP CONSTRAINT "automation_batch_members_batch_id_fkey";

-- CreateIndex
CREATE INDEX "automation_batch_members_publication_id_batch_id_status_idx" ON "automation_batch_members"("publication_id", "batch_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "automation_batches_publication_id_id_key" ON "automation_batches"("publication_id", "id");

-- AddForeignKey
ALTER TABLE "automation_batch_members" ADD CONSTRAINT "automation_batch_members_batch_fkey" FOREIGN KEY ("publication_id", "batch_id") REFERENCES "automation_batches"("publication_id", "id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- Automatically complete a PENDING or PROCESSING batch when deleting its last PENDING member
-- (via single subscriber delete, bulk segment delete, or cascade).
CREATE OR REPLACE FUNCTION complete_empty_automation_batches() RETURNS TRIGGER AS $$
BEGIN
  UPDATE automation_batches b
  SET status = 'COMPLETED'::"AutomationBatchStatus",
      completed_at = COALESCE(b.completed_at, CURRENT_TIMESTAMP)
  WHERE (b.publication_id, b.id) IN (
    SELECT DISTINCT publication_id, batch_id FROM old_members
  )
    AND b.status IN ('PENDING'::"AutomationBatchStatus", 'PROCESSING'::"AutomationBatchStatus")
    AND NOT EXISTS (
      SELECT 1 FROM automation_batch_members m
      WHERE m.publication_id = b.publication_id
        AND m.batch_id = b.id
        AND m.status = 'PENDING'::"AutomationBatchMemberStatus"
    );
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER automation_batch_members_complete_on_delete
  AFTER DELETE ON automation_batch_members
  REFERENCING OLD TABLE AS old_members
  FOR EACH STATEMENT
  EXECUTE FUNCTION complete_empty_automation_batches();
