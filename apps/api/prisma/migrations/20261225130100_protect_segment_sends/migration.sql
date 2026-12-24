BEGIN;

CREATE FUNCTION check_email_send_audience() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM posts p
    WHERE p.id = NEW.post_id
      AND (
        p.email_audience IS NOT NULL
        OR cardinality(p.email_include_segments) > 0
        OR cardinality(p.email_exclude_segments) > 0
      )
      AND (
        (p.email_audience IS NOT NULL AND p.email_audience <> NEW.audience)
        OR p.email_include_segments IS DISTINCT FROM NEW.include_segments
        OR p.email_exclude_segments IS DISTINCT FROM NEW.exclude_segments
      )
  ) THEN
    RAISE EXCEPTION 'The email send must match the audience saved on its post'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER check_email_send_audience
BEFORE INSERT ON email_sends
FOR EACH ROW WHEN (NEW.post_id IS NOT NULL)
EXECUTE FUNCTION check_email_send_audience();

CREATE FUNCTION check_segment_send_lease() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.locked_until IS NULL OR NOT (
    (NEW.status = 'QUEUED' AND NEW.locked_until = TIMESTAMPTZ '9999-01-02 00:00:00+00')
    OR (
      NEW.locked_until >= TIMESTAMPTZ '3000-01-01 00:00:00+00'
      AND NEW.locked_until < TIMESTAMPTZ '9999-01-01 00:00:00+00'
    )
  ) THEN
    RAISE EXCEPTION 'A queued or sending segment email requires a protected lease'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER check_segment_send_lease
BEFORE INSERT OR UPDATE OF status, locked_until, include_segments, exclude_segments
ON email_sends
FOR EACH ROW WHEN (
  NEW.status IN ('QUEUED', 'SENDING')
  AND (cardinality(NEW.include_segments) > 0 OR cardinality(NEW.exclude_segments) > 0)
)
EXECUTE FUNCTION check_segment_send_lease();

COMMIT;
