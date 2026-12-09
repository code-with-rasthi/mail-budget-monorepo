-- DropForeignKey
ALTER TABLE "form_submissions" DROP CONSTRAINT "form_submissions_page_id_fkey";

-- DropIndex
DROP INDEX "form_submissions_publication_id_form_id_created_at_idx";

-- AlterTable
ALTER TABLE "form_submissions" DROP COLUMN "page_id",
ADD COLUMN     "form_version_id" UUID NOT NULL,
ADD COLUMN     "idempotency_key" TEXT,
ADD COLUMN     "ip_hash" TEXT,
ADD COLUMN     "user_agent" TEXT,
DROP COLUMN "form_id",
ADD COLUMN     "form_id" UUID NOT NULL;

-- CreateTable
CREATE TABLE "forms" (
    "id" UUID NOT NULL,
    "publication_id" UUID NOT NULL,
    "website_id" UUID NOT NULL,
    "page_id" UUID,
    "block_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "is_live" BOOLEAN NOT NULL DEFAULT true,
    "accepting_submissions" BOOLEAN NOT NULL DEFAULT true,
    "current_version_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "forms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "form_versions" (
    "id" UUID NOT NULL,
    "form_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "definition" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "form_versions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "forms_current_version_id_key" ON "forms"("current_version_id");

-- CreateIndex
CREATE INDEX "forms_publication_id_is_live_idx" ON "forms"("publication_id", "is_live");

-- CreateIndex
CREATE UNIQUE INDEX "forms_page_id_block_id_key" ON "forms"("page_id", "block_id");

-- CreateIndex
CREATE UNIQUE INDEX "form_versions_form_id_version_key" ON "form_versions"("form_id", "version");

-- CreateIndex
CREATE INDEX "form_submissions_form_id_created_at_idx" ON "form_submissions"("form_id", "created_at");

-- CreateIndex
CREATE INDEX "form_submissions_publication_id_created_at_idx" ON "form_submissions"("publication_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "form_submissions_form_id_idempotency_key_key" ON "form_submissions"("form_id", "idempotency_key");

-- AddForeignKey
ALTER TABLE "forms" ADD CONSTRAINT "forms_publication_id_fkey" FOREIGN KEY ("publication_id") REFERENCES "publications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "forms" ADD CONSTRAINT "forms_website_id_fkey" FOREIGN KEY ("website_id") REFERENCES "websites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "forms" ADD CONSTRAINT "forms_page_id_fkey" FOREIGN KEY ("page_id") REFERENCES "website_pages"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "forms" ADD CONSTRAINT "forms_current_version_id_fkey" FOREIGN KEY ("current_version_id") REFERENCES "form_versions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "form_versions" ADD CONSTRAINT "form_versions_form_id_fkey" FOREIGN KEY ("form_id") REFERENCES "forms"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "form_submissions" ADD CONSTRAINT "form_submissions_form_id_fkey" FOREIGN KEY ("form_id") REFERENCES "forms"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "form_submissions" ADD CONSTRAINT "form_submissions_form_version_id_fkey" FOREIGN KEY ("form_version_id") REFERENCES "form_versions"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

