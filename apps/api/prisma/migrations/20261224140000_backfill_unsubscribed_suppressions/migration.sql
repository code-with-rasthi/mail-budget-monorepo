-- Upgrade unsubscribed readers with prior complaint or bounce events so suppression survives delete.
UPDATE subscribers s
SET status = ev.next_status,
    updated_at = now()
FROM (
  SELECT
    subscriber_id,
    CASE
      WHEN bool_or(type = 'COMPLAINED'::"EmailEventType") THEN 'COMPLAINED'::"SubscriberStatus"
      ELSE 'BOUNCED'::"SubscriberStatus"
    END AS next_status
  FROM email_events
  WHERE type IN ('COMPLAINED'::"EmailEventType", 'BOUNCED'::"EmailEventType")
  GROUP BY subscriber_id
) ev
WHERE s.id = ev.subscriber_id
  AND s.status = 'UNSUBSCRIBED'::"SubscriberStatus";
