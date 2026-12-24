-- Filled in when the Session closes, so that no later decision changes who was expected or in what
-- Section they were. Null until then.
ALTER TABLE attendance.record
  ADD COLUMN is_expected boolean,
  -- Belongs to the settings module. Also null for someone too young for any Section.
  ADD COLUMN section_id uuid,
  -- The last time a correction changed this record. How and when they were checked in stays as it was.
  ADD COLUMN corrected_at timestamptz,
  -- Null once a correction says that someone did not come who was not expected either.
  ALTER COLUMN status DROP NOT NULL,
  DROP CONSTRAINT record_check,
  ADD CONSTRAINT record_came_as_checked_in CHECK (
    corrected_at IS NOT NULL OR status IS NULL
    OR (method IS NOT NULL) = (status IN ('present', 'late'))
  );

-- What a record was before each correction. Nobody can change or delete it.
CREATE TABLE attendance.correction (
  id uuid PRIMARY KEY,
  record_id uuid NOT NULL REFERENCES attendance.record,
  -- Null where nothing was recorded.
  old_status text CHECK (old_status IN ('present', 'late', 'excused', 'absent')),
  new_status text CHECK (new_status IN ('present', 'late', 'excused', 'absent')),
  reason text NOT NULL CHECK (reason <> ''),
  corrected_at timestamptz NOT NULL,
  corrected_by uuid NOT NULL,
  corrected_by_username text NOT NULL,
  CHECK (old_status IS DISTINCT FROM new_status)
);
CREATE INDEX correction_record ON attendance.correction (record_id, corrected_at);
GRANT SELECT, INSERT ON attendance.correction TO wbssms_app;
