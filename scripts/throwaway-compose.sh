# For scripts that check the whole system: sourced, it sets up a Compose project of its own, on free
# ports and with secrets of its own, and removes it when the script ends. So it can run beside a real
# installation.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

free_port() { node -e 'const s=require("net").createServer().listen(0,()=>{console.log(s.address().port);s.close()})'; }

export COMPOSE_PROJECT_NAME="wbssms-check-$$" SITE_ADDRESS=localhost
export DATABASE_OWNER_PASSWORD=owner-for-this-check DATABASE_APP_PASSWORD=app-for-this-check
ENCRYPTION_KEY=$(openssl rand -base64 32); export ENCRYPTION_KEY
HTTP_PORT=$(free_port); HTTPS_PORT=$(free_port); export HTTP_PORT HTTPS_PORT
work=$(mktemp -d)
export BACKUP_FOLDER="$work/backups"
mkdir "$BACKUP_FOLDER"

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
start() { # Starts everything, and gets the certificate by which `status` knows it.
  docker compose up --detach --wait
  docker compose cp proxy:/data/caddy/pki/authorities/local/root.crt "$work/root.crt"
}
