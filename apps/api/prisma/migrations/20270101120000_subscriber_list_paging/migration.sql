CREATE INDEX CONCURRENTLY "subscribers_publication_id_subscribed_at_id_idx"
    ON "subscribers" ("publication_id", "subscribed_at" DESC, "id" DESC);
