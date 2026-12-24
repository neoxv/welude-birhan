-- A code that works beside the one that is printed: someone whose two records were joined may still
-- have two cards. Cancelling one cancels both, because nobody can tell which card was lost.
ALTER TABLE cards.code ADD COLUMN is_extra boolean NOT NULL DEFAULT false;
DROP INDEX cards.code_one_active;
CREATE UNIQUE INDEX code_one_active ON cards.code (person_id)
  WHERE cancelled_at IS NULL AND NOT is_extra;
GRANT UPDATE (is_extra) ON cards.code TO wbssms_app;
