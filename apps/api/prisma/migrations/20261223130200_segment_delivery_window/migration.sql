-- Support narrow send-time cohorts before looking up recipient events.
CREATE INDEX CONCURRENTLY "email_deliveries_sent_at_send_id_subscriber_id_idx"
    ON "email_deliveries" ("sent_at", "send_id", "subscriber_id");
