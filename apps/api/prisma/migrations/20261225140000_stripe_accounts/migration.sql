-- Only adds things: the version that is running keeps working while this is applied.

-- CreateEnum
CREATE TYPE "StripeAccountStatus" AS ENUM ('NEEDS_INFORMATION', 'IN_REVIEW', 'READY', 'CLOSED');

-- CreateTable
CREATE TABLE "stripe_accounts" (
    "user_id" UUID NOT NULL,
    "stripe_account_id" TEXT NOT NULL,
    "country" TEXT NOT NULL,
    "status" "StripeAccountStatus" NOT NULL DEFAULT 'NEEDS_INFORMATION',
    "information_due" BOOLEAN NOT NULL DEFAULT true,
    "checked_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "stripe_accounts_pkey" PRIMARY KEY ("user_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "stripe_accounts_stripe_account_id_key" ON "stripe_accounts"("stripe_account_id");

-- AddForeignKey
ALTER TABLE "stripe_accounts" ADD CONSTRAINT "stripe_accounts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
