-- Two records of the same person that were joined into one. The other one stays as it was, and leads
-- to the one that was kept. A merge cannot be undone, but this and `merge_id` say what came from where.
CREATE TABLE people.merge (
  id uuid PRIMARY KEY,
  -- The record that was kept at that time. It may have been joined with a further one since.
  kept_id uuid NOT NULL REFERENCES people.person,
  merged_id uuid NOT NULL CONSTRAINT merge_once UNIQUE REFERENCES people.person,
  -- How the officer knew that they are one person.
  reason text NOT NULL CHECK (reason <> ''),
  merged_at timestamptz NOT NULL,
  -- The account belongs to the identity module. Its username is kept as it was.
  merged_by uuid NOT NULL,
  username text NOT NULL,
  CHECK (kept_id <> merged_id)
);
GRANT SELECT, INSERT ON people.merge TO wbssms_app;

-- The record that everything about the person is in now. It is never itself merged into another: a
-- later merge changes this too.
ALTER TABLE people.person
  ADD COLUMN merged_into uuid REFERENCES people.person,
  ADD CONSTRAINT person_merged_into_another CHECK (merged_into <> id);
CREATE INDEX person_merged_into ON people.person (merged_into) WHERE merged_into IS NOT NULL;

-- Nobody must be found twice. So `people.person` is from now on a view of the records that count, and
-- no query can forget to leave out the others. A new column belongs into the table, and then into the
-- view: CREATE OR REPLACE VIEW people.person AS SELECT * FROM people.person_record WHERE ...
ALTER TABLE people.person RENAME TO person_record;
CREATE VIEW people.person AS SELECT * FROM people.person_record WHERE merged_into IS NULL;
GRANT SELECT, INSERT, UPDATE ON people.person TO wbssms_app;

-- What was changed about the other record before the merge, or did not agree with this one then.
ALTER TABLE people.detail_change ADD COLUMN merge_id uuid REFERENCES people.merge;
ALTER TABLE people.spiritual_change ADD COLUMN merge_id uuid REFERENCES people.merge;

-- What follows its owner. Everything else about a change stays as it is for ever.
GRANT UPDATE (person_id, merge_id) ON people.detail_change, people.spiritual_change TO wbssms_app;
GRANT UPDATE (person_id, given_by) ON people.consent TO wbssms_app;
