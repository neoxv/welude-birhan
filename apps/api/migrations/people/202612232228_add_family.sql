-- How two people are related: `relative_id` is the parent, guardian, spouse or sibling of `person_id`.
-- A change ends the tie and adds another, so that past ones stay on record.
CREATE TABLE people.family_tie (
  id uuid PRIMARY KEY,
  person_id uuid NOT NULL REFERENCES people.person,
  relative_id uuid NOT NULL REFERENCES people.person,
  -- An item in the relationships of the settings module.
  relationship_id uuid NOT NULL,
  -- The adult who is responsible for the person, whatever their relationship.
  is_primary_guardian boolean NOT NULL,
  added_at timestamptz NOT NULL,
  ended_at timestamptz CHECK (ended_at >= added_at),
  CONSTRAINT family_tie_to_oneself CHECK (person_id <> relative_id)
);
-- One tie for two people, whichever way round. So nobody is the guardian of their own guardian.
CREATE UNIQUE INDEX family_tie_once ON people.family_tie
  (least(person_id, relative_id), greatest(person_id, relative_id)) WHERE ended_at IS NULL;
CREATE UNIQUE INDEX family_tie_one_primary_guardian ON people.family_tie (person_id)
  WHERE is_primary_guardian AND ended_at IS NULL;
CREATE INDEX family_tie_person ON people.family_tie (person_id) WHERE ended_at IS NULL;
CREATE INDEX family_tie_relative ON people.family_tie (relative_id) WHERE ended_at IS NULL;
GRANT SELECT, INSERT, UPDATE ON people.family_tie TO wbssms_app;

-- That a guardian agreed to the school keeping a child's details. The latest one counts.
CREATE TABLE people.consent (
  id uuid PRIMARY KEY,
  person_id uuid NOT NULL REFERENCES people.person,
  given_by uuid NOT NULL REFERENCES people.person,
  given_on date NOT NULL,
  method text NOT NULL CHECK (method IN ('written', 'spoken', 'phone')),
  recorded_at timestamptz NOT NULL,
  CHECK (person_id <> given_by)
);
CREATE INDEX consent_person ON people.consent (person_id);
GRANT SELECT, INSERT ON people.consent TO wbssms_app;

-- Finds everyone with one of some phones: phones && ARRAY['+251911234567'].
CREATE INDEX person_phones ON people.person USING gin (phones);
