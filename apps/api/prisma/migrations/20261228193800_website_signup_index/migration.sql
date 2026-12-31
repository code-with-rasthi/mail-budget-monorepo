-- Recent website signups of a publication, without blocking new signups while it is built.
CREATE INDEX CONCURRENTLY "subscribers_publication_id_source_created_at_idx"
    ON "subscribers" ("publication_id", "source", "created_at");
