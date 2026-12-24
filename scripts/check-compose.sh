#!/usr/bin/env bash
# Starts the whole system from nothing the way the school would, checks it over HTTPS, and removes it.
# It has a project name and ports of its own, so it can run beside a real installation.
set -euo pipefail
cd "$(dirname "$0")/.."

free_port() { node -e 'const s=require("net").createServer().listen(0,()=>{console.log(s.address().port);s.close()})'; }

export COMPOSE_PROJECT_NAME="wbssms-check-$$" SITE_ADDRESS=localhost
export DATABASE_OWNER_PASSWORD=owner-for-this-check DATABASE_APP_PASSWORD=app-for-this-check
ENCRYPTION_KEY=$(openssl rand -base64 32); export ENCRYPTION_KEY
HTTP_PORT=$(free_port); HTTPS_PORT=$(free_port); export HTTP_PORT HTTPS_PORT
work=$(mktemp -d)

clean_up() {
  local result=$?
  [ $result -eq 0 ] || docker compose logs --tail 50 || true
  docker compose --profile setup down --volumes --remove-orphans >/dev/null 2>&1 || true
  docker image rm "$COMPOSE_PROJECT_NAME-api" "$COMPOSE_PROJECT_NAME-web" >/dev/null 2>&1 || true
  rm -rf "$work"
  exit $result
}
trap clean_up EXIT

expect() { # what, expected, actual
  if [ "$2" = "$3" ]; then echo "ok: $1"; else echo "FAILED: $1: expected $2, got $3"; exit 1; fi
}
site="https://localhost:$HTTPS_PORT"
status() { # Accepts only a certificate signed by the authority of this installation.
  curl --silent --cacert "$work/root.crt" --cookie "$work/cookies" --cookie-jar "$work/cookies" \
    --output /dev/null --write-out '%{http_code}' "$@"
}
setup() { docker compose run --rm --no-TTY setup "$1" <<<'made-up-passphrase' >/dev/null 2>&1; }
restore_access() { docker compose run --rm --no-TTY restore-access "$1" <<<'another-passphrase' >/dev/null 2>&1; }
daily_jobs() { # They begin once the API answers.
  for _ in $(seq 20); do
    docker compose logs api | grep --quiet 'Daily jobs done for' && echo 'done' && return
    sleep 0.5
  done
  echo 'not done'
}
trial_key_warnings() { docker compose logs api | grep --count 'public trial key' || true; }

docker compose up --detach --wait
docker compose cp proxy:/data/caddy/pki/authorities/local/root.crt "$work/root.crt"

expect 'plain HTTP leads to HTTPS' "$site/login" \
  "$(curl --silent --output /dev/null --write-out '%{redirect_url}' "http://localhost:$HTTP_PORT/login")"
expect 'the web application answers' 200 "$(status "$site/login")"
page() { curl --silent --cacert "$work/root.crt" "$@"; }
expect 'the proxy leaves the camera to the scanner' 'camera=(self), microphone=(), geolocation=()' \
  "$(page --output /dev/null --write-out '%header{permissions-policy}' "$site/login")"
found() { # what, name: fails with a message if a search below has found nothing
  if [ -n "$2" ]; then echo "ok: $1 is $2"; else echo "FAILED: $1 was not found"; exit 1; fi
}
script=$(page "$site/login" | grep --only-matching --max-count 1 '/assets/index-[^"]*\.js' || true)
found 'the script of the web application' "$script"
# It holds a NUL byte, so without --text GNU grep takes it for a binary file and prints no match.
decoder=$(page "$site$script" | grep --text --only-matching 'zxing_reader-[^"`]*\.wasm' | head -1 || true)
found 'the decoder of the scanner' "$decoder"
expect 'the decoder of the scanner comes from here' '200 application/wasm' \
  "$(page --output /dev/null --write-out '%{http_code} %{content_type}' "$site/assets/$decoder")"
expect 'the licences of others are served' '200 text/plain; charset=utf-8' \
  "$(page --output "$work/notices" --write-out '%{http_code} %{content_type}' "$site/third-party-notices.txt")"
expect 'the licence of the decoder is among them' 1 "$(grep --text --count --line-regexp zxing-cpp "$work/notices")"
expect 'the API reaches its database' 200 "$(status "$site/api/health")"
expect 'nobody is signed in' 401 "$(status "$site/api/session")"
expect 'the database keeps the values of a row out of its log' terse \
  "$(docker compose exec --no-TTY db psql --username wbssms_owner --dbname wbssms --tuples-only --no-align \
    --command 'SHOW log_error_verbosity')"
expect 'the API does the daily jobs by itself' 'done' "$(daily_jobs)"
expect 'no warning about the trial key with a key of our own' 0 "$(trial_key_warnings)"

credentials='{"username":"almaz","password":"made-up-passphrase"}'
sign_in() { status --header 'content-type: application/json' --data "$credentials" "$site/api/session"; }
expect 'nobody can sign in before the setup command' 401 "$(sign_in)"
setup almaz && first=done || first=refused
expect 'the setup command creates a System Administrator' 'done' "$first"
setup bekele && second=done || second=refused
expect 'the setup command refuses to run again' refused "$second"
expect 'the System Administrator signs in' 201 "$(sign_in)"
expect 'nothing else is open before two-step sign-in is set up' 403 "$(status "$site/api/users")"
expect 'two-step sign-in can be set up' 200 "$(status --request POST "$site/api/two-step/setup")"

docker compose down && docker compose up --detach --wait
expect 'the session survives a restart' 200 "$(status "$site/api/session")"
expect 'signing out works' 204 "$(status --request DELETE "$site/api/session")"
expect 'the session has ended' 401 "$(status "$site/api/session")"

restore_access nobody && unknown=done || unknown=refused
expect 'access is not restored to someone unknown' refused "$unknown"
restore_access almaz && restored=done || restored=refused
expect 'access is restored to a System Administrator' 'done' "$restored"
expect 'the old password no longer works' 401 "$(sign_in)"
credentials='{"username":"almaz","password":"another-passphrase"}'
expect 'the new password works' 201 "$(sign_in)"

ENCRYPTION_KEY='' docker compose up --detach --wait
expect 'the API warns about the trial key' 1 "$(trial_key_warnings)"
