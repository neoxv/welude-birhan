CREATE SCHEMA cards;
GRANT USAGE ON SCHEMA cards TO wbssms_app;

-- What the QR code of a Member Card holds: a random token, which says nothing about its owner.
CREATE TABLE cards.code (
  id uuid PRIMARY KEY,
  -- Belongs to the people module.
  person_id uuid NOT NULL,
  -- To find the code that was scanned.
  token_hash bytea NOT NULL CONSTRAINT code_token_unique UNIQUE,
  -- To print the card again. Gone once the code is cancelled, so that nobody can print it any more.
  encrypted_token text,
  issued_at timestamptz NOT NULL,
  cancelled_at timestamptz,
  CONSTRAINT code_printable_until_cancelled
    CHECK ((encrypted_token IS NULL) = (cancelled_at IS NOT NULL))
);
-- However many officers replace a code at once, one of them works.
CREATE UNIQUE INDEX code_one_active ON cards.code (person_id) WHERE cancelled_at IS NULL;
CREATE INDEX code_person ON cards.code (person_id, issued_at);
-- What was issued stays on record. A code can only be cancelled, or follow its owner in a merge.
GRANT SELECT, INSERT, UPDATE (person_id, encrypted_token, cancelled_at) ON cards.code TO wbssms_app;
