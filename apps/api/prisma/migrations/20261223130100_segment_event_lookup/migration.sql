-- Keep this concurrent build in a standalone migration so event ingestion can continue.
CREATE INDEX CONCURRENTLY "email_events_send_id_subscriber_id_type_idx"
    ON "email_events" ("send_id", "subscriber_id", "type");
