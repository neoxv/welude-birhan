-- One row that holds the numbers behind the rules.
CREATE TABLE settings.thresholds (
  single_row boolean PRIMARY KEY DEFAULT true CHECK (single_row),
  failed_attempts integer NOT NULL DEFAULT 5,
  idle_minutes integer NOT NULL DEFAULT 30,
  late_grace_minutes integer NOT NULL DEFAULT 15,
  locking_days integer NOT NULL DEFAULT 7
);
INSERT INTO settings.thresholds DEFAULT VALUES;
GRANT SELECT, UPDATE ON settings.thresholds TO wbssms_app;
