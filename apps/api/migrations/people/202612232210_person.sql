-- Lets an exclusion constraint compare an id for equality beside a range of days.
CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE SCHEMA people;
GRANT USAGE ON SCHEMA people TO wbssms_app;

CREATE TABLE people.person (
  id uuid PRIMARY KEY,
  given_name text NOT NULL,
  father_name text NOT NULL,
  grandfather_name text NOT NULL,
  -- The day on which the person was registered to study or attend. Null for someone who is on record
  -- only for another person, such as a guardian, and of whom less has to be known.
  learner_from date,

  gender text CHECK (gender IN ('female', 'male')),
  birth_date date,
  birth_date_precision text CHECK (birth_date_precision IN ('day', 'month', 'year', 'age')),
  baptismal_name text,
  place_of_birth text,

  -- In the international format, the one to call first. Kept in the row, so that changing them is a
  -- change to the person like any other and nothing has to be deleted.
  phones text[] NOT NULL,
  sub_city text,
  woreda text,
  kebele text,
  house_number text,
  landmark text,
  emergency_name text,
  emergency_phone text CHECK (emergency_phone ~ '^\+[1-9][0-9]{7,14}$'),

  -- Items in the lists of the settings module.
  education_level_id uuid,
  field_of_study text,
  occupation_id uuid,
  employment_id uuid,
  skill_ids uuid[] NOT NULL,

  registered_at timestamptz NOT NULL,

  CHECK ((birth_date IS NULL) = (birth_date_precision IS NULL)),
  CHECK (learner_from IS NULL OR (gender IS NOT NULL AND birth_date IS NOT NULL)),
  CHECK ((emergency_name IS NULL) = (emergency_phone IS NULL)),
  CONSTRAINT person_phones_format
    CHECK (cardinality(phones) = 0
      OR array_to_string(phones, ',', '') ~ '^\+[1-9][0-9]{7,14}(,\+[1-9][0-9]{7,14})*$')
);
CREATE INDEX person_name ON people.person (given_name, father_name, grandfather_name, id);
-- Nothing about a person is ever deleted, so the application has no right to.
GRANT SELECT, INSERT, UPDATE ON people.person TO wbssms_app;

-- The Section a person belongs to from one day to another. Without a period, they have none.
CREATE TABLE people.section_period (
  id uuid PRIMARY KEY,
  person_id uuid NOT NULL REFERENCES people.person,
  -- Belongs to the settings module.
  section_id uuid NOT NULL,
  starts_on date NOT NULL,
  -- The last day; null while no end is known. A period that is replaced on its first day ends on the
  -- day before it: it stays on record and covers no day.
  ends_on date CHECK (ends_on >= starts_on - 1),
  CONSTRAINT section_period_overlap
    EXCLUDE USING gist (person_id WITH =, daterange(starts_on, ends_on + 1) WITH &&)
);
CREATE INDEX section_period_section ON people.section_period (section_id, starts_on);
GRANT SELECT, INSERT, UPDATE ON people.section_period TO wbssms_app;
