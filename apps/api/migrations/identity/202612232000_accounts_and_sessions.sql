CREATE SCHEMA identity;
GRANT USAGE ON SCHEMA identity TO wbssms_app;

CREATE TABLE identity.account (
  id uuid PRIMARY KEY,
  username text NOT NULL UNIQUE CHECK (username = lower(username)),
  password_hash text NOT NULL,
  created_at timestamptz NOT NULL
);
GRANT SELECT, INSERT, UPDATE ON identity.account TO wbssms_app;

CREATE TABLE identity.role_grant (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES identity.account,
  role text NOT NULL,
  granted_at timestamptz NOT NULL
);
CREATE INDEX ON identity.role_grant (account_id);
GRANT SELECT, INSERT, UPDATE ON identity.role_grant TO wbssms_app;

CREATE TABLE identity.session (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES identity.account,
  -- SHA-256 of the token in the user's cookie, so a copy of this table opens no session.
  token_hash bytea NOT NULL UNIQUE,
  signed_in_at timestamptz NOT NULL,
  ended_at timestamptz
);
CREATE INDEX ON identity.session (account_id);
GRANT SELECT, INSERT, UPDATE ON identity.session TO wbssms_app;
