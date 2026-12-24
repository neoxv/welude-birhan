CREATE SCHEMA import;
GRANT USAGE ON SCHEMA import TO wbssms_app;

-- A file of people that was uploaded and checked. It is kept for ever, as it was.
CREATE TABLE import.batch (
  id uuid PRIMARY KEY,
  file_name text NOT NULL,
  file bytea NOT NULL,
  uploaded_at timestamptz NOT NULL,
  -- Belongs to the identity module. The username is that of the time, as in the audit log.
  uploaded_by uuid NOT NULL,
  uploaded_by_username text NOT NULL,
  -- What was noticed about the file as a whole.
  example_rows integer[] NOT NULL,
  absent_columns text[] NOT NULL
);
CREATE INDEX batch_latest ON import.batch (uploaded_at DESC, id);

-- The holding area: one person each, who is not in the register.
CREATE TABLE import.row (
  id uuid PRIMARY KEY,
  batch_id uuid NOT NULL REFERENCES import.batch,
  -- As the spreadsheet counts.
  number integer NOT NULL,
  -- By column, what was typed, or why it could not be read.
  cells jsonb NOT NULL,
  state text NOT NULL CHECK (state IN ('error', 'duplicate', 'ready')),
  -- What would enter the register: the request to register the person, and their Membership if any.
  record jsonb,
  problems jsonb NOT NULL,
  notices text[] NOT NULL,
  missing text[] NOT NULL,
  CONSTRAINT row_number_unique UNIQUE (batch_id, number),
  CONSTRAINT row_record_unless_error CHECK ((record IS NULL) = (state = 'error'))
);
CREATE INDEX row_state ON import.row (batch_id, state, number);

-- Someone whom the person in a row, or their guardian, resembles.
CREATE TABLE import.possible_duplicate (
  id uuid PRIMARY KEY,
  row_id uuid NOT NULL REFERENCES import.row,
  about text NOT NULL CHECK (about IN ('person', 'guardian')),
  -- Belongs to the people module.
  person_id uuid,
  other_row_id uuid REFERENCES import.row,
  other_as text CHECK (other_as IN ('person', 'guardian')),
  reasons text[] NOT NULL,
  -- The same guardian without a question, by the names and a phone.
  is_same boolean NOT NULL,
  CONSTRAINT possible_duplicate_of_one CHECK (num_nonnulls(person_id, other_row_id) = 1),
  CONSTRAINT possible_duplicate_other CHECK ((other_row_id IS NULL) = (other_as IS NULL))
);
CREATE INDEX possible_duplicate_row ON import.possible_duplicate (row_id);

-- Checking only adds. Whoever commits rows will need more.
GRANT SELECT, INSERT ON import.batch, import.row, import.possible_duplicate TO wbssms_app;
