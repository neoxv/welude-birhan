-- Someone whose two records were joined may have had two Memberships. One goes on with everything that
-- was recorded for both. The other stays for its number and its paper ID, which still find the person.
ALTER TABLE membership.membership
  ADD COLUMN merged_into uuid REFERENCES membership.membership,
  ADD CONSTRAINT membership_merged_into_another CHECK (merged_into <> id),
  DROP CONSTRAINT membership_once;
CREATE UNIQUE INDEX membership_once ON membership.membership (person_id) WHERE merged_into IS NULL;
CREATE INDEX membership_merged ON membership.membership (merged_into) WHERE merged_into IS NOT NULL;

-- When and under which number it began still never changes.
GRANT UPDATE (person_id, merged_into) ON membership.membership TO wbssms_app;
GRANT UPDATE (membership_id) ON membership.form, membership.decision TO wbssms_app;

-- Two Memberships of one person can say different things about the same day. An HR Head says which one
-- is right before the records are joined. The latest one counts, as long as neither has changed since.
CREATE TABLE membership.standing_choice (
  id uuid PRIMARY KEY,
  right_id uuid NOT NULL REFERENCES membership.membership,
  other_id uuid NOT NULL REFERENCES membership.membership,
  -- Stands for everything that both Memberships said at that time.
  state text NOT NULL,
  reason text NOT NULL CHECK (reason <> ''),
  decision_reference text,
  recorded_at timestamptz NOT NULL,
  CHECK (right_id <> other_id)
);
CREATE INDEX standing_choice_right ON membership.standing_choice (right_id, other_id);
GRANT SELECT, INSERT ON membership.standing_choice TO wbssms_app;
