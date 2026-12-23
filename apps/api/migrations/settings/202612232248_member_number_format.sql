-- How Member Numbers issued from now on are written. One row.
CREATE TABLE settings.member_number_format (
  single_row boolean PRIMARY KEY DEFAULT true CHECK (single_row),
  separator text NOT NULL DEFAULT 'none' CHECK (separator IN ('none', 'hyphen')),
  sequence_digits integer NOT NULL DEFAULT 4 CHECK (sequence_digits BETWEEN 4 AND 6)
);
INSERT INTO settings.member_number_format DEFAULT VALUES;
GRANT SELECT, UPDATE ON settings.member_number_format TO wbssms_app;
