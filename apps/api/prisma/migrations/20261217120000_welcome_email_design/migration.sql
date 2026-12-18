-- Store editable welcome designs alongside the legacy plain-text settings.
ALTER TABLE "email_settings"
  ADD COLUMN "welcome_email_design" JSONB,
  ADD COLUMN "welcome_email_revision" INTEGER NOT NULL DEFAULT 0;
