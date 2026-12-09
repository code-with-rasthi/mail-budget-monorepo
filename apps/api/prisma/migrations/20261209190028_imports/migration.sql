-- CreateEnum
CREATE TYPE "ImportItemKind" AS ENUM ('WEBSITE', 'AUTHOR', 'POST', 'TEMPLATE');

-- AlterTable
ALTER TABLE "post_versions" ADD COLUMN     "cover_url" TEXT;

-- AlterTable
ALTER TABLE "posts" ADD COLUMN     "cover_url" TEXT;

-- CreateTable
CREATE TABLE "import_runs" (
    "id" UUID NOT NULL,
    "publication_id" UUID NOT NULL,
    "user_id" UUID,
    "source" JSONB NOT NULL,
    "report" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "import_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "imported_items" (
    "id" UUID NOT NULL,
    "publication_id" UUID NOT NULL,
    "import_run_id" UUID NOT NULL,
    "kind" "ImportItemKind" NOT NULL,
    "source_id" TEXT NOT NULL,
    "target_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "imported_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "import_runs_publication_id_created_at_idx" ON "import_runs"("publication_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "imported_items_publication_id_kind_source_id_key" ON "imported_items"("publication_id", "kind", "source_id");

-- AddForeignKey
ALTER TABLE "import_runs" ADD CONSTRAINT "import_runs_publication_id_fkey" FOREIGN KEY ("publication_id") REFERENCES "publications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imported_items" ADD CONSTRAINT "imported_items_publication_id_fkey" FOREIGN KEY ("publication_id") REFERENCES "publications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "imported_items" ADD CONSTRAINT "imported_items_import_run_id_fkey" FOREIGN KEY ("import_run_id") REFERENCES "import_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

