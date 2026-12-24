-- AlterTable
ALTER TABLE "posts"
    ADD COLUMN "email_audience" "PostAudience",
    ADD COLUMN "email_include_segments" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[],
    ADD COLUMN "email_exclude_segments" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[];

-- AlterTable
ALTER TABLE "email_sends"
    ADD COLUMN "include_segments" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[],
    ADD COLUMN "exclude_segments" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[];

-- CreateTable
-- No foreign key on subscriber_id on purpose: a deleted reader simply no longer
-- matches when the worker joins subscribers, and bulk deletes do not get slower.
CREATE TABLE "email_send_recipients" (
    "send_id" UUID NOT NULL,
    "subscriber_id" UUID NOT NULL,

    CONSTRAINT "email_send_recipients_pkey" PRIMARY KEY ("send_id","subscriber_id")
);

-- AddForeignKey
ALTER TABLE "email_send_recipients" ADD CONSTRAINT "email_send_recipients_send_id_fkey" FOREIGN KEY ("send_id") REFERENCES "email_sends"("id") ON DELETE CASCADE ON UPDATE CASCADE;
