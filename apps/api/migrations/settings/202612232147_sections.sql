-- Lets an exclusion constraint compare a date for equality beside a range of ages.
CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE SCHEMA settings;
GRANT USAGE ON SCHEMA settings TO wbssms_app;

CREATE TABLE settings.section (
  id uuid PRIMARY KEY,
  -- Leads to the translations of the name.
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  letter text NOT NULL CONSTRAINT section_letter_unique UNIQUE CHECK (letter ~ '^[A-Z]$')
);
CREATE UNIQUE INDEX section_name_unique ON settings.section (lower(name));
GRANT SELECT, UPDATE ON settings.section TO wbssms_app;

-- The bands with the same first day form a complete set, which applies until the next one starts.
-- So two sets never apply on the same day, and within a set the ages may not overlap.
CREATE TABLE settings.age_band (
  starts_on date NOT NULL,
  section_id uuid NOT NULL REFERENCES settings.section,
  -- In completed years, both included; null for no upper limit.
  min_age integer NOT NULL CHECK (min_age >= 0),
  max_age integer CHECK (max_age >= min_age),
  PRIMARY KEY (starts_on, section_id),
  CONSTRAINT age_band_overlap
    EXCLUDE USING gist (starts_on WITH =, int4range(min_age, max_age, '[]') WITH &&)
);
-- Only a set that has not been used yet is ever deleted.
GRANT SELECT, INSERT, DELETE ON settings.age_band TO wbssms_app;

INSERT INTO settings.section (id, code, name, letter) VALUES
  ('6f0c1f0e-3f0a-4a53-9d0b-0d6c3f1f0001', 'children', 'Children', 'C'),
  ('6f0c1f0e-3f0a-4a53-9d0b-0d6c3f1f0002', 'juniors', 'Juniors', 'J'),
  ('6f0c1f0e-3f0a-4a53-9d0b-0d6c3f1f0003', 'intermediates', 'Intermediates', 'I'),
  ('6f0c1f0e-3f0a-4a53-9d0b-0d6c3f1f0004', 'youth', 'Youth', 'Y'),
  ('6f0c1f0e-3f0a-4a53-9d0b-0d6c3f1f0005', 'adults', 'Adults', 'A');

-- The first set applies to every day in the past as well.
INSERT INTO settings.age_band (starts_on, section_id, min_age, max_age)
SELECT '-infinity', section.id, band.min_age, band.max_age
FROM settings.section
JOIN (
  VALUES ('children', 4, 10), ('juniors', 11, 14), ('intermediates', 15, 18), ('youth', 19, 30),
         ('adults', 31, NULL)
) AS band (code, min_age, max_age) ON band.code = section.code;
