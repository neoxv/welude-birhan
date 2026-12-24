-- Who a Membership belongs to, since when and under which number never changes. Only an old paper may
-- still turn up.
REVOKE UPDATE ON membership.membership FROM wbssms_app;
GRANT UPDATE (old_paper_id) ON membership.membership TO wbssms_app;
