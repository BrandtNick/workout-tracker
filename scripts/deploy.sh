#!/usr/bin/env bash
# One command for first deployment and later updates. Requires Bash and Docker.
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077

env_file=${WORKOUT_ENV_FILE:-.env.production}
compose_file=${WORKOUT_COMPOSE_FILE:-docker-compose-prod.yml}
backup_dir=${WORKOUT_BACKUP_DIR:-backups}
source_compose=${WORKOUT_SOURCE_COMPOSE_FILE:-docker-compose.yml}
import_file=''
fresh=false
build=true
export_only=false
copy_weights=false
profile=()
while (($#)); do
  case "$1" in
    --import) [[ $# -ge 2 && -n "$2" ]] || { echo '--import needs a backup filename.' >&2; exit 1; }; import_file=$2; shift 2 ;;
    --fresh) fresh=true; shift ;;
    --no-build) build=false; shift ;;
    --export) export_only=true; shift ;;
    --import-weights) copy_weights=true; shift ;;
    --help|-h)
      printf '%s\n' 'Deploy/update: ./deploy.sh' 'Move data to another server: ./deploy.sh --export' 'First deploy on that server: ./deploy.sh --import backups/first-deploy.ejson' 'Copy old server weights again: ./deploy.sh --import-weights' 'Start an empty journal: ./deploy.sh --fresh'
      exit 0 ;;
    *) echo "Unknown option: $1. Use --help." >&2; exit 1 ;;
  esac
done
[[ "$fresh" != true || -z "$import_file" ]] || { echo 'Choose --fresh or --import, not both.' >&2; exit 1; }
[[ -z "$import_file" || -r "$import_file" ]] || { echo "Cannot read backup: $import_file" >&2; exit 1; }
docker info >/dev/null
docker compose version >/dev/null
lock_dir="${env_file}.deploy-lock"
if ! mkdir "$lock_dir" 2>/dev/null; then
  echo "Another deployment may be running. Lock: $lock_dir" >&2
  exit 1
fi
cleanup() { [[ -z "${temporary:-}" ]] || rm -f "$temporary"; rm -f "$lock_dir/pid"; rmdir "$lock_dir"; }
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
printf '%s\n' "$$" > "$lock_dir/pid"
restore_marker="${env_file}.restore-pending"
if [[ -e "$restore_marker" ]]; then
  echo 'A previous restore did not finish. Existing records are preserved; resolve that incomplete restore before deploying again.' >&2
  exit 1
fi

new_secret() {
  if command -v openssl >/dev/null; then openssl rand -hex 32;
  else docker run --rm node:24-alpine node -p "require('node:crypto').randomBytes(32).toString('hex')"; fi
}
if [[ ! -f "$env_file" ]]; then
  cp .env.production.example "$env_file"
fi
chmod 600 "$env_file"
existing_secret=$(sed -n 's/^SESSION_SECRET=//p' "$env_file" | tail -n 1)
if [[ -z "$existing_secret" || "$existing_secret" == replace-with-a-random-secret-before-starting ]]; then
  secret=$(new_secret)
  temporary=$(mktemp "${env_file}.XXXXXX")
  awk '!/^SESSION_SECRET=/' "$env_file" > "$temporary"
  printf 'SESSION_SECRET=%s\n' "$secret" >> "$temporary"
  mv "$temporary" "$env_file"
  unset secret
fi
compose() { docker compose --env-file "$env_file" -f "$compose_file" "${profile[@]}" "$@"; }
source_running() { docker compose -f "$source_compose" ps --status running -q api; }
export_source() {
  [[ -n "$(source_running)" ]] || { echo 'Start the local app before exporting its data.' >&2; return 1; }
  WORKOUT_ENV_FILE="$env_file" WORKOUT_COMPOSE_FILE="$source_compose" WORKOUT_BACKUP_DIR="$backup_dir" sh scripts/backup.sh
}
if "$export_only"; then
  archive=$(export_source)
  destination="$backup_dir/first-deploy.ejson"
  if [[ "$archive" != "$destination" ]]; then cp "$archive" "$destination"; fi
  chmod 600 "$destination"
  printf 'Data ready: %s\nCopy that private file to the new server, then run ./deploy.sh --import %s\n' "$destination" "$destination"
  exit 0
