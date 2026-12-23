-- Two people who resemble each other, and of whom an officer decided that they are not the same. The
-- pair is not asked about again. Who decided is in the audit log.
CREATE TABLE people.not_duplicate (
  id uuid PRIMARY KEY,
  person_id uuid NOT NULL REFERENCES people.person,
  other_id uuid NOT NULL REFERENCES people.person,
  decided_at timestamptz NOT NULL,
  -- In one order only, so that a pair is there once.
  CHECK (person_id < other_id),
  UNIQUE (person_id, other_id)
);
CREATE INDEX not_duplicate_other ON people.not_duplicate (other_id);
GRANT SELECT, INSERT, UPDATE ON people.not_duplicate TO wbssms_app;
