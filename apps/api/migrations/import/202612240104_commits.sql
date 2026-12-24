-- Rows enter the register when a Records Officer commits them, in one transaction for each commit.
CREATE TABLE import.commit (
  id uuid PRIMARY KEY,
  batch_id uuid NOT NULL REFERENCES import.batch,
  committed_at timestamptz NOT NULL,
  -- Belongs to the identity module. The username is that of the time.
  committed_by uuid NOT NULL,
  committed_by_username text NOT NULL,
  -- How many rows it was, how many of these people were new to the school or on record already, and
  -- how many guardians were recorded with them.
  rows integer NOT NULL,
  registered integer NOT NULL,
  on_record integer NOT NULL,
  guardians integer NOT NULL,
  CHECK (rows = registered + on_record AND rows > 0)
);
CREATE INDEX commit_batch ON import.commit (batch_id, committed_at);
GRANT SELECT, INSERT ON import.commit TO wbssms_app;

ALTER TABLE import.row
  ADD COLUMN commit_id uuid REFERENCES import.commit,
  -- Who the row is in the register, and their guardian if the row names one. They belong to the people
  -- module. These links are kept for ever.
  ADD COLUMN person_id uuid,
  ADD COLUMN guardian_id uuid,
  -- Whether the commit registered them, or they had been on record.
  ADD COLUMN outcome text CHECK (outcome IN ('registered', 'on_record')),
  DROP CONSTRAINT row_state_check,
  ADD CONSTRAINT row_state_check
    CHECK (state IN ('error', 'duplicate', 'ready', 'left_out', 'committed')),
  ADD CONSTRAINT row_committed CHECK (
    num_nonnulls(commit_id, person_id, outcome) = CASE state WHEN 'committed' THEN 3 ELSE 0 END
    AND (guardian_id IS NULL OR state = 'committed')),
  -- A row that no longer fits when it is committed becomes an error, and keeps what was understood.
  DROP CONSTRAINT row_record_unless_error,
  ADD CONSTRAINT row_record_unless_error CHECK (record IS NOT NULL OR state = 'error');
CREATE INDEX row_person ON import.row (person_id) WHERE person_id IS NOT NULL;
CREATE INDEX row_guardian ON import.row (guardian_id) WHERE guardian_id IS NOT NULL;
GRANT UPDATE (state, problems, commit_id, person_id, guardian_id, outcome)
  ON import.row TO wbssms_app;

-- What the officer decided about someone whom the row resembles.
ALTER TABLE import.possible_duplicate
  ADD COLUMN answer text CHECK (answer IN ('same', 'other')),
  ADD COLUMN answered_at timestamptz,
  ADD COLUMN answered_by uuid,
  ADD COLUMN answered_by_username text,
  ADD CONSTRAINT possible_duplicate_answered
    CHECK (num_nonnulls(answer, answered_at, answered_by, answered_by_username) IN (0, 4)),
  ADD CONSTRAINT possible_duplicate_no_question CHECK (NOT is_same OR answer IS NULL);
-- Nobody is the same as two people.
CREATE UNIQUE INDEX possible_duplicate_one_same ON import.possible_duplicate (row_id, about)
  WHERE answer = 'same';
CREATE INDEX possible_duplicate_other_row ON import.possible_duplicate (other_row_id)
  WHERE other_row_id IS NOT NULL;
GRANT UPDATE (answer, answered_at, answered_by, answered_by_username)
  ON import.possible_duplicate TO wbssms_app;
