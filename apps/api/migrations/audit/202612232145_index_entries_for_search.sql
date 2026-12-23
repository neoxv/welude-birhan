-- One for each filter of the audit log, in the order in which entries are listed.
CREATE INDEX ON audit.entry (recorded_at, sequence);
CREATE INDEX ON audit.entry (actor_id, recorded_at, sequence);
CREATE INDEX ON audit.entry (action, recorded_at, sequence);
CREATE INDEX ON audit.entry (record_type, recorded_at, sequence);
CREATE INDEX ON audit.entry (record_id, recorded_at, sequence);
CREATE INDEX ON audit.entry (person_id, recorded_at, sequence);
