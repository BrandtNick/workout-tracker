# Workout Tracker

A personal journal for strength training, cardio, body weight and daily workout streaks. A clean, dark interface built for phones and desktops, with an installable PWA.

![Workout overview](docs/images/workouts-desktop.png)

<details>
<summary>Mobile views</summary>
<p>
<img src="docs/images/strength-mobile.png" alt="Strength workout: exercises, weight, reps and completed sets" width="260">
<img src="docs/images/weight-mobile.png" alt="Weight dashboard with date ranges and progress chart" width="260">
</p>
</details>

*Screenshots use synthetic preview data.*

- **Strength:** exercises, sets, reps, loads, previous-session hints and a rest timer.
- **Cardio:** walking, running, cycling and custom conditioning circuits.
- **Templates:** save routines and start fresh sessions from them.
- **Progress:** weight charts, exercise history and daily streaks. Multiple sessions count once per day.
- **Phone app:** home-screen installation, local workout drafts and updates when you choose. Account saves require internet.

## Run locally

```sh
docker compose up -d --build
docker compose exec api yarn seed
```

Open **http://localhost:3100** and sign in with **test / test**, or create an account. Demo seeding is optional and skips accounts with imported personal history.

## Deploy or update

```sh
./deploy.sh
```

Handles configuration, builds, backups and startup. On first setup, choose your account credentials. Existing weight-tracker history on the same server can be copied without changing its database.

See [deployment](docs/production.md), [usage](docs/usage.md), [data imports](docs/importing.md) and [checks](docs/testing.md).

Built with React, TypeScript, Chakra UI, Fastify and MongoDB. [MIT license](LICENSE).
