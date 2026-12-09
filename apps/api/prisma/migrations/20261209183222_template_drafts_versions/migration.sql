-- DropIndex
DROP INDEX "templates_publication_id_kind_idx";

-- AlterTable
ALTER TABLE "posts" ADD COLUMN     "email_template_version_id" UUID;

-- AlterTable
ALTER TABLE "templates" ADD COLUMN     "catalog_key" TEXT,
ADD COLUMN     "draft_content" JSONB,
ADD COLUMN     "draft_name" TEXT,
ADD COLUMN     "draft_updated_at" TIMESTAMPTZ(3),
ADD COLUMN     "revision" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "source_version_id" UUID;

-- CreateTable
CREATE TABLE "template_versions" (
    "id" UUID NOT NULL,
    "template_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "content" JSONB NOT NULL,
    "schema_version" INTEGER NOT NULL,
    "created_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "template_versions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "template_versions_template_id_version_key" ON "template_versions"("template_id", "version");

-- CreateIndex
CREATE UNIQUE INDEX "templates_catalog_key_key" ON "templates"("catalog_key");

-- CreateIndex
CREATE INDEX "templates_publication_id_kind_is_archived_idx" ON "templates"("publication_id", "kind", "is_archived");

-- AddForeignKey
ALTER TABLE "templates" ADD CONSTRAINT "templates_source_version_id_fkey" FOREIGN KEY ("source_version_id") REFERENCES "template_versions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "template_versions" ADD CONSTRAINT "template_versions_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "templates"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "posts" ADD CONSTRAINT "posts_email_template_version_id_fkey" FOREIGN KEY ("email_template_version_id") REFERENCES "template_versions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

