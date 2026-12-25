-- Only adds things: the version that is running keeps working while this is applied.

-- CreateEnum
CREATE TYPE "PaidPlanStatus" AS ENUM ('DRAFT', 'LIVE');

-- CreateTable
CREATE TABLE "paid_plans" (
    "id" UUID NOT NULL,
    "publication_id" UUID NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "monthly_cents" INTEGER,
    "yearly_cents" INTEGER,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "benefits" TEXT[],
    "trial_days" INTEGER NOT NULL DEFAULT 0,
    "status" "PaidPlanStatus" NOT NULL DEFAULT 'DRAFT',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "paid_plans_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "paid_plans_publication_id_created_at_idx" ON "paid_plans"("publication_id", "created_at");

-- AddForeignKey
ALTER TABLE "paid_plans" ADD CONSTRAINT "paid_plans_publication_id_fkey" FOREIGN KEY ("publication_id") REFERENCES "publications"("id") ON DELETE CASCADE ON UPDATE CASCADE;
