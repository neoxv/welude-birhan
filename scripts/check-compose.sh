#!/usr/bin/env bash
# Starts the whole system from nothing the way the school would, checks it over HTTPS, and removes it.
# It has a project name and ports of its own, so it can run beside a real installation.
set -euo pipefail
cd "$(dirname "$0")/.."

free_port() { node -e 'const s=require("net").createServer().listen(0,()=>{console.log(s.address().port);s.close()})'; }

export COMPOSE_PROJECT_NAME="wbssms-check-$$" SITE_ADDRESS=localhost
export DATABASE_OWNER_PASSWORD=owner-for-this-check DATABASE_APP_PASSWORD=app-for-this-check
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

docker compose up --detach --wait
docker compose cp proxy:/data/caddy/pki/authorities/local/root.crt "$work/root.crt"

expect 'plain HTTP leads to HTTPS' "$site/login" \
  "$(curl --silent --output /dev/null --write-out '%{redirect_url}' "http://localhost:$HTTP_PORT/login")"
expect 'the web application answers' 200 "$(status "$site/login")"
expect 'the API reaches its database' 200 "$(status "$site/api/health")"
expect 'nobody is signed in' 401 "$(status "$site/api/session")"

credentials='{"username":"almaz","password":"made-up-passphrase"}'
sign_in() { status --header 'content-type: application/json' --data "$credentials" "$site/api/session"; }
expect 'nobody can sign in before the setup command' 401 "$(sign_in)"
setup almaz && first=done || first=refused
expect 'the setup command creates a System Administrator' 'done' "$first"
setup bekele && second=done || second=refused
expect 'the setup command refuses to run again' refused "$second"
expect 'the System Administrator signs in' 201 "$(sign_in)"

docker compose down && docker compose up --detach --wait
expect 'the session survives a restart' 200 "$(status "$site/api/session")"
expect 'signing out works' 204 "$(status --request DELETE "$site/api/session")"
expect 'the session has ended' 401 "$(status "$site/api/session")"
