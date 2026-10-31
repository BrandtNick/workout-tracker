#!/bin/sh
# Quiesce API writes, export typed app data, and restart the same API container.
set -eu
cd "$(dirname "$0")/.."
umask 077
workout_env=${WORKOUT_ENV_FILE:-.env.production}
workout_compose=${WORKOUT_COMPOSE_FILE:-docker-compose-prod.yml}
workout_backups=${WORKOUT_BACKUP_DIR:-backups}
compose() { docker compose --env-file "$workout_env" -f "$workout_compose" "$@"; }
mkdir -p "$workout_backups"
temporary=$(mktemp "$workout_backups/.export.XXXXXX")
backup="$workout_backups/workout-tracker-$(date -u +%Y%m%dT%H%M%SZ).ejson"
was_running=no
cleanup() {
  result=$?
  rm -f "$temporary"
  if [ "$was_running" = yes ]; then compose start api >&2 || result=1; fi
  exit "$result"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
if [ -n "$(compose ps --status running -q api)" ]; then
  was_running=yes
  compose stop api >&2
fi
compose run --rm --no-deps -T api node scripts/data.js export > "$temporary"
if [ -e "$backup" ]; then echo 'Backup filename already exists; try again in a moment.' >&2; exit 1; fi
mv "$temporary" "$backup"
echo "Backup created: $backup" >&2
printf '%s\n' "$backup"
