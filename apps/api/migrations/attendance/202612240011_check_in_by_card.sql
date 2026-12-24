-- People can also be checked in by scanning their Member Card, which needs no reason.
ALTER TABLE attendance.record
  DROP CONSTRAINT record_method_check,
  ADD CONSTRAINT record_method_check CHECK (method IN ('name', 'card'));
