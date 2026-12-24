-- The change (a Form, a decision, or a period from the system itself) that took the place of a period
-- before it began. If that change is called off, the period is back.
ALTER TABLE membership.category_period ADD COLUMN replaced_by uuid;
ALTER TABLE membership.status_period ADD COLUMN replaced_by uuid;

-- A decision that was called off before it began. It stays on record.
CREATE TABLE membership.called_off (
  id uuid PRIMARY KEY,
  decision_id uuid NOT NULL CONSTRAINT called_off_once UNIQUE REFERENCES membership.decision,
  -- Why the HR Head called it off.
  reason text,
  decision_reference text,
  -- Or the decision that left nothing for this one to rest on, or that was called off with that effect.
  because_of uuid REFERENCES membership.decision,
  recorded_at timestamptz NOT NULL,
  CHECK (num_nonnulls(reason, because_of) = 1),
  CHECK (because_of IS NULL OR decision_reference IS NULL)
);
GRANT SELECT, INSERT ON membership.called_off TO wbssms_app;
