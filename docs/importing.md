# Importing data

## Existing weight-tracker

The deploy script can copy the old account's measurements on the same server without changing, stopping or upgrading the old app/database. Dates and weights are preserved, exact duplicates are skipped, and source identities prevent repeat imports from recreating edited measurements. See [deployment](production.md) for account selection and container names.

## Workout Tracker backup

Use `./deploy.sh --export` locally and transfer the resulting private `backups/first-deploy.ejson` separately from Git. On the server, run `./deploy.sh --import backups/first-deploy.ejson`. Restores preserve BSON IDs/dates and verify checksums and record contents. They refuse to overwrite populated collections. Sessions are intentionally omitted; sign in again after restoring.

## Discord workout history

Keep the source log in `message.txt`, optionally supplemented by `message-supplement.txt`. These files and generated reports under `api/imports/` are ignored by Git and excluded from production images.

Preview the import for an existing account before applying it:

```sh
python3 checks/import-discord.py --username yourname
python3 checks/import-discord.py --username yourname --apply
```

Use `--replace-demo` only to archive and replace the known demo seed records. It preserves manually entered records. The importer writes private backups and an audit report, skips existing source identities and does not overwrite user edits on reimport.

Unknown durations and loads stay unknown. Distance-only activities and date-only posts are supported. Explicit recorded pace can derive duration and is marked as calculated. Conditioning instructions stay separate from strength progress; ambiguous notation remains in original notes. Rehab beside another activity remains in that session's notes. Swedish `mil` converts to 10 km.

Review ambiguous dates, duplicated day labels and inferred values in the audit report. Personal logs and backup files include health data and account information; keep them private and out of Git.
