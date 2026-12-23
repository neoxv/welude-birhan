-- Which Person each account belongs to, now and before. Past links are kept, because a user must never
-- decide about anyone that their account was linked to: otherwise ending the link would allow it.
CREATE TABLE identity.linked_person (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES identity.account,
  -- Belongs to the people module.
  person_id uuid NOT NULL,
  linked_at timestamptz NOT NULL,
  -- Null while the link holds.
  ended_at timestamptz
);
CREATE UNIQUE INDEX linked_person_once ON identity.linked_person (account_id) WHERE ended_at IS NULL;
CREATE INDEX linked_person_account ON identity.linked_person (account_id, person_id);
GRANT SELECT, INSERT ON identity.linked_person TO wbssms_app;
GRANT UPDATE (ended_at) ON identity.linked_person TO wbssms_app;
