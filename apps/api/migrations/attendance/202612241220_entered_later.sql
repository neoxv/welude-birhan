-- The attendance of a past Session can be entered from a paper list, for example after a power cut.
-- The Session keeps since when, by whom and why. `opened_at` is then that moment too, unless somebody
-- had opened it in time.
ALTER TABLE attendance.session
  ADD COLUMN entered_later_at timestamptz,
  -- The account, with the username of that moment.
  ADD COLUMN entered_later_by uuid,
  ADD COLUMN entered_later_by_username text,
  ADD COLUMN entered_later_reason text CHECK (entered_later_reason <> ''),
  ADD CONSTRAINT session_entered_later CHECK (
    num_nulls(entered_later_at, entered_later_by, entered_later_by_username, entered_later_reason)
      IN (0, 4)
    AND (entered_later_at IS NULL OR opened_at IS NOT NULL)
  );

ALTER TABLE attendance.record
  DROP CONSTRAINT record_reason_check,
  ADD CONSTRAINT record_reason_check
    CHECK (reason IN ('forgotten', 'lost', 'no_card', 'not_readable', 'paper_list'));
