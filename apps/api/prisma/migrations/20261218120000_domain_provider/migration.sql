-- Custom website domains are hosted through Cloudflare for SaaS: keep its
-- custom hostname id and the latest verification problem shown to the writer.
ALTER TABLE "domains" ADD COLUMN "provider_id" TEXT,
ADD COLUMN "last_error" TEXT;

CREATE UNIQUE INDEX "domains_provider_id_key" ON "domains"("provider_id");
