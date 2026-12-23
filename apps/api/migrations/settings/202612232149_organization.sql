CREATE TABLE settings.unit (
  id uuid PRIMARY KEY,
  -- Leads to the translations of the name. Null if added later.
  code text UNIQUE,
  type text NOT NULL,
  name text NOT NULL,
  parent_id uuid REFERENCES settings.unit CHECK (parent_id <> id),
  -- Null if it has always been active, as far as the system knows.
  starts_on date,
  -- The last day, or null for no end.
  ends_on date,
  CHECK (ends_on >= starts_on)
);
-- Units are ended, not deleted.
GRANT SELECT, INSERT, UPDATE ON settings.unit TO wbssms_app;

-- The Children, Juniors and Intermediates here teach; they are not the Sections of the same names.
WITH structure (code, type, name, parent) AS (
  VALUES
    ('general_assembly', 'assembly', 'General Assembly', NULL),
    ('audit_and_inspection_council', 'council', 'Audit & Inspection Council', 'general_assembly'),
    ('management_council', 'council', 'Management Council', 'general_assembly'),
    ('management_office', 'office', 'Management Office', 'management_council'),
    ('planning_and_research', 'coordination', 'Planning & Research', 'management_council'),
    ('education_and_faith_defense', 'coordination', 'Education & Faith Defense', 'management_council'),
    ('media_and_public_relations', 'coordination', 'Media & Public Relations', 'management_council'),
    ('information_and_current_affairs', 'coordination', 'Information & Current Affairs', 'management_council'),
    ('accounts_and_property', 'coordination', 'Accounts & Property', 'management_council'),
    ('members_and_institution_organization', 'coordination', 'Members & Institution Organization', 'management_council'),
    ('economy_and_social_service', 'coordination', 'Economy & Social Service', 'management_council'),
    ('executive_board', 'board', 'Executive Board', 'management_council'),
    ('education_and_training', 'department', 'Education & Training', 'executive_board'),
    ('teaching_children', 'sub_department', 'Children', 'education_and_training'),
    ('teaching_juniors', 'sub_department', 'Juniors', 'education_and_training'),
    ('teaching_intermediates', 'sub_department', 'Intermediates', 'education_and_training'),
    ('registrar', 'sub_department', 'Registrar', 'education_and_training'),
    ('teacher_placement', 'sub_department', 'Teacher Placement', 'education_and_training'),
    ('quality_and_assessment', 'sub_department', 'Quality & Assessment', 'education_and_training'),
    ('distance', 'sub_department', 'Distance', 'education_and_training'),
    ('training', 'sub_department', 'Training', 'education_and_training'),
    ('abinet', 'sub_department', 'Abinet', 'education_and_training'),
    ('hr_administration', 'department', 'HR Administration', 'executive_board'),
    ('member_affairs', 'sub_department', 'Member Affairs', 'hr_administration'),
    ('counseling', 'sub_department', 'Counseling', 'hr_administration'),
    ('repentance', 'sub_department', 'Repentance', 'hr_administration'),
    ('name_control', 'sub_department', 'Name Control', 'hr_administration'),
    ('information_and_internal_relations', 'department', 'Information & Internal Relations', 'executive_board'),
    ('information', 'sub_department', 'Information', 'information_and_internal_relations'),
    ('internal_relations', 'sub_department', 'Internal Relations', 'information_and_internal_relations'),
    ('media', 'sub_department', 'Media', 'information_and_internal_relations'),
    ('song_and_fine_arts', 'department', 'Song & Fine Arts', 'executive_board'),
    ('song', 'sub_department', 'Song', 'song_and_fine_arts'),
    ('festivals', 'sub_department', 'Festivals', 'song_and_fine_arts'),
    ('control_and_deployment', 'sub_department', 'Control & Deployment', 'song_and_fine_arts'),
    ('fine_arts', 'sub_department', 'Fine Arts', 'song_and_fine_arts'),
    ('programs_and_conferences', 'department', 'Programs & Conferences', 'executive_board'),
    ('development_and_charity', 'department', 'Development & Charity', 'executive_board'),
    ('budget_and_property', 'department', 'Budget & Property', 'executive_board')
), numbered AS (
  SELECT gen_random_uuid() AS id, * FROM structure
)
INSERT INTO settings.unit (id, code, type, name, parent_id)
SELECT unit.id, unit.code, unit.type, unit.name, parent.id
FROM numbered AS unit
LEFT JOIN numbered AS parent ON parent.code = unit.parent;
