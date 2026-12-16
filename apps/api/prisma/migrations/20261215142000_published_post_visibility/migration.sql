ALTER TABLE "post_versions"
ADD COLUMN "publish_on_web" BOOLEAN,
ADD COLUMN "audience" "PostAudience";

-- A draft can change after publication. Backfill only when its revision is
-- exactly the one that produced the live snapshot.
UPDATE "post_versions" AS "version"
SET "publish_on_web" = "post"."publish_on_web",
    "audience" = "post"."audience"
FROM "posts" AS "post"
WHERE "post"."published_version_id" = "version"."id"
  AND "version"."source_version" = "post"."version";
