ALTER TABLE identity.account ADD COLUMN deactivated_at timestamptz;

ALTER TABLE identity.role_grant
  -- The only Section the grant applies to. Sections belong to the settings module.
  ADD COLUMN section_id uuid,
  ADD COLUMN starts_on date,
  -- The last day on which the grant works; null for no end.
  ADD COLUMN ends_on date,
  ADD COLUMN withdrawn_at timestamptz;
UPDATE identity.role_grant
  SET starts_on = (granted_at AT TIME ZONE 'Africa/Addis_Ababa')::date;
ALTER TABLE identity.role_grant
  ALTER COLUMN starts_on SET NOT NULL,
  ADD CHECK (ends_on >= starts_on),
  ADD CHECK (role <> 'section_head' OR section_id IS NOT NULL);
