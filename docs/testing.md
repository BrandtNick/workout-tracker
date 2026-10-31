# Checks

With the development Compose stack running:

```sh
docker compose exec api yarn test
docker compose exec client yarn lint
docker compose exec client yarn build
```

The API suite uses isolated process-specific test databases and removes them afterward. It covers ownership, validation, templates, calendar/streak rules, secure sessions, login limits and data transfer.

Browser checks need Python 3 and Google Chrome on the host:

```sh
python3 checks/browser.py
python3 checks/pwa.py
python3 checks/deploy.py
python3 checks/legacy-weights.py
```

- `browser.py` uses the local demo account, creates temporary sessions/templates, then removes them. Screenshots and its browser profile are ignored by Git.
- `pwa.py` uses the production frontend build and a temporary localhost preview. It checks installability, offline draft recovery, private cache exclusion and safe updates across tabs, without changing account records.
- `deploy.py` uses a fake Docker CLI for setup/update/failure scenarios and never deploys services.
- `legacy-weights.py` uses disposable MongoDB 6 time-series fixtures; it never accesses the actual old weight-tracker data.

Test the actual production images separately:

```sh
docker compose --env-file .env.production.example -f docker-compose-prod.yml build
python3 checks/production.py
```

This copies development records into a disposable Docker project, verifies migration, backups and session persistence, then removes its test containers/volume. It never starts the public proxy or changes source records. Actual public HTTPS and native phone installation need a final check against the deployed domain.

## Design assets

`client/public/icon.svg` is the source for the WT app icon. Regenerate platform icons with `python3 checks/icons.py`.

`python3 checks/readme.py` captures the real UI using synthetic API fixtures. It writes only the public preview images under `docs/images/`; no personal account data is requested or modified. Its separate Chrome profile is ignored by Git.
