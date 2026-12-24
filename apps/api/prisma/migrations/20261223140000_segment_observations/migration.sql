-- Keep the original send settings. Once tracking is interrupted, an absence
-- of events on older sends cannot establish that a reader never engaged.
ALTER TABLE email_sends
  ADD COLUMN opens_incomplete boolean NOT NULL DEFAULT false,
  ADD COLUMN clicks_incomplete boolean NOT NULL DEFAULT false;

CREATE FUNCTION mark_interrupted_tracking() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE email_sends SET
    opens_incomplete = opens_incomplete OR (track_opens IS TRUE AND NOT NEW.track_opens),
    clicks_incomplete = clicks_incomplete OR (track_clicks IS TRUE AND NOT NEW.track_clicks)
  WHERE publication_id = NEW.publication_id
    AND ((track_opens AND NOT NEW.track_opens AND NOT opens_incomplete)
      OR (track_clicks AND NOT NEW.track_clicks AND NOT clicks_incomplete));
  RETURN NULL;
END $$;

CREATE TRIGGER interrupted_tracking AFTER INSERT OR UPDATE OF track_opens, track_clicks ON email_settings
  FOR EACH ROW WHEN (NOT NEW.track_opens OR NOT NEW.track_clicks)
  EXECUTE FUNCTION mark_interrupted_tracking();

ALTER TABLE email_events
  ADD COLUMN last_opened_at timestamptz(3),
  ADD COLUMN received_at timestamptz(3);
ALTER TABLE email_events ALTER COLUMN received_at SET DEFAULT CURRENT_TIMESTAMP;

ALTER TABLE email_deliveries
  ADD COLUMN delivered_at timestamptz(3),
  ADD COLUMN opened_at timestamptz(3),
  ADD COLUMN last_opened_at timestamptz(3),
  ADD COLUMN clicked_at timestamptz(3),
  ADD COLUMN bounced_at timestamptz(3),
  ADD COLUMN complained_at timestamptz(3);

-- Reusable source for the backfill and for individual recipients. One click
-- per newsletter regardless of the number of eligible links.
CREATE VIEW segment_event_signals AS
SELECT send_id, subscriber_id,
  min(occurred_at) FILTER (WHERE type = 'DELIVERED') AS delivered_at,
  min(occurred_at) FILTER (WHERE type = 'OPENED') AS opened_at,
  max(greatest(occurred_at, last_opened_at)) FILTER (WHERE type = 'OPENED') AS last_opened_at,
  min(occurred_at) FILTER (WHERE type = 'CLICKED' AND url ~* '^https?://[^[:space:]/]+'
    AND url !~* '^https?://[^/]+/(v1/public/)?unsubscribe([/?#]|$)') AS clicked_at,
  min(occurred_at) FILTER (WHERE type = 'BOUNCED') AS bounced_at,
  min(occurred_at) FILTER (WHERE type = 'COMPLAINED') AS complained_at
FROM email_events
WHERE type <> 'UNSUBSCRIBED'
GROUP BY send_id, subscriber_id;

CREATE FUNCTION refresh_delivery_signals() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  sid uuid := COALESCE(NEW.send_id, OLD.send_id);
  rid uuid := COALESCE(NEW.subscriber_id, OLD.subscriber_id);
BEGIN
  UPDATE email_deliveries d
  SET (delivered_at, opened_at, last_opened_at, clicked_at, bounced_at, complained_at) = (
    SELECT delivered_at, opened_at, last_opened_at, clicked_at, bounced_at, complained_at
    FROM segment_event_signals WHERE send_id = sid AND subscriber_id = rid
  )
  WHERE d.send_id = sid AND d.subscriber_id = rid;
  RETURN NULL;
END $$;

CREATE TRIGGER delivery_signals AFTER INSERT OR DELETE OR UPDATE OF occurred_at, last_opened_at, type, url
  ON email_events FOR EACH ROW EXECUTE FUNCTION refresh_delivery_signals();
