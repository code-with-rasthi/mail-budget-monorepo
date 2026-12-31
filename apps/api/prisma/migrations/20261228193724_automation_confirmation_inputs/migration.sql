-- AlterTable
ALTER TABLE "automation_confirmations" ADD COLUMN     "render_digest" CHAR(64),
ALTER COLUMN "queued_count" DROP NOT NULL,
ALTER COLUMN "queued_digest" DROP NOT NULL;
