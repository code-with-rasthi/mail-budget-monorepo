-- AlterTable
ALTER TABLE "posts" DROP COLUMN "content",
DROP COLUMN "content_schema_version",
DROP COLUMN "subtitle",
ADD COLUMN     "body" JSONB NOT NULL,
ADD COLUMN     "body_schema_version" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "email_layout" JSONB,
ADD COLUMN     "email_preheader" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "email_subject" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "featured" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "published_version_id" UUID,
ADD COLUMN     "reading_minutes" INTEGER,
ADD COLUMN     "review_requested_at" TIMESTAMPTZ(3),
ALTER COLUMN "excerpt" SET NOT NULL,
ALTER COLUMN "excerpt" SET DEFAULT '';

-- CreateTable
CREATE TABLE "post_versions" (
    "id" UUID NOT NULL,
    "post_id" UUID NOT NULL,
    "source_version" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "excerpt" TEXT NOT NULL,
    "cover_asset_id" UUID,
    "body" JSONB NOT NULL,
    "body_schema_version" INTEGER NOT NULL,
    "email_subject" TEXT NOT NULL,
    "email_preheader" TEXT NOT NULL,
    "email_layout" JSONB,
    "featured" BOOLEAN NOT NULL,
    "reading_minutes" INTEGER,
    "seo_title" TEXT,
    "seo_description" TEXT,
    "authors" JSONB NOT NULL,
    "categories" JSONB NOT NULL,
    "published_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "post_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "categories" (
    "id" UUID NOT NULL,
    "publication_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "post_categories" (
    "post_id" UUID NOT NULL,
    "category_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,

    CONSTRAINT "post_categories_pkey" PRIMARY KEY ("post_id","category_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "post_versions_post_id_source_version_key" ON "post_versions"("post_id", "source_version");

-- CreateIndex
CREATE UNIQUE INDEX "categories_publication_id_slug_key" ON "categories"("publication_id", "slug");

-- CreateIndex
CREATE INDEX "post_categories_category_id_idx" ON "post_categories"("category_id");

-- CreateIndex
CREATE UNIQUE INDEX "post_categories_post_id_position_key" ON "post_categories"("post_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "posts_published_version_id_key" ON "posts"("published_version_id");

-- CreateIndex
CREATE INDEX "posts_publication_id_deleted_at_updated_at_idx" ON "posts"("publication_id", "deleted_at", "updated_at");

-- AddForeignKey
ALTER TABLE "posts" ADD CONSTRAINT "posts_published_version_id_fkey" FOREIGN KEY ("published_version_id") REFERENCES "post_versions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "post_versions" ADD CONSTRAINT "post_versions_post_id_fkey" FOREIGN KEY ("post_id") REFERENCES "posts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "categories" ADD CONSTRAINT "categories_publication_id_fkey" FOREIGN KEY ("publication_id") REFERENCES "publications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "post_categories" ADD CONSTRAINT "post_categories_post_id_fkey" FOREIGN KEY ("post_id") REFERENCES "posts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "post_categories" ADD CONSTRAINT "post_categories_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "categories"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

