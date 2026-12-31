-- When the event that started a run happened. Runs from before this column count from their entry.
ALTER TABLE "automation_enrollments" ADD COLUMN "occurred_at" TIMESTAMPTZ(3);
UPDATE "automation_enrollments" SET "occurred_at" = "entered_at";
ALTER TABLE "automation_enrollments" ALTER COLUMN "occurred_at" SET NOT NULL;

-- Bounded retries for one batch member.
ALTER TABLE "automation_batch_members" ADD COLUMN "attempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "next_attempt_at" TIMESTAMPTZ(3);
