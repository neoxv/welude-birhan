-- Counts the changes to the details of a person, so that a save which started from an older state of
-- the record can be refused.
ALTER TABLE people.person ADD COLUMN version integer NOT NULL DEFAULT 1;

-- Every save that changed the details of a person, with the old and the new values. The audit log
-- shows Auditors only which details changed; these are for those who may see the person.
CREATE TABLE people.detail_change (
  id uuid PRIMARY KEY,
  -- The order in which they were saved.
  sequence bigint GENERATED ALWAYS AS IDENTITY,
  person_id uuid NOT NULL REFERENCES people.person,
  changed_at timestamptz NOT NULL,
  -- The account belongs to the identity module. Its username is kept as it was.
  changed_by uuid NOT NULL,
  username text NOT NULL,
  -- Null if nothing was lost, because what was missing was filled in.
  reason text,
  changes jsonb NOT NULL
);
CREATE INDEX detail_change_person ON people.detail_change (person_id, sequence);
GRANT SELECT, INSERT ON people.detail_change TO wbssms_app;

-- Confessor father and repentance status, for HR alone. The application encrypts them, so that they
-- stay secret in a copy of the database.
CREATE TABLE people.spiritual_details (
  person_id uuid PRIMARY KEY REFERENCES people.person,
  -- A count of its own, because that of the person would show others that these changed.
  version integer NOT NULL,
  encrypted text NOT NULL
);
GRANT SELECT, INSERT, UPDATE ON people.spiritual_details TO wbssms_app;

-- The same for past values. The reason is encrypted with them.
CREATE TABLE people.spiritual_change (
  id uuid PRIMARY KEY,
  sequence bigint GENERATED ALWAYS AS IDENTITY,
  person_id uuid NOT NULL REFERENCES people.person,
  changed_at timestamptz NOT NULL,
  changed_by uuid NOT NULL,
  username text NOT NULL,
  encrypted text NOT NULL
);
CREATE INDEX spiritual_change_person ON people.spiritual_change (person_id, sequence);
GRANT SELECT, INSERT ON people.spiritual_change TO wbssms_app;
