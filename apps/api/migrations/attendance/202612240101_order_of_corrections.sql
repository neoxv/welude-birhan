-- The order in which corrections were made. Two can have the same time, and a clock can be put back.
-- Those already on record are numbered as they are stored, which is that order: none is ever deleted.
ALTER TABLE attendance.correction ADD COLUMN sequence bigint GENERATED ALWAYS AS IDENTITY;
CREATE INDEX correction_in_order ON attendance.correction (record_id, sequence);
DROP INDEX attendance.correction_record;
