-- CreateEnum
CREATE TYPE "PublinnSubscriptionStatus" AS ENUM ('INCOMPLETE', 'INCOMPLETE_EXPIRED', 'TRIALING', 'ACTIVE', 'PAST_DUE', 'UNPAID', 'PAUSED', 'CANCELED');

-- CreateTable
CREATE TABLE "publinn_customers" (
    "user_id" UUID NOT NULL,
    "stripe_customer_id" TEXT NOT NULL,
    "busy_until" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "publinn_customers_pkey" PRIMARY KEY ("user_id")
);

-- CreateTable
CREATE TABLE "publinn_checkouts" (
    "id" UUID NOT NULL,
    "user_id" UUID,
    "plan_id" TEXT NOT NULL,
    "price_cents" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "stripe_session_id" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closed_at" TIMESTAMPTZ(3),

    CONSTRAINT "publinn_checkouts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "publinn_subscriptions" (
    "id" UUID NOT NULL,
    "user_id" UUID,
    "stripe_customer_id" TEXT NOT NULL,
    "stripe_subscription_id" TEXT NOT NULL,
    "plan_id" TEXT NOT NULL,
    "price_cents" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "status" "PublinnSubscriptionStatus" NOT NULL,
    "current_period_end" TIMESTAMPTZ(3),
    "cancels_at" TIMESTAMPTZ(3),
    "next_plan_id" TEXT,
    "next_price_cents" INTEGER,
    "next_plan_at" TIMESTAMPTZ(3),
    "pending_plan_id" TEXT,
    "retry_at" TIMESTAMPTZ(3),
    "ended_at" TIMESTAMPTZ(3),
    "checked_at" TIMESTAMPTZ(3) NOT NULL,
    "next_check_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "publinn_subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "publinn_customers_stripe_customer_id_key" ON "publinn_customers"("stripe_customer_id");

-- CreateIndex
CREATE INDEX "publinn_checkouts_user_id_created_at_idx" ON "publinn_checkouts"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "publinn_checkouts_closed_at_created_at_idx" ON "publinn_checkouts"("closed_at", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "publinn_subscriptions_stripe_subscription_id_key" ON "publinn_subscriptions"("stripe_subscription_id");

-- CreateIndex
CREATE INDEX "publinn_subscriptions_user_id_status_idx" ON "publinn_subscriptions"("user_id", "status");

-- CreateIndex
CREATE INDEX "publinn_subscriptions_stripe_customer_id_idx" ON "publinn_subscriptions"("stripe_customer_id");

-- CreateIndex
CREATE INDEX "publinn_subscriptions_next_check_at_idx" ON "publinn_subscriptions"("next_check_at");

-- AddForeignKey
ALTER TABLE "publinn_customers" ADD CONSTRAINT "publinn_customers_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "publinn_checkouts" ADD CONSTRAINT "publinn_checkouts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "publinn_subscriptions" ADD CONSTRAINT "publinn_subscriptions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
