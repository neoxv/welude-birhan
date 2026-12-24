-- What an HR Head put right about a Membership, because it had been copied wrongly from the papers.
-- `changes` has the old and the new value of each fact, so the old one stays on record.
CREATE TABLE membership.correction (
  id uuid PRIMARY KEY,
  membership_id uuid NOT NULL REFERENCES membership.membership,
  kind text NOT NULL CHECK (kind IN ('paper_id', 'dates', 'form', 'taking_back')),
  reason text NOT NULL CHECK (reason <> ''),
  changes jsonb NOT NULL,
  recorded_at timestamptz NOT NULL,
  -- The account.
  recorded_by uuid NOT NULL
);
CREATE INDEX correction_membership ON membership.correction (membership_id);
GRANT SELECT, INSERT, UPDATE (membership_id) ON membership.correction TO wbssms_app;

-- A row that a correction set aside keeps what it said, and counts for nothing any more. Another one
-- takes its place, unless what it said was never so. The correction itself is stored last, when it is
-- known what is different.
ALTER TABLE membership.form
  ADD COLUMN corrected_in uuid REFERENCES membership.correction
    DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE membership.decision
  ADD COLUMN corrected_in uuid REFERENCES membership.correction
    DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE membership.category_period
  ADD COLUMN corrected_in uuid REFERENCES membership.correction
    DEFERRABLE INITIALLY DEFERRED,
  ADD CONSTRAINT category_period_corrected CHECK (corrected_in IS NULL OR ends_on < starts_on);
ALTER TABLE membership.status_period
  ADD COLUMN corrected_in uuid REFERENCES membership.correction
    DEFERRABLE INITIALLY DEFERRED,
  ADD CONSTRAINT status_period_corrected CHECK (corrected_in IS NULL OR ends_on < starts_on);
GRANT UPDATE (corrected_in) ON membership.form, membership.decision TO wbssms_app;

-- The day of joining can be corrected. The Member Number, which has its year, still never changes.
GRANT UPDATE (joined_on) ON membership.membership TO wbssms_app;
