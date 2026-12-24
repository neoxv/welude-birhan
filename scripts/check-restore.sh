#!/usr/bin/env bash
# Tries what docs/running-the-system.md says about backups: fills a system with made-up people, backs it
# up, destroys it with everything in it, restores it on a new one, and compares. FILL_PEOPLE=5000 tries
# it with a school as large as the system is designed for.
source "$(dirname "$0")/throwaway-compose.sh"

password='made-up-passphrase'
sign_in() { # username
  status --header 'content-type: application/json' \
    --data "{\"username\":\"$1\",\"password\":\"$password\"}" "$site/api/session"
}
ask() { # path: the answer to whoever is signed in
  curl --silent --cacert "$work/root.crt" --cookie "$work/cookies" "$site/api$1"
}
as_owner() { # database, SQL
  docker compose exec --no-TTY db psql --username wbssms_owner --dbname "$1" --tuples-only --no-align \
    --set ON_ERROR_STOP=1 --command "$2"
}
contents() { # A line for each table of the database, with its number of rows and a sum of all of them.
  local tables table
  tables=$(as_owner wbssms "SELECT format('%I.%I', schemaname, tablename) FROM pg_tables
    WHERE schemaname NOT IN ('pg_catalog', 'information_schema') ORDER BY 1")
  for table in $tables; do
    echo "$table $(as_owner wbssms "SELECT count(*), md5(string_agg(md5(t::text), '' ORDER BY md5(t::text))) FROM $table t")"
  done
}
rights() { # What the application may do with each table, which protects the audit log.
  as_owner wbssms "SELECT table_schema, table_name, privilege_type FROM information_schema.role_table_grants
    WHERE grantee = 'wbssms_app' ORDER BY 1, 2, 3"
}
same() { # what, two files: shows where they differ, and fails
  diff "$2" "$3" || { echo "FAILED: $1"; exit 1; }
  echo "ok: $1"
}
back_up() { docker compose run --rm --no-TTY back-up; }
restore() { docker compose run --rm --no-TTY restore "$@"; }
confessor() { # An encrypted detail of the first person who has one.
  local person
  person=$(as_owner wbssms 'SELECT person_id FROM people.spiritual_details ORDER BY 1 LIMIT 1')
  ask "/people/$person/spiritual-details"
}

start
docker compose run --rm --no-TTY fill almaz "${FILL_PEOPLE:-200}" <<<"$password"
expect 'a made-up officer signs in' 201 "$(sign_in example-hr-1)"
confessor > "$work/confessor"
grep --quiet 'Father Example' "$work/confessor" || { echo 'FAILED: no encrypted detail'; exit 1; }

back_up
backup=$(ls "$BACKUP_FOLDER")
expect 'there is one backup' 1 "$(ls "$BACKUP_FOLDER" | wc -l | tr -d ' ')"
expect 'nobody else on the computer can read it' 600 \
  "$(docker compose run --rm --no-TTY --entrypoint stat back-up -c %a "/backups/$backup")"
# Nothing changes any more once the API has stopped.
docker compose stop api
contents > "$work/before"
rights > "$work/rights-before"
back_up
backup=$(ls "$BACKUP_FOLDER" | sort | tail -1)
expect 'an earlier backup is kept' 2 "$(ls "$BACKUP_FOLDER" | wc -l | tr -d ' ')"
echo "ok: $(wc -l < "$work/before" | tr -d ' ') tables were backed up"

echo 'Destroying the system with everything in it'
docker compose --profile setup down --volumes
expect 'nothing is left of its data' 0 \
  "$(docker volume ls --quiet --filter "label=com.docker.compose.project=$COMPOSE_PROJECT_NAME" | wc -l | tr -d ' ')"

start
expect 'nobody has an account on the new system' 401 "$(sign_in example-hr-1)"
restore "$backup" && while_running=done || while_running=refused
expect 'it is not restored while the system runs' refused "$while_running"
docker compose stop api
head -c 20000 "$BACKUP_FOLDER/$backup" > "$BACKUP_FOLDER/damaged.dump"
restore damaged.dump && damaged=done || damaged=refused
expect 'a damaged backup is refused' refused "$damaged"
restore nothing.dump && missing=done || missing=refused
expect 'so is one that is not there' refused "$missing"
expect 'and the data stays as it was' 0 "$(as_owner wbssms 'SELECT count(*) FROM identity.account')"
restore "$backup"
contents > "$work/after"
rights > "$work/rights-after"
same 'every row of every table is as before' "$work/before" "$work/after"
same 'the application has the same rights as before' "$work/rights-before" "$work/rights-after"

start
expect 'a made-up officer signs in with the old password' 201 "$(sign_in example-hr-1)"
confessor > "$work/confessor-after"
same 'encrypted details can be read' "$work/confessor" "$work/confessor-after"
expect 'what was there before the restore is kept' 1 \
  "$(as_owner wbssms "SELECT count(*) FROM pg_database WHERE datname LIKE 'wbssms_before_%'")"

echo 'The same with another key, as if the old one was lost'
ENCRYPTION_KEY=$(openssl rand -base64 32) docker compose up --detach --wait
expect 'everyone still signs in with the password' 201 "$(sign_in example-hr-1)"
expect 'the register opens' 200 "$(status "$site/api/people")"
expect 'encrypted details are lost' 500 \
  "$(status "$site/api/people/$(as_owner wbssms 'SELECT person_id FROM people.spiritual_details ORDER BY 1 LIMIT 1')/spiritual-details")"
person=$(as_owner wbssms 'SELECT person_id FROM cards.code ORDER BY 1 LIMIT 1')
expect 'a card cannot be printed again with its old code' 500 \
  "$(status --header 'content-type: application/json' --data "{\"personIds\":[\"$person\"]}" "$site/api/cards/print")"
code=$(as_owner wbssms "SELECT id FROM cards.code WHERE person_id = '$person' AND cancelled_at IS NULL")
expect 'its code can be cancelled' 2 "$(status --header 'content-type: application/json' \
  --data "{\"codeId\":\"$code\"}" "$site/api/people/$person/card/cancel" | cut -c1)"
expect 'and then a card can be printed with a new code' 200 \
  "$(status --header 'content-type: application/json' --data "{\"personIds\":[\"$person\"]}" "$site/api/cards/print")"
