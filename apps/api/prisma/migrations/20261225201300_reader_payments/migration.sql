-- CreateEnum
CREATE TYPE "ReaderPaymentStatus" AS ENUM ('OPEN', 'PAID', 'UNCOLLECTIBLE', 'VOID');

-- AlterTable
ALTER TABLE "reader_subscriptions" ADD COLUMN     "next_check_at" TIMESTAMPTZ(3) DEFAULT CURRENT_TIMESTAMP;

-- CreateTable
CREATE TABLE "reader_payments" (
    "id" UUID NOT NULL,
    "publication_id" UUID NOT NULL,
    "subscription_id" UUID NOT NULL,
    "stripe_invoice_id" TEXT NOT NULL,
    "status" "ReaderPaymentStatus" NOT NULL,
    "amount_cents" INTEGER NOT NULL,
    "refunded_cents" INTEGER NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL,
    "billing_period" "BillingPeriod" NOT NULL,
    "period_start" TIMESTAMPTZ(3),
    "period_end" TIMESTAMPTZ(3),
    "attempt_count" INTEGER NOT NULL,
    "next_attempt_at" TIMESTAMPTZ(3),
    "invoiced_at" TIMESTAMPTZ(3) NOT NULL,
    "paid_at" TIMESTAMPTZ(3),
    "checked_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "reader_payments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "reader_payments_stripe_invoice_id_key" ON "reader_payments"("stripe_invoice_id");

-- CreateIndex
CREATE INDEX "reader_payments_publication_id_invoiced_at_idx" ON "reader_payments"("publication_id", "invoiced_at");

-- CreateIndex
CREATE INDEX "reader_payments_subscription_id_invoiced_at_idx" ON "reader_payments"("subscription_id", "invoiced_at");

-- CreateIndex
CREATE INDEX "reader_subscriptions_next_check_at_idx" ON "reader_subscriptions"("next_check_at");

-- CreateIndex
CREATE INDEX "reader_subscriptions_stripe_account_id_stripe_customer_id_idx" ON "reader_subscriptions"("stripe_account_id", "stripe_customer_id");

-- AddForeignKey
ALTER TABLE "reader_payments" ADD CONSTRAINT "reader_payments_publication_id_fkey" FOREIGN KEY ("publication_id") REFERENCES "publications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reader_payments" ADD CONSTRAINT "reader_payments_subscription_id_fkey" FOREIGN KEY ("subscription_id") REFERENCES "reader_subscriptions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
