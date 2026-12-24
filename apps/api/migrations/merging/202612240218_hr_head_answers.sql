CREATE SCHEMA merging;
GRANT USAGE ON SCHEMA merging TO wbssms_app;

-- What an HR Head who is neither of the two people says before their records are joined: that they can
-- be, and whose Category and Status are right if the two do not agree. The latest one counts, as long
-- as nothing else has happened to either that everyone can see.
CREATE TABLE merging.hr_head_answer (
  id uuid PRIMARY KEY,
  -- People, whose records belong to the people module. `one_id` is the lesser of the two.
  one_id uuid NOT NULL,
  other_id uuid NOT NULL,
  -- One of the two people. Null if they agreed.
  right_id uuid,
  -- The ids of all changes that were on record, planned ones too: Forms, decisions, Section periods.
  seen uuid[] NOT NULL,
  -- Those among them that were still to come and would have taken effect.
  planned uuid[] NOT NULL,
  -- Those among them of which it was known that an account of the other person had recorded them.
  by_the_other uuid[] NOT NULL,
  reason text NOT NULL CHECK (reason <> ''),
  decision_reference text,
  -- Tells apart two answers of the same moment.
  sequence bigint GENERATED ALWAYS AS IDENTITY,
  recorded_at timestamptz NOT NULL,
  recorded_by uuid NOT NULL,
  CHECK (one_id < other_id),
  CHECK (right_id IN (one_id, other_id))
);
CREATE INDEX hr_head_answer_pair ON merging.hr_head_answer (one_id, other_id);
GRANT SELECT, INSERT ON merging.hr_head_answer TO wbssms_app;
