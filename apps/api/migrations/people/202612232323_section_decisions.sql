-- Why the school moved a person to this Section, if a decision did. All three are null for the
-- Section that they were given when they were registered.
ALTER TABLE people.section_period
  ADD COLUMN reason text,
  ADD COLUMN decision_reference text,
  ADD COLUMN decided_at timestamptz,
  ADD CONSTRAINT section_period_decision
    CHECK (decided_at IS NOT NULL OR num_nonnulls(reason, decision_reference) = 0);