fi
compose config --quiet

# Host-specific values belong only in the ignored private environment file.
if [[ "$export_only" != true ]]; then
  configured_domain=${WORKOUT_DOMAIN:-$(sed -n 's/^WORKOUT_DOMAIN=//p' "$env_file" | tail -n 1)}
  configured_email=${LETSENCRYPT_EMAIL:-$(sed -n 's/^LETSENCRYPT_EMAIL=//p' "$env_file" | tail -n 1)}
  if [[ -z "$configured_domain" || "$configured_domain" == workout-tracker.example.com ]]; then
    [[ -t 0 ]] || { echo 'Set WORKOUT_DOMAIN to your app hostname.' >&2; exit 1; }
    read -r -p 'App hostname: ' configured_domain
  fi
  if [[ -z "$configured_email" || "$configured_email" == admin@example.com ]]; then
    [[ -t 0 ]] || { echo 'Set LETSENCRYPT_EMAIL for certificate notifications.' >&2; exit 1; }
    read -r -p 'Certificate email: ' configured_email
  fi
  [[ "$configured_domain" =~ ^[A-Za-z0-9][A-Za-z0-9.-]*\.[A-Za-z]{2,}$ && "$configured_email" =~ ^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$ ]] || { echo 'Enter a valid hostname and email.' >&2; exit 1; }
  temporary=$(mktemp "${env_file}.XXXXXX")
  awk '!/^WORKOUT_DOMAIN=/ && !/^LETSENCRYPT_EMAIL=/' "$env_file" > "$temporary"
  printf 'WORKOUT_DOMAIN=%s\nLETSENCRYPT_EMAIL=%s\n' "$configured_domain" "$configured_email" >> "$temporary"
  if cmp -s "$temporary" "$env_file"; then rm -f "$temporary"; else mv "$temporary" "$env_file"; fi
fi

# Decide whether to reuse the host's proxy. The original repo uses this network.
network=nginx-proxy
if ! docker network inspect "$network" >/dev/null 2>&1; then docker network create "$network" >/dev/null; fi
proxy_found=false
for container in $(docker ps --filter "network=$network" --format '{{.ID}}'); do
  image=$(docker inspect --format '{{.Config.Image}}' "$container")
  role=$(docker inspect --format '{{index .Config.Labels "com.github.nginx-proxy.nginx"}}' "$container")
  case "$image" in nginxproxy/nginx-proxy|nginxproxy/nginx-proxy:*|jwilder/nginx-proxy|jwilder/nginx-proxy:*) proxy_found=true ;; esac
  [[ "$role" != true ]] || proxy_found=true
done
if "$proxy_found"; then
  echo 'Using the existing HTTPS proxy.'
else
  profile=(--profile edge)
  echo 'Using the included HTTPS proxy.'
fi

if "$build"; then compose build api client; fi
compose up -d --wait --wait-timeout 180 mongodb
compose run --rm --no-deps -T api node --input-type=module -e "import {readConfig} from './src/config.js'; readConfig();"
state=$(compose run --rm --no-deps -T api node scripts/data.js status)
case "$state" in
  empty)
    if [[ -z "$import_file" && "$fresh" != true ]]; then
      if [[ -n "$(source_running)" ]]; then
        echo 'Copying your local workout data; the original database is preserved.'
        import_file=$(export_source)
      elif [[ -r "$backup_dir/first-deploy.ejson" ]]; then
        import_file="$backup_dir/first-deploy.ejson"
      elif [[ -r "$backup_dir/workout-tracker.ejson" ]]; then
        import_file="$backup_dir/workout-tracker.ejson"
      else
        echo 'Your existing history is not on this server. Copy the file from ./deploy.sh --export into backups/first-deploy.ejson and rerun, or use --fresh for an empty journal.' >&2
        exit 1
      fi
    fi
    if [[ -n "$import_file" ]]; then
      printf '%s\n' "$import_file" > "$restore_marker"
      compose run --rm --no-deps -T api node scripts/data.js restore < "$import_file"
      rm -f "$restore_marker"
    fi
    state=$(compose run --rm --no-deps -T api node scripts/data.js status)
    ;;
  ready|needs-password)
    [[ -z "$import_file" && "$fresh" != true ]] || { echo 'Production already has data; refusing to replace it.' >&2; exit 1; }
    ;;
  *) echo 'The production database is partially populated. Resolve the incomplete restore before deploying; existing records were preserved.' >&2; exit 1 ;;
