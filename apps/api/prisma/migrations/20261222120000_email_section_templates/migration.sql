CREATE TABLE "email_section_templates" (
    "id" UUID NOT NULL,
    "publication_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "section" JSONB NOT NULL,
    "include_content" BOOLEAN NOT NULL,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "email_section_templates_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "email_section_templates_publication_id_created_at_id_idx"
    ON "email_section_templates"("publication_id", "created_at", "id");

ALTER TABLE "email_section_templates" ADD CONSTRAINT "email_section_templates_publication_id_fkey"
    FOREIGN KEY ("publication_id") REFERENCES "publications"("id") ON DELETE CASCADE ON UPDATE CASCADE;
