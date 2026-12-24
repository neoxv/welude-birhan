#!/usr/bin/env bash
# Starts the whole system from nothing the way the school would, checks it over HTTPS, and removes it.
source "$(dirname "$0")/throwaway-compose.sh"

setup() { docker compose run --rm --no-TTY setup "$1" <<<'made-up-passphrase' >/dev/null 2>&1; }
restore_access() { docker compose run --rm --no-TTY restore-access "$1" <<<'another-passphrase' >/dev/null 2>&1; }
daily_jobs() { # They begin once the API answers.
  for _ in $(seq 20); do
    docker compose logs api | grep --quiet 'Daily jobs done for' && echo 'done' && return
    sleep 0.5
  done
  echo 'not done'
}
trial_warnings() { # key or password
  docker compose logs api | grep --count "public trial $1" || true
}

start

expect 'plain HTTP leads to HTTPS' "$site/login" \
  "$(curl --silent --output /dev/null --write-out '%{redirect_url}' "http://localhost:$HTTP_PORT/login")"
expect 'the web application answers' 200 "$(status "$site/login")"
page() { curl --silent --cacert "$work/root.crt" "$@"; }
expect 'the proxy leaves the camera to the scanner' 'camera=(self), microphone=(), geolocation=()' \
  "$(page --output /dev/null --write-out '%header{permissions-policy}' "$site/login")"
header() { page --output /dev/null --write-out "%header{$1}" "$site$2"; } # name, path
ours="object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"
expect 'a page loads only what is ours, and runs no script written into it' \
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; $ours" "$(header content-security-policy /login)"
expect 'so does an answer of the API' \
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; $ours" "$(header content-security-policy /api/health)"
expect 'the description of the API may have styles and pictures in its page, but no scripts' \
  "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; $ours" \
  "$(header content-security-policy /api/docs)"
expect 'an answer of the API does not say what the system is built with' '' \
  "$(header x-powered-by /api/health)$(header server /api/health)"
expect 'the description of the API is served' '200 text/html; charset=utf-8' \
  "$(page --output /dev/null --write-out '%{http_code} %{content_type}' "$site/api/docs")"
https_only_for() { # site address: what a proxy for it says about using HTTPS only
  # A second proxy beside the real one, with a certificate of its own making, so that Let's Encrypt
  # is not asked for one. It asks itself, as nothing else knows the address.
  docker compose run --rm --no-deps --no-TTY --env SITE_ADDRESS="$1" --env HTTP_PORT=80 --env HTTPS_PORT=443 \
    --env XDG_DATA_HOME=/tmp --entrypoint sh proxy -c '
      echo "127.0.0.1 $SITE_ADDRESS" >> /etc/hosts
      awk "{ print } /^\{\$/ && !done { print \"local_certs\"; done = 1 }" /etc/caddy/Caddyfile > /tmp/Caddyfile
      caddy start --config /tmp/Caddyfile --adapter caddyfile > /dev/null 2>&1
      # It makes its certificate after it has started, so the first tries may get no answer. No answer
      # at all must not pass for an answer without the header.
      for _ in $(seq 40); do
        answer=$(wget --server-response --output-document /dev/null "https://$SITE_ADDRESS/login" 2>&1 | tr -d "\r")
        case $answer in *HTTP/*) break ;; esac
        sleep 0.5
      done
      echo "$answer" | awk "
        /HTTP\// { answered = 1 }
        tolower(\$1) == \"strict-transport-security:\" { held = \$2 }
        END { print !answered ? \"no answer\" : (held ? held : \"nothing\") }"
    ' 2>/dev/null
}
expect 'localhost is not held to HTTPS, which would hold everything else on this computer to it' \
  '' "$(header strict-transport-security /login)"
expect 'nor is an IP address' nothing "$(https_only_for 127.0.0.1)"
expect 'nor is a name of a local network' nothing "$(https_only_for members.school.internal)"
expect 'a name on the internet is held to HTTPS for a year, and nothing under it' \
  'max-age=31536000' "$(https_only_for members.example.org)"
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
expect 'no warning about the trial key with a key of our own' 0 "$(trial_warnings key)"
expect 'no warning about the trial password with passwords of our own' 0 "$(trial_warnings password)"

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

ENCRYPTION_KEY='' DATABASE_APP_PASSWORD='' docker compose up --detach --wait
expect 'the API warns about the trial key' 1 "$(trial_warnings key)"
expect 'the API warns about the trial password' 1 "$(trial_warnings password)"
