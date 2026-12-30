CREATE INDEX group_state_events_retention_ix
    ON group_state_events (event_type, occurred_at_epoch_ms);

CREATE INDEX client_state_events_retention_ix
    ON client_state_events (event_type, occurred_at_epoch_ms);
