-- Only adds things: the version that is running keeps working while this is applied.

-- A post is emailed once. A canceled send never emailed anyone, so it doesn't count.
CREATE UNIQUE INDEX "email_sends_post_id_once_key" ON "email_sends"("post_id") WHERE "status" <> 'CANCELED';

-- CreateTable
CREATE TABLE "email_send_plans" (
    "send_id" UUID NOT NULL,
    "time_zone" TEXT,
    "template_version_id" UUID,

    CONSTRAINT "email_send_plans_pkey" PRIMARY KEY ("send_id")
);

-- CreateTable
CREATE TABLE "test_emails" (
    "id" BIGSERIAL NOT NULL,
    "publication_id" UUID NOT NULL,
    "user_id" UUID,
    "email" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "test_emails_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "test_emails_publication_id_created_at_idx" ON "test_emails"("publication_id", "created_at");

-- CreateIndex
CREATE INDEX "test_emails_email_created_at_idx" ON "test_emails"("email", "created_at");

-- AddForeignKey
ALTER TABLE "email_send_plans" ADD CONSTRAINT "email_send_plans_send_id_fkey" FOREIGN KEY ("send_id") REFERENCES "email_sends"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "test_emails" ADD CONSTRAINT "test_emails_publication_id_fkey" FOREIGN KEY ("publication_id") REFERENCES "publications"("id") ON DELETE CASCADE ON UPDATE CASCADE;
