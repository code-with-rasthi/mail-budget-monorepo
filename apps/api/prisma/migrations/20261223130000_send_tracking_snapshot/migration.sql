-- The tracking settings of an older newsletter cannot be inferred from today's settings.
ALTER TABLE "email_sends"
    ADD COLUMN "track_opens" BOOLEAN,
    ADD COLUMN "track_clicks" BOOLEAN;
