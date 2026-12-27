-- CreateTable
CREATE TABLE "publinn_account_plans" (
    "user_id" UUID NOT NULL,
    "plan_id" TEXT NOT NULL,
    "subscriber_limit" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "publinn_account_plans_pkey" PRIMARY KEY ("user_id")
);

-- AddForeignKey
ALTER TABLE "publinn_account_plans" ADD CONSTRAINT "publinn_account_plans_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