esac

if [[ "$state" == empty || "$state" == needs-password ]]; then
  if [[ -n "${WORKOUT_PASSWORD_FILE:-}" ]]; then
    [[ -r "$WORKOUT_PASSWORD_FILE" ]] || { echo 'Cannot read WORKOUT_PASSWORD_FILE.' >&2; exit 1; }
    username=${WORKOUT_USERNAME:-athlete}
  else
    [[ -t 0 ]] || { echo 'First deployment needs an interactive terminal for your password, or WORKOUT_PASSWORD_FILE for automation.' >&2; exit 1; }
    read -r -p 'Username [athlete]: ' username
    username=${username:-athlete}
    while true; do
      read -r -s -p 'Choose a password (at least 12 characters): ' password; printf '\n'
      read -r -s -p 'Repeat password: ' repeated; printf '\n'
      if [[ "$password" == "$repeated" && ${#password} -ge 12 && ${#password} -le 72 ]]; then break; fi
      echo 'Passwords must match and be 12–72 characters. Try again.'
    done
  fi
  account=(--username "$username")
  [[ "$state" != needs-password ]] || account=(--username test --rename "$username")
  if [[ -n "${WORKOUT_PASSWORD_FILE:-}" ]]; then
    compose run --rm --no-deps -T api node scripts/account.js "${account[@]}" < "$WORKOUT_PASSWORD_FILE"
  else
    printf '%s' "$password" | compose run --rm --no-deps -T api node scripts/account.js "${account[@]}"
    unset password repeated
  fi
elif [[ "$state" == ready ]]; then
  echo 'Saving a production backup before updating.'
  WORKOUT_ENV_FILE="$env_file" WORKOUT_COMPOSE_FILE="$compose_file" WORKOUT_BACKUP_DIR="$backup_dir" sh scripts/backup.sh >/dev/null
else
  echo "Unexpected database state: $state. Deployment stopped." >&2
  exit 1
fi

legacy_container=${WEIGHT_TRACKER_CONTAINER:-mongodb}
weights_marker="${env_file}.legacy-weights-imported"
if "$copy_weights" || [[ ! -e "$weights_marker" ]]; then
  legacy_running=$(docker ps --filter "name=^/${legacy_container}$" --format '{{.ID}}')
  if [[ -n "$legacy_running" ]]; then
    echo 'Copying old weight history; the original database stays untouched.'
    mkdir -p "$backup_dir"
    legacy_snapshot=$(mktemp "$backup_dir/weight-tracker-weights.XXXXXX.ejson")
    legacy_code=$(cat api/scripts/export-legacy-weights.mongosh.js)
    docker exec -e "WEIGHT_TRACKER_USERNAME=${WEIGHT_TRACKER_USERNAME:-}" "$legacy_container" mongosh "${WEIGHT_TRACKER_DATABASE:-wt}" --quiet --eval "$legacy_code" > "$legacy_snapshot"
    target_username=${username:-${WORKOUT_USERNAME:-}}
    compose run --rm --no-deps -T -e "WORKOUT_USERNAME=$target_username" api node scripts/import-legacy-weights.js --apply < "$legacy_snapshot"
    printf '%s\n' "$legacy_snapshot" > "$weights_marker"
  elif "$copy_weights"; then
    echo "Old MongoDB container '$legacy_container' is not running. Set WEIGHT_TRACKER_CONTAINER if its name differs." >&2
    exit 1
  fi
fi
compose up -d --no-build --wait --wait-timeout 180
compose ps
domain=${WORKOUT_DOMAIN:-$(sed -n 's/^WORKOUT_DOMAIN=//p' "$env_file" | tail -n 1)}
printf '\nWorkout Tracker is running: https://%s\n' "${domain:-workout-tracker.example.com}"
printf '%s\n' 'DNS must point that hostname to this server for HTTPS to finish.'
