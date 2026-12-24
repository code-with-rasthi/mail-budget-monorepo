BEGIN;

CREATE FUNCTION check_segment_delivery_recipient() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM email_sends s
    WHERE s.id = NEW.send_id
      AND (cardinality(s.include_segments) > 0 OR cardinality(s.exclude_segments) > 0)
      AND NOT EXISTS (
        SELECT 1
        FROM email_deliveries d
        WHERE d.send_id = NEW.send_id AND d.subscriber_id = NEW.subscriber_id
      )
      AND NOT EXISTS (
        SELECT 1
        FROM email_send_recipients r
        WHERE r.send_id = NEW.send_id AND r.subscriber_id = NEW.subscriber_id
      )
  ) THEN
    RAISE EXCEPTION 'The subscriber is outside this email send''s fixed audience'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER check_segment_delivery_recipient
BEFORE INSERT ON email_deliveries
FOR EACH ROW EXECUTE FUNCTION check_segment_delivery_recipient();

COMMIT;
