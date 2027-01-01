-- Published articles by slug. Keep this statement alone: building concurrently lets writers publish meanwhile.
CREATE INDEX CONCURRENTLY "post_versions_slug_idx" ON "post_versions" ("slug");
