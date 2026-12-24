-- A Form that was recorded with a date in an earlier Ethiopian year, for somebody who was on record
-- already. It counts at once, and an HR Head compares the date with the paper afterwards.
ALTER TABLE membership.form ADD COLUMN is_date_to_check boolean NOT NULL DEFAULT false;
CREATE INDEX form_date_to_check ON membership.form (membership_id) WHERE is_date_to_check;
GRANT UPDATE (is_date_to_check) ON membership.form TO wbssms_app;
