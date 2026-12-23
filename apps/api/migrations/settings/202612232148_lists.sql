CREATE TABLE settings.list_item (
  id uuid PRIMARY KEY,
  list text NOT NULL,
  -- Leads to the translations of the name, and is what rules know the item by. Null if added later.
  code text,
  name text NOT NULL,
  position integer NOT NULL,
  -- A rule depends on it, so it must stay.
  fixed boolean NOT NULL DEFAULT false,
  retired boolean NOT NULL DEFAULT false,
  UNIQUE (list, code),
  CHECK (NOT (fixed AND retired)),
  CHECK (NOT fixed OR code IS NOT NULL)
);
CREATE UNIQUE INDEX list_item_name_unique ON settings.list_item (list, lower(name));
-- Past records name items, so none is ever deleted.
GRANT SELECT, INSERT, UPDATE ON settings.list_item TO wbssms_app;

INSERT INTO settings.list_item (id, list, code, name, position, fixed) VALUES
  (gen_random_uuid(), 'relationships', 'guardian', 'Guardian', 1, false),
  (gen_random_uuid(), 'relationships', 'parent', 'Parent', 2, false),
  (gen_random_uuid(), 'relationships', 'spouse', 'Spouse', 3, false),
  (gen_random_uuid(), 'relationships', 'sibling', 'Sibling', 4, false),
  (gen_random_uuid(), 'education_levels', 'none', 'None', 1, false),
  (gen_random_uuid(), 'education_levels', 'pre_school', 'Pre-school', 2, false),
  (gen_random_uuid(), 'education_levels', 'primary', 'Primary school', 3, false),
  (gen_random_uuid(), 'education_levels', 'secondary', 'Secondary school', 4, false),
  (gen_random_uuid(), 'education_levels', 'certificate', 'Certificate or diploma', 5, false),
  (gen_random_uuid(), 'education_levels', 'bachelor', 'Bachelor''s degree', 6, false),
  (gen_random_uuid(), 'education_levels', 'master', 'Master''s degree or above', 7, false),
  (gen_random_uuid(), 'employment', 'student', 'Student', 1, false),
  (gen_random_uuid(), 'employment', 'employed', 'Employed', 2, false),
  (gen_random_uuid(), 'employment', 'self_employed', 'Self-employed', 3, false),
  (gen_random_uuid(), 'employment', 'unemployed', 'Unemployed', 4, false),
  (gen_random_uuid(), 'employment', 'homemaker', 'Homemaker', 5, false),
  (gen_random_uuid(), 'employment', 'retired', 'Retired', 6, false),
  (gen_random_uuid(), 'occupations', 'student', 'Student', 1, false),
  (gen_random_uuid(), 'occupations', 'teacher', 'Teacher', 2, false),
  (gen_random_uuid(), 'occupations', 'health_worker', 'Health worker', 3, false),
  (gen_random_uuid(), 'occupations', 'engineer', 'Engineer', 4, false),
  (gen_random_uuid(), 'occupations', 'trader', 'Trader', 5, false),
  (gen_random_uuid(), 'occupations', 'civil_servant', 'Civil servant', 6, false),
  (gen_random_uuid(), 'occupations', 'driver', 'Driver', 7, false),
  (gen_random_uuid(), 'occupations', 'farmer', 'Farmer', 8, false),
  (gen_random_uuid(), 'occupations', 'other', 'Other', 9, false),
  (gen_random_uuid(), 'skills', 'voice', 'Voice', 1, false),
  (gen_random_uuid(), 'skills', 'writing', 'Writing', 2, false),
  (gen_random_uuid(), 'skills', 'technology', 'Technology', 3, false),
  (gen_random_uuid(), 'skills', 'law', 'Law', 4, false),
  (gen_random_uuid(), 'skills', 'accounting', 'Accounting', 5, false),
  (gen_random_uuid(), 'repentance_statuses', 'regular', 'Regular', 1, false),
  (gen_random_uuid(), 'termination_reasons', 'death', 'Death', 1, true),
  (gen_random_uuid(), 'termination_reasons', 'withdrawal', 'Withdrawal', 2, true),
  (gen_random_uuid(), 'termination_reasons', 'heresy', 'Heresy not corrected after suspension', 3, false),
  (gen_random_uuid(), 'termination_reasons', 'misconduct', 'Repeated misconduct not corrected after counsel and rebuke', 4, false),
  (gen_random_uuid(), 'termination_reasons', 'absence', 'Absence of a year or more without good reason', 5, false),
  (gen_random_uuid(), 'termination_reasons', 'bylaw_violation', 'Repeated violation of the bylaws after a written warning', 6, false),
  (gen_random_uuid(), 'termination_reasons', 'transfer_out', 'Transfer-out', 7, true);
