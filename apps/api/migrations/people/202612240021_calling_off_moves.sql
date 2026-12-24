-- The move that took the place of this one before it began. If it is called off, this one is back.
ALTER TABLE people.section_period ADD COLUMN replaced_by uuid;

-- A move to another Section that was called off before it began. It stays on record.
CREATE TABLE people.called_off_move (
  id uuid PRIMARY KEY,
  section_period_id uuid NOT NULL CONSTRAINT called_off_move_once UNIQUE
    REFERENCES people.section_period,
  reason text NOT NULL,
  decision_reference text,
  recorded_at timestamptz NOT NULL
);
GRANT SELECT, INSERT ON people.called_off_move TO wbssms_app;
