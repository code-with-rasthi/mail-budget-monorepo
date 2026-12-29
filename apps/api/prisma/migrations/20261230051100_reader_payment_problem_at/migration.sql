-- Records when an invoice first qualified as a failed-card payment problem
-- (subscription PAST_DUE, invoice OPEN, attempt_count > 0), so returning to PAST_DUE
-- or retrying a pre-activation failed invoice never fires PAYMENT_PROBLEM again.
ALTER TABLE "reader_payments" ADD COLUMN "payment_problem_at" TIMESTAMPTZ(3);

-- Mark existing qualifying failed-card invoices so they never fire retroactively.
UPDATE "reader_payments" p
SET "payment_problem_at" = p."checked_at"
FROM "reader_subscriptions" s
WHERE s."id" = p."subscription_id"
  AND s."publication_id" = p."publication_id"
  AND s."status" = 'PAST_DUE'::"ReaderSubscriptionStatus"
  AND p."status" = 'OPEN'::"ReaderPaymentStatus"
  AND p."attempt_count" > 0
  AND p."payment_problem_at" IS NULL;
