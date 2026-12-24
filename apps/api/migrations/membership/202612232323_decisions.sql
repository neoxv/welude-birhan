-- What the HR Head recorded of a decision that the school made on paper about a Membership. A move to
-- another Section belongs to the person, and so to the people module.
CREATE TABLE membership.decision (
  id uuid PRIMARY KEY,
  membership_id uuid NOT NULL REFERENCES membership.membership,
  -- Which of the two it changed, and to what.
  status text CHECK (status IN ('probation', 'active', 'on_leave', 'suspended', 'terminated')),
  category text CHECK (category = 'special_regular'),
  starts_on date NOT NULL,
  -- The last day that was decided. The Status may have ended earlier, through a later decision.
  ends_on date CHECK (ends_on >= starts_on),
  -- An item in a list of the settings module.
  termination_reason_id uuid,
  reason text,
  decision_reference text,
  letter_reference text,
  recorded_at timestamptz NOT NULL,
  CHECK (num_nonnulls(status, category) = 1),
  CHECK (ends_on IS NULL OR status IN ('on_leave', 'suspended', 'probation')),
  CHECK ((termination_reason_id IS NOT NULL) = (status IS NOT DISTINCT FROM 'terminated')),
  CHECK (letter_reference IS NULL OR status = 'terminated'),
  CHECK (status IS DISTINCT FROM 'suspended'
    OR num_nonnulls(ends_on, reason, decision_reference) = 3),
  CHECK (status IS DISTINCT FROM 'probation' OR decision_reference IS NOT NULL)
);
CREATE INDEX decision_membership ON membership.decision (membership_id);
GRANT SELECT, INSERT ON membership.decision TO wbssms_app;

-- A period comes from a Form or from a decision, if not from the system itself.
ALTER TABLE membership.category_period
  ADD COLUMN decision_id uuid REFERENCES membership.decision,
  ADD CONSTRAINT category_period_source CHECK (num_nonnulls(form_id, decision_id) <= 1);
ALTER TABLE membership.status_period
  ADD COLUMN decision_id uuid REFERENCES membership.decision,
  ADD CONSTRAINT status_period_source CHECK (num_nonnulls(form_id, decision_id) <= 1);
