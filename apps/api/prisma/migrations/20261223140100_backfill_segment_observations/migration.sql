-- Install the trigger first. Merge concurrent observations without replacing newer timestamps.
UPDATE email_deliveries d SET
  delivered_at = least(d.delivered_at, e.delivered_at),
  opened_at = least(d.opened_at, e.opened_at),
  last_opened_at = greatest(d.last_opened_at, e.last_opened_at),
  clicked_at = least(d.clicked_at, e.clicked_at),
  bounced_at = least(d.bounced_at, e.bounced_at),
  complained_at = least(d.complained_at, e.complained_at)
FROM segment_event_signals e
WHERE e.send_id = d.send_id AND e.subscriber_id = d.subscriber_id;
