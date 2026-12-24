-- The last day on which a closed Session can be corrected is fixed when it closes: its own day at the
-- school, and as many days more as the setting says at that moment. So a later change of the setting
-- neither unlocks nor locks a Session, and the month that is stored for Auditors stays what the
-- reports of the officers say.
-- A Session that was closed before this has no such day yet. The number of days is a setting, which
-- belongs to another module, so the daily job gives it one by the same rule (`SchoolMonths`).
ALTER TABLE attendance.session
  ADD COLUMN last_day_to_correct date,
  ADD CONSTRAINT session_last_day_to_correct
    CHECK (last_day_to_correct IS NULL OR closed_at IS NOT NULL);
