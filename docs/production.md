# Deploy Workout Tracker

Run this on the server from the repo:

```sh
./deploy.sh
```

The script creates private configuration if needed, builds the production images, reuses the existing nginx-proxy or starts the included HTTPS proxy, prepares the database, and waits for the app to become healthy.

On the first run it copies data from a running local workout-tracker installation automatically. It asks you to choose a username and password for the imported test account, preserving its history, weights, templates and streak. For later updates, run the same command: it backs up production first and keeps your account and session secret.

First setup asks for your app hostname and certificate email. These values stay in the private, Git-ignored `.env.production` file. DNS must point the hostname to this server, and ports 80/443 must reach the HTTPS proxy. Existing private settings are preserved during updates.

## Keep the old weight history on the same server

Keep the old weight-tracker running. `./deploy.sh` detects its production MongoDB container (`mongodb`, database `wt`) and copies the selected account's weigh-ins into your Workout Tracker account once. It never changes, stops, upgrades or shares the old database volume. The new app uses its own database, and your workout history/templates stay in place.

Dates and weights are preserved. Exact duplicate measurements are skipped; different measurements on the same day remain separate. Import identities survive backups, so reimporting does not recreate measurements you have subsequently edited. The old database is read only; exported snapshots omit account passwords and are kept privately under `backups/`.

If either database has multiple accounts, choose the accounts explicitly to avoid mixing their records:

```sh
WEIGHT_TRACKER_USERNAME=athlete WORKOUT_USERNAME=athlete ./deploy.sh
```

Use the actual old and new usernames if they differ. For a differently named old MongoDB container, set `WEIGHT_TRACKER_CONTAINER`; `WEIGHT_TRACKER_DATABASE` overrides the old database name. Source credentials remain unchanged. New weigh-ins should go in Workout Tracker after moving; this is a one-time copy, not continuous synchronization. To copy newly added old-app measurements later, run `./deploy.sh --import-weights`.

This copy is separate from moving your workout log from this development machine to the server. If the server has only the old weight-tracker, bring `backups/first-deploy.ejson` as described below so your workouts/templates are transferred too; the old server's weight history is then merged into that account.

## Moving to another server

The new server needs your data file once. On this machine:

```sh
./deploy.sh --export
```

Copy the repo and the private `backups/first-deploy.ejson` file to the server. The backup is ignored by Git, so it needs to be transferred separately. Then run:

```sh
./deploy.sh --import backups/first-deploy.ejson
```

After that, updates are simply `./deploy.sh`. Restore never overwrites existing production data. If no history is found, deployment stops instead of silently publishing an empty journal. Use `./deploy.sh --fresh` only when you intentionally want a new empty journal.

Save local-only drafts to your account before transferring data. The script briefly pauses API writes while backing up or exporting, then restarts the same container.

## Backups and automation

```sh
sh scripts/backup.sh
```

Backups are private files under `backups/`; copy them off the server too. For unattended first setup, set `WORKOUT_USERNAME` and `WORKOUT_PASSWORD_FILE` to a private password file. Regular updates need no password input. `./deploy.sh --help` lists the available options.

The script does not change DNS or install a host cron job. For scheduled backups, recovery, troubleshooting and manual deployment commands, see the [advanced production reference](production-reference.md).

## Local checks

```sh
python3 checks/deploy.py
python3 checks/legacy-weights.py
```

The deployment check uses a fake Docker CLI for first setup, updates, proxy reuse, imports, preserved secrets and failure recovery. The legacy weight check uses disposable MongoDB 6 time-series fixtures to verify ownership, dates, deduplication, repeat imports and source preservation. `python3 checks/production.py` separately verifies the real production images, typed data transfer, backups and persistent sessions using an isolated Docker project. These checks never deploy to the public domain or access the real old weight-tracker data.
