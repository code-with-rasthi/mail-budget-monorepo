ALTER TABLE "websites"
  ADD COLUMN "subscriber_onboarding_enabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "subscriber_onboarding_page_id" UUID;

CREATE UNIQUE INDEX "websites_subscriber_onboarding_page_id_key"
  ON "websites"("subscriber_onboarding_page_id");

ALTER TABLE "websites"
  ADD CONSTRAINT "websites_subscriber_onboarding_page_id_fkey"
  FOREIGN KEY ("subscriber_onboarding_page_id") REFERENCES "website_pages"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
