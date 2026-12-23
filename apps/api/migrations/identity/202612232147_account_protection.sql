ALTER TABLE identity.account
  -- Since the last complete sign-in. The account locks when they reach the limit.
  ADD COLUMN failed_attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN locked_at timestamptz,
  -- The authenticator app's secret, encrypted by the application. Two-step sign-in is on while set.
  ADD COLUMN two_step_secret text,
  -- One that was shown to the user, but has not been confirmed with a code yet.
  ADD COLUMN two_step_new_secret text,
  -- The half minute whose code was accepted last. That code and older ones do not work again.
  ADD COLUMN two_step_last_counter integer;

CREATE TABLE identity.recovery_code (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES identity.account,
  -- SHA-256, which is enough for a random code: unlike a password, it cannot be guessed.
  code_hash bytea NOT NULL,
  created_at timestamptz NOT NULL,
  -- When it was used, or replaced by new codes.
  spent_at timestamptz
);
CREATE INDEX ON identity.recovery_code (account_id);
GRANT SELECT, INSERT, UPDATE ON identity.recovery_code TO wbssms_app;

ALTER TABLE identity.session
  ADD COLUMN last_active_at timestamptz,
  -- Whether it ended because the user did nothing for too long, which the sign-in page explains.
  ADD COLUMN ended_idle boolean NOT NULL DEFAULT false;
UPDATE identity.session SET last_active_at = signed_in_at;
ALTER TABLE identity.session ALTER COLUMN last_active_at SET NOT NULL;
