-- The attendance of the whole school in one Ethiopian month, for whoever may see totals but no names.
-- Written once, when nothing more is to come, and never changed: a number that moves with a merge, a
-- correction or a late closing would tell of a single person.
CREATE TABLE attendance.school_month (
  first_day date PRIMARY KEY,
  sessions integer NOT NULL,
  came integer NOT NULL,
  did_not_come integer NOT NULL,
  visits integer NOT NULL,
  -- How many different people were expected at least once.
  people_expected integer NOT NULL,
  stored_at timestamptz NOT NULL
);
GRANT SELECT, INSERT ON attendance.school_month TO wbssms_app;
