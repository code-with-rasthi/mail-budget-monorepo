DROP TRIGGER delivery_signals ON email_events;

CREATE TRIGGER delivery_signals AFTER INSERT OR DELETE OR UPDATE OF occurred_at, last_opened_at, type, url
  ON email_events FOR EACH ROW
  WHEN (current_setting('app.skip_delivery_signals', true) IS DISTINCT FROM 'on')
  EXECUTE FUNCTION refresh_delivery_signals();
