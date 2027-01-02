-- Additive sequence counter incremented on every saved subscription sync so
-- STARTS_PAYING / STOPS_PAYING automation signals key deterministically by the
-- saved transition without leaking Stripe IDs or colliding within a millisecond.
ALTER TABLE "reader_subscriptions" ADD COLUMN "transition_seq" INTEGER NOT NULL DEFAULT 0;
