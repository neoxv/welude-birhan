-- Where two records of one person were at the same Session, one counts and the other says nothing any
-- more. This keeps what it said, for whoever has to find out later.
ALTER TABLE attendance.record
  ADD COLUMN status_before_merge text
    CHECK (status_before_merge IN ('present', 'late', 'excused', 'absent')),
  ADD CONSTRAINT record_silenced_by_merge CHECK (status_before_merge IS NULL OR status IS NULL);
