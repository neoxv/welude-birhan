#!/usr/bin/env bash
# Measures what the spec promises about speed, on the whole system as it is installed: filled with 5,000
# made-up people, used by 20 members of staff at once, on two processors. On another number:
# PROCESSORS=0-3 npm run measure:speed
source "$(dirname "$0")/throwaway-compose.sh"

# The whole system shares these processors. The requests come from outside of them.
processors=${PROCESSORS:-0,1}
{
  echo 'services:'
  for service in db api web proxy; do printf '  %s: { cpuset: "%s" }\n' "$service" "$processors"; done
} > "$work/processors.yaml"
export COMPOSE_FILE="compose.yaml:$work/processors.yaml"

password='made-up-passphrase'
start
docker compose run --rm --no-TTY fill almaz <<<"$password" | tail -1
expect 'the API has only these processors' "$processors" \
  "$(docker inspect --format '{{.HostConfig.CpusetCpus}}' "$(docker compose ps --quiet api)")"
NODE_EXTRA_CA_CERTS="$work/root.crt" node scripts/measure-speed.ts "$site" "$password"
