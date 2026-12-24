-- Which account recorded a move to another Section, or called off one that was planned. See the same
-- columns of the membership module. Null also for a Section that nobody decided about.
ALTER TABLE people.section_period ADD COLUMN decided_by uuid;
ALTER TABLE people.called_off_move ADD COLUMN recorded_by uuid;
