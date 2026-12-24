#!/bin/sh
# Puts back what a backup holds: docker compose run --rm restore <name of the file>
# It first restores into a database of its own, and only then puts it in the place of the present one. So
# if anything goes wrong, the present data stays as it was. It is kept under another name in any case.
set -eu
refuse() {
  echo "$1 Nothing was changed." >&2
  exit 1
}
[ $# -eq 1 ] || refuse 'Say which backup to restore, such as: docker compose run --rm restore wbssms-2026-12-24-180000.dump.'
file="/backups/$(basename "$1")"
[ -f "$file" ] || refuse "There is no file $(basename "$1") in the folder for backups."

present=$PGDATABASE
incoming="${present}_restoring"
# Other databases cannot be renamed while one is connected to them.
export PGDATABASE=postgres
sql() { psql --quiet --tuples-only --no-align --set ON_ERROR_STOP=1 --command "$1"; }

[ "$(sql "SELECT count(*) FROM pg_stat_activity WHERE datname = '$present'")" = 0 ] ||
  refuse 'The system is running. Stop it first: docker compose stop api.'

# The backup says what this account may do, so it has to be there. It gets its password at the next start.
sql "DO \$\$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'wbssms_app') THEN CREATE ROLE wbssms_app; END IF;
END \$\$"
sql "DROP DATABASE IF EXISTS $incoming"
sql "CREATE DATABASE $incoming"
if ! pg_restore --exit-on-error --single-transaction --dbname="$incoming" "$file"; then
  sql "DROP DATABASE $incoming"
  refuse 'The backup cannot be read.'
fi
[ "$(PGDATABASE=$incoming sql "SELECT to_regclass('public.migration') IS NOT NULL")" = t ] || {
  sql "DROP DATABASE $incoming"
  refuse 'This is not a backup of the system.'
}

kept="${present}_before_$(TZ=EAT-3 date +%Y%m%d%H%M%S)"
# Both or neither, so that there is always a database with the right name.
sql "BEGIN; ALTER DATABASE $present RENAME TO $kept; ALTER DATABASE $incoming RENAME TO $present; COMMIT"
echo "Restored $(basename "$file"). Now start the system: docker compose up --detach --wait"
echo "What was there before is kept in the database $kept. Once all is well, delete it:"
echo "docker compose exec db dropdb --username $PGUSER $kept"
