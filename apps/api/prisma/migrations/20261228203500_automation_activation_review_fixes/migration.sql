-- AlterTable
ALTER TABLE "automation_activation_generations" ADD COLUMN     "welcome_policy" VARCHAR(20);

-- AlterTable
ALTER TABLE "automation_confirmations" ADD COLUMN     "other_signup_digest" CHAR(64);
