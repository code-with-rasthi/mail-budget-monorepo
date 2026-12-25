-- Only adds things: the version that is running keeps working while this is applied.

-- CreateEnum
CREATE TYPE "BillingPeriod" AS ENUM ('MONTHLY', 'YEARLY');

-- CreateEnum
CREATE TYPE "ReaderSubscriptionStatus" AS ENUM ('INCOMPLETE', 'INCOMPLETE_EXPIRED', 'TRIALING', 'ACTIVE', 'PAST_DUE', 'UNPAID', 'PAUSED', 'CANCELED');

-- CreateTable
CREATE TABLE "reader_checkouts" (
    "id" UUID NOT NULL,
    "publication_id" UUID NOT NULL,
    "subscriber_id" UUID,
    "plan_id" UUID,
    "plan_name" TEXT NOT NULL,
    "billing_period" "BillingPeriod" NOT NULL,
    "price_cents" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "trial_days" INTEGER NOT NULL,
    "stripe_account_id" TEXT NOT NULL,
    "stripe_session_id" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closed_at" TIMESTAMPTZ(3),

    CONSTRAINT "reader_checkouts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reader_subscriptions" (
    "id" UUID NOT NULL,
    "publication_id" UUID NOT NULL,
    "subscriber_id" UUID,
    "plan_id" UUID,
    "plan_name" TEXT NOT NULL,
    "stripe_account_id" TEXT NOT NULL,
    "stripe_customer_id" TEXT NOT NULL,
    "stripe_subscription_id" TEXT NOT NULL,
    "billing_period" "BillingPeriod" NOT NULL,
    "price_cents" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "status" "ReaderSubscriptionStatus" NOT NULL,
    "trial_ends_at" TIMESTAMPTZ(3),
    "current_period_end" TIMESTAMPTZ(3),
    "cancel_at_period_end" BOOLEAN NOT NULL DEFAULT false,
    "cancels_at" TIMESTAMPTZ(3),
    "ended_at" TIMESTAMPTZ(3),
    "checked_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "reader_subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "reader_checkouts_publication_id_idx" ON "reader_checkouts"("publication_id");

-- CreateIndex
CREATE INDEX "reader_checkouts_subscriber_id_created_at_idx" ON "reader_checkouts"("subscriber_id", "created_at");

-- CreateIndex
CREATE INDEX "reader_checkouts_plan_id_idx" ON "reader_checkouts"("plan_id");

-- CreateIndex
CREATE UNIQUE INDEX "reader_subscriptions_stripe_subscription_id_key" ON "reader_subscriptions"("stripe_subscription_id");

-- CreateIndex
CREATE INDEX "reader_subscriptions_publication_id_status_idx" ON "reader_subscriptions"("publication_id", "status");

-- CreateIndex
CREATE INDEX "reader_subscriptions_subscriber_id_idx" ON "reader_subscriptions"("subscriber_id");

-- CreateIndex
CREATE INDEX "reader_subscriptions_plan_id_idx" ON "reader_subscriptions"("plan_id");

-- AddForeignKey
ALTER TABLE "reader_checkouts" ADD CONSTRAINT "reader_checkouts_publication_id_fkey" FOREIGN KEY ("publication_id") REFERENCES "publications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reader_checkouts" ADD CONSTRAINT "reader_checkouts_subscriber_id_fkey" FOREIGN KEY ("subscriber_id") REFERENCES "subscribers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reader_checkouts" ADD CONSTRAINT "reader_checkouts_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "paid_plans"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reader_subscriptions" ADD CONSTRAINT "reader_subscriptions_publication_id_fkey" FOREIGN KEY ("publication_id") REFERENCES "publications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reader_subscriptions" ADD CONSTRAINT "reader_subscriptions_subscriber_id_fkey" FOREIGN KEY ("subscriber_id") REFERENCES "subscribers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reader_subscriptions" ADD CONSTRAINT "reader_subscriptions_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "paid_plans"("id") ON DELETE SET NULL ON UPDATE CASCADE;
