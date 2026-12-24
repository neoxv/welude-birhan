-- Which account recorded a decision, or called off one that was planned. Nobody decides about
-- themselves, and a merge must not open a way around that. Null for what was recorded before this was
-- stored: it may have been anyone, so a merge asks an HR Head.
ALTER TABLE membership.decision ADD COLUMN recorded_by uuid;
ALTER TABLE membership.called_off ADD COLUMN recorded_by uuid;

-- What an HR Head says before a merge is kept by the merging module from now on. This stays for what
-- was said until then.
REVOKE INSERT ON membership.standing_choice FROM wbssms_app;
