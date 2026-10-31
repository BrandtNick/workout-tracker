# Production deployment

The production files follow the old weight tracker's nginx-proxy/ACME setup. The default address is **https://workout-tracker.example.com**. The frontend serves the production build and proxies `/api/` internally to the API. There is no separate public API hostname, development source mount, or published API/MongoDB port.

Production uses Node 24, MongoDB 8, private registration, secure MongoDB-backed sessions, login throttling and health checks. The original development database remains on MongoDB 6. Never attach that database's volume directly to MongoDB 8; transfer the application records using the typed-data tool below. Its checksums and read-back verification preserve IDs, timestamps, weights, workouts, templates and import backups. Sessions are intentionally omitted.

## Configuration

```sh
cp .env.production.example .env.production
chmod 600 .env.production
openssl rand -hex 32
```

Put the generated value in `SESSION_SECRET` in `.env.production`. Set `WORKOUT_DOMAIN` and `LETSENCRYPT_EMAIL` as needed. Keep this file private; it is ignored by Git and excluded from images. Example/development secrets are rejected at startup. `ALLOW_REGISTRATION=false` hides account creation and rejects its API route. Production also refuses to start with the imported `test/test` password.

If `.env.production` has already been prepared for you, keep it and skip the copy/generation steps above. Do not replace an existing session secret during an ordinary update.

`TRUST_PROXY=uniquelocal` trusts private Docker-network peers, covering nginx-proxy and the frontend Nginx. The API is only on the private backend network. If your deployment uses different network ranges, configure explicit comma-separated proxy CIDRs. Untrusted peers' forwarded headers are ignored; never publish the API port or set trust to an unrestricted `true`.

Use **only** `docker-compose-prod.yml` for production, with the explicit environment file. Do not merge it with the development Compose file.

```sh
docker compose --env-file .env.production -f docker-compose-prod.yml config --quiet
docker compose --env-file .env.production -f docker-compose-prod.yml build
```

## Transfer the existing data

Pause workout logging while exporting from the local development app. Run this in the workout-tracker repo, where the current data lives:

Save any browser-local workout draft to your account first. Local drafts belong to that browser and site address and are not included in the database transfer; account drafts are included.

```sh
umask 077
mkdir -p backups
docker compose exec -T api node scripts/data.js export > backups/workout-tracker.ejson
```

Transfer this private file securely to the production host. It includes password hashes and personal logs and must not be committed or included in an image. The production project has its own database volume, separate from both development and the old weight tracker.

On the production host, start only the database and restore into the empty application database:

```sh
docker compose --env-file .env.production -f docker-compose-prod.yml up -d --wait mongodb
docker compose --env-file .env.production -f docker-compose-prod.yml run --rm --no-deps -T api node scripts/data.js restore < backups/workout-tracker.ejson
```

The restore checks its checksum, refuses to overwrite any existing application collection, and verifies every restored collection. If a restore is interrupted, retain the backup and inspect the partial target; rerunning deliberately refuses to merge into it. Do not delete a live production volume to retry a restore.

Rotate the imported account's credentials before starting production. This changes the same account, preserving its ID, history, weights, templates and streak. The password goes through stdin and does not appear in command arguments:

```sh
read -rsp 'New password (at least 12 characters): ' workout_password
printf '\n'
printf '%s' "$workout_password" | docker compose --env-file .env.production -f docker-compose-prod.yml run --rm --no-deps -T api node scripts/account.js --username test --rename athlete
unset workout_password
```

The prompt example uses Bash. Omit `--rename athlete` to keep the username. On a fresh database, the same tool without `--rename` creates the named account. Existing sessions for a changed account are revoked.

## HTTPS proxy and launch

Point the domain's DNS records to the production host. Port 80 and 443 must reach the nginx-proxy/ACME stack for HTTP-01 certificate issuance and HTTPS. If you publish an IPv6 address, it must reach that host too.

If the host already runs the old app's shared **nginx-proxy** network, nginx-proxy container and ACME companion, reuse them. Do not start a second proxy on ports 80/443:

```sh
docker compose --env-file .env.production -f docker-compose-prod.yml up -d --wait
```

On a new host without a proxy, create the external network once and enable the optional `edge` profile. This includes the nginx-proxy/ACME services adapted from the old repo, with their own certificate volumes:

```sh
docker network create nginx-proxy
docker compose --env-file .env.production -f docker-compose-prod.yml --profile edge up -d --wait
```

The shared proxy infrastructure keeps its network name; application services, images, database and domain use workout-tracker names. The services have no fixed container names, avoiding collisions with the old deployment. Public TLS issuance and the actual Samsung install dialog still need verification against the real domain.

## Checks and updates

```sh
docker compose --env-file .env.production -f docker-compose-prod.yml ps
docker compose --env-file .env.production -f docker-compose-prod.yml logs --tail=100 api client
```

Check HTTPS login, the four templates, imported history and streak, a saved workout, sign-out, and phone installation. Nginx revalidates HTML, the manifest and worker; hashed assets use immutable caching. The service worker excludes API responses. API sessions survive container restarts because they live in MongoDB.

Rebuild and recreate just the app services for an update. Do not stop the database or shared proxy, and do not use `down -v` on a real deployment:

```sh
docker compose --env-file .env.production -f docker-compose-prod.yml build api client
docker compose --env-file .env.production -f docker-compose-prod.yml up -d --no-deps --wait api client
```

Keep the previous images available for rollback. For frequent deployments, retain the previous hashed frontend assets too, so tabs that predate a release can still fetch their older chunks. Open app windows will offer updates when their new worker is ready.

## Backups

```sh
sh scripts/backup.sh
```

This briefly stops API writes, exports all application collections to a timestamped private file under `backups/`, and restarts the same API container even if export fails. Users may see a connection error during this short window. It includes account hashes, workouts, weights, templates, custom exercises and import backups. Restore using `data.js restore` into an empty database as above. Account sessions are not part of these portable backups.

Schedule this on the host, for example at 03:15 each day (replace the repo path with your deployed path):

```cron
15 3 * * * cd /opt/workout-tracker && sh scripts/backup.sh
```

Copy backups off the server and periodically verify a restore into a separate database. Retain a pre-deployment backup before updates; do not automatically delete the only backup.

## Local production verification

```sh
docker compose --env-file .env.production.example -f docker-compose-prod.yml build
python3 checks/production.py
```

The check uses an isolated Docker project and a disposable copy of the current development records. It verifies MongoDB 6-to-8 transfer, rejection of default credentials, credential rotation on that copy, private registration, Nginx routes/cache headers, secure cookies, record counts, the backup script's private output and sessions across the backup/restart cycle. It removes only its test containers and volume; it never launches the public proxy or requests a certificate. The domain and secret in your actual production environment are not changed by this check.
