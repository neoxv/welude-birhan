-- That a Learner has left the school or died. For a Member, a Status says so. Somebody can have several,
-- one after the other if they came back, or two at a time if two records of them were joined.
CREATE TABLE people.departure (
  id uuid PRIMARY KEY,
  person_id uuid NOT NULL REFERENCES people.person_record,
  kind text NOT NULL CHECK (kind IN ('left', 'died')),
  -- The first day on which they were no Learner any more, or the day of the death.
  starts_on date NOT NULL,
  reason text NOT NULL CHECK (reason <> ''),
  recorded_at timestamptz NOT NULL,
  -- The account, as wherever a decision is recorded.
  recorded_by uuid NOT NULL,
  -- The last day before they came back.
  ends_on date CHECK (ends_on >= starts_on),
  return_reason text CHECK (return_reason <> ''),
  returned_by uuid,
  -- It was recorded by mistake, and never counted.
  mistake_reason text CHECK (mistake_reason <> ''),
  mistaken_by uuid,
  CHECK (num_nulls(ends_on, return_reason, returned_by) IN (0, 3)),
  CHECK (num_nulls(mistake_reason, mistaken_by) IN (0, 2)),
  -- Nobody comes back from death. Whoever is said to have was never dead.
  CHECK (kind = 'left' OR ends_on IS NULL)
);
CREATE INDEX departure_person ON people.departure (person_id);
GRANT SELECT, INSERT, UPDATE ON people.departure TO wbssms_app;
