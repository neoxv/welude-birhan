-- A Records Officer asks the HR Heads to decide about two people who are not in their list by
-- themselves: an officer took them for two people before, or their names are not alike.
CREATE TABLE merging.hr_head_request (
  id uuid PRIMARY KEY,
  -- People, whose records belong to the people module. `one_id` is the lesser of the two.
  one_id uuid NOT NULL,
  other_id uuid NOT NULL,
  recorded_at timestamptz NOT NULL,
  recorded_by uuid NOT NULL,
  -- When an officer said after it that they are two people.
  withdrawn_at timestamptz,
  CHECK (one_id < other_id)
);
CREATE UNIQUE INDEX hr_head_request_once ON merging.hr_head_request (one_id, other_id)
  WHERE withdrawn_at IS NULL;
GRANT SELECT, INSERT, UPDATE ON merging.hr_head_request TO wbssms_app;
