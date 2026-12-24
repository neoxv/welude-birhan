CREATE SCHEMA attendance;
GRANT USAGE ON SCHEMA attendance TO wbssms_app;

CREATE TABLE attendance.program (
  id uuid PRIMARY KEY,
  name text NOT NULL,
  -- The Sections it is for, which belong to the settings module. Null for an open Program.
  section_ids uuid[] CHECK (cardinality(section_ids) > 0),
  created_at timestamptz NOT NULL
);
CREATE UNIQUE INDEX program_name_unique ON attendance.program (lower(name));
GRANT SELECT, INSERT, UPDATE ON attendance.program TO wbssms_app;

CREATE TABLE attendance.session (
  id uuid PRIMARY KEY,
  program_id uuid NOT NULL REFERENCES attendance.program,
  starts_at timestamptz NOT NULL,
  location text NOT NULL,
  -- These two say what state it is in: Scheduled without either, Open with the first, then Closed.
  opened_at timestamptz,
  closed_at timestamptz CHECK (closed_at >= opened_at),
  CHECK (closed_at IS NULL OR opened_at IS NOT NULL),
  -- Two people who both set up next Sunday must not split its attendance over two Sessions.
  CONSTRAINT session_time_unique UNIQUE (program_id, starts_at)
);
CREATE INDEX session_starts_at ON attendance.session (starts_at);
GRANT SELECT, INSERT, UPDATE ON attendance.session TO wbssms_app;

-- What is recorded about one person at one Session. Nothing about a person is ever deleted.
CREATE TABLE attendance.record (
  id uuid PRIMARY KEY,
  session_id uuid NOT NULL REFERENCES attendance.session,
  -- Belongs to the people module.
  person_id uuid NOT NULL,
  status text NOT NULL CHECK (status IN ('present', 'late', 'excused', 'absent')),
  recorded_at timestamptz NOT NULL,
  -- The user who recorded it, with the username of that moment, as in the audit log.
  recorded_by uuid NOT NULL,
  recorded_by_username text NOT NULL,
  -- How the person was checked in. Null for someone who did not come.
  method text CHECK (method IN ('name')),
  -- Why someone was checked in by name instead of with their Member Card.
  reason text CHECK (reason IN ('forgotten', 'lost', 'no_card', 'not_readable')),
  CHECK ((method IS NOT NULL) = (status IN ('present', 'late'))),
  CONSTRAINT record_reason_for_name CHECK ((method IS NOT DISTINCT FROM 'name') = (reason IS NOT NULL)),
  -- However many operators check someone in at the same moment, only one record is made.
  CONSTRAINT record_once_per_person UNIQUE (session_id, person_id)
);
CREATE INDEX record_person ON attendance.record (person_id);
GRANT SELECT, INSERT, UPDATE ON attendance.record TO wbssms_app;
