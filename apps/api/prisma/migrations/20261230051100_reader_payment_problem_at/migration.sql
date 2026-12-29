-- Records when an invoice first qualified as a failed-card payment problem
-- (subscription PAST_DUE, invoice OPEN, attempt_count > 0), so returning to PAST_DUE
-- or retrying a pre-activation failed invoice never fires PAYMENT_PROBLEM again.
ALTER TABLE "reader_payments" ADD COLUMN "payment_problem_at" TIMESTAMPTZ(3);

-- Mark every existing OPEN invoice with at least one attempt, whatever the
-- subscription's status, so pre-existing failures never fire retroactively.
UPDATE "reader_payments"
SET "payment_problem_at" = "checked_at"
WHERE "status" = 'OPEN'::"ReaderPaymentStatus"
  AND "attempt_count" > 0
  AND "payment_problem_at" IS NULL;
