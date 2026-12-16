ALTER TABLE "email_settings"
ADD COLUMN "welcome_email_enabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "welcome_email_subject" TEXT NOT NULL DEFAULT '',
ADD COLUMN "welcome_email_body" TEXT NOT NULL DEFAULT '';
