CREATE SCHEMA audit;
GRANT USAGE ON SCHEMA audit TO wbssms_app;

CREATE TABLE audit.entry (
  id uuid PRIMARY KEY,
  -- The order in which entries were written, for those with the same time.
  sequence bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  recorded_at timestamptz NOT NULL,
  -- Who did it; null for the system itself and for people who have not signed in.
  actor_id uuid,
  -- As it was at the time.
  actor_username text,
  action text NOT NULL,
  record_type text,
  record_id text,
  -- The Person whom the entry is about, whatever kind of record it was.
  person_id uuid,
  -- By field: {"old": ..., "new": ...}, or {"sensitive": true} where the values are not kept.
  changes jsonb NOT NULL,
  details jsonb NOT NULL,
  CHECK ((record_type IS NULL) = (record_id IS NULL)),
  CHECK ((actor_id IS NULL) = (actor_username IS NULL))
);
-- Entries can be added and read, and nothing else.
GRANT SELECT, INSERT ON audit.entry TO wbssms_app;
