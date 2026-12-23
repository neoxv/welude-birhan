-- Lets an exclusion constraint compare an id for equality beside a range of days.
CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE SCHEMA membership;
GRANT USAGE ON SCHEMA membership TO wbssms_app;

CREATE TABLE membership.membership (
  id uuid PRIMARY KEY,
  -- Belongs to the people module.
  person_id uuid NOT NULL CONSTRAINT membership_once UNIQUE,
  -- Its Ethiopian year is in the Member Number.
  joined_on date NOT NULL,
  member_number text NOT NULL,
  -- The number on an old paper. The school may have given one twice, so it need not be unique.
  old_paper_id text
);
-- However a number is written, with a hyphen or without, it belongs to one Member.
CREATE UNIQUE INDEX member_number_unique ON membership.membership
  (replace(member_number, '-', ''));
CREATE INDEX membership_old_paper_id ON membership.membership (old_paper_id);
-- Nothing about a Membership is ever deleted, so the application has no right to.
GRANT SELECT, INSERT, UPDATE ON membership.membership TO wbssms_app;

-- The last number issued for each letter and year. The row is locked while one is issued.
CREATE TABLE membership.number_sequence (
  letter text NOT NULL,
  -- The two digits that are in the number, so that 1919 and 2019 share one sequence.
  year integer NOT NULL CHECK (year BETWEEN 0 AND 99),
  last_issued integer NOT NULL,
  PRIMARY KEY (letter, year)
);
GRANT SELECT, INSERT, UPDATE ON membership.number_sequence TO wbssms_app;

CREATE TABLE membership.form (
  id uuid PRIMARY KEY,
  membership_id uuid NOT NULL REFERENCES membership.membership,
  type text NOT NULL,
  filed_on date NOT NULL,
  recorded_at timestamptz NOT NULL,
  -- Of the first semester of Year 1 or of Year 2. False if an import had no proof of it.
  completion_verified boolean,
  former_school text,
  letter_reference text,
  believer_declared boolean,
  bylaws_accepted boolean,
  -- What proves the church education of clergy and deacons. Null for everyone else.
  church_education text,
  decision_reference text,
  CHECK (CASE type
    WHEN 'child' THEN
      num_nonnulls(completion_verified, former_school, letter_reference, believer_declared,
        bylaws_accepted, church_education, decision_reference) = 0
    WHEN 'temporary' THEN
      num_nonnulls(former_school, letter_reference) IN (0, 2)
      AND (completion_verified IS NULL) = (former_school IS NOT NULL)
      AND num_nonnulls(believer_declared, bylaws_accepted, church_education, decision_reference) = 0
    WHEN 'permanent' THEN
      completion_verified IS NOT NULL
      AND believer_declared IS TRUE AND bylaws_accepted IS TRUE
      AND num_nonnulls(former_school, letter_reference, decision_reference) = 0
    WHEN 'honorary' THEN
      decision_reference IS NOT NULL
      AND num_nonnulls(completion_verified, former_school, letter_reference, believer_declared,
        bylaws_accepted, church_education) = 0
    ELSE false
  END)
);
CREATE INDEX form_membership ON membership.form (membership_id);
GRANT SELECT, INSERT ON membership.form TO wbssms_app;

-- Which Category and which Status a Membership had, from one day to another. For both, `ends_on` is
-- the last day, or null while no end is known. A period that is replaced before it began ends on the
-- day before it: it stays on record and covers no day.
CREATE TABLE membership.category_period (
  id uuid PRIMARY KEY,
  membership_id uuid NOT NULL REFERENCES membership.membership,
  category text NOT NULL
    CHECK (category IN ('child', 'candidate', 'regular', 'special_regular', 'honorary')),
  starts_on date NOT NULL,
  ends_on date CHECK (ends_on >= starts_on - 1),
  -- The Form that led to it, if one did.
  form_id uuid REFERENCES membership.form,
  CONSTRAINT category_period_overlap
    EXCLUDE USING gist (membership_id WITH =, daterange(starts_on, ends_on + 1) WITH &&)
);
GRANT SELECT, INSERT, UPDATE ON membership.category_period TO wbssms_app;

CREATE TABLE membership.status_period (
  id uuid PRIMARY KEY,
  membership_id uuid NOT NULL REFERENCES membership.membership,
  status text NOT NULL
    CHECK (status IN ('probation', 'active', 'on_leave', 'suspended', 'terminated')),
  starts_on date NOT NULL,
  -- Whoever stores an end also stores the period that follows it.
  ends_on date CHECK (ends_on >= starts_on - 1),
  -- The last day of a Probation of fixed length. The Status lasts on after it, until a Permanent
  -- Form is filed; only then does the period get an end.
  probation_ends_on date CHECK (probation_ends_on >= starts_on),
  form_id uuid REFERENCES membership.form,
  CHECK (status = 'probation' OR probation_ends_on IS NULL),
  CONSTRAINT status_period_overlap
    EXCLUDE USING gist (membership_id WITH =, daterange(starts_on, ends_on + 1) WITH &&)
);
GRANT SELECT, INSERT, UPDATE ON membership.status_period TO wbssms_app;
