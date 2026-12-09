-- CreateEnum
CREATE TYPE "WebsitePartKind" AS ENUM ('HEADER', 'FOOTER', 'ARTICLE_LAYOUT');

-- AlterTable
ALTER TABLE "website_pages" DROP COLUMN "published",
DROP COLUMN "published_at",
DROP COLUMN "published_by_id",
ADD COLUMN     "position" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "websites" ADD COLUMN     "published_version_id" UUID,
ADD COLUMN     "revision" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "template_version_id" UUID;

-- CreateTable
CREATE TABLE "website_parts" (
    "id" UUID NOT NULL,
    "website_id" UUID NOT NULL,
    "kind" "WebsitePartKind" NOT NULL,
    "draft" JSONB NOT NULL,
    "schema_version" INTEGER NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updated_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "website_parts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "website_versions" (
    "id" UUID NOT NULL,
    "website_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "source_revision" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL,
    "published_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "website_versions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "website_parts_website_id_kind_key" ON "website_parts"("website_id", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "website_versions_website_id_number_key" ON "website_versions"("website_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "websites_published_version_id_key" ON "websites"("published_version_id");

-- AddForeignKey
ALTER TABLE "websites" ADD CONSTRAINT "websites_template_version_id_fkey" FOREIGN KEY ("template_version_id") REFERENCES "template_versions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "websites" ADD CONSTRAINT "websites_published_version_id_fkey" FOREIGN KEY ("published_version_id") REFERENCES "website_versions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "website_parts" ADD CONSTRAINT "website_parts_website_id_fkey" FOREIGN KEY ("website_id") REFERENCES "websites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "website_versions" ADD CONSTRAINT "website_versions_website_id_fkey" FOREIGN KEY ("website_id") REFERENCES "websites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

