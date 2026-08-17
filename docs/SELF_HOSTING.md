# Self-hosting

## Before starting

Install Docker Desktop (macOS/Windows) or Docker Engine plus the Compose plugin
(Linux). Keep this repository and its Docker volume on storage that is backed
up. The database volume is user data: do not use `docker compose down -v` or
`docker volume prune` for this app.

## Install locally

1. Clone the repository, then run `cp .env.example .env`.
2. Edit `.env`. Set a long random `PLAYBOOK_POSTGRES_PASSWORD` and the real
   `PLAYBOOK_ADMIN_EMAIL` for the initial administrator. Keep
   `APP_BASE_URL=http://localhost:4180` and `COOKIE_SECURE=false`.
3. Start the local-only installation:

   ```bash
   docker compose up -d --build
   docker compose ps
   ```

4. Open `http://localhost:4180`, sign up with the configured admin email, and
   confirm the Admin panel appears. Other addresses register as ordinary users.
5. Make a backup before inviting users or changing exposure:

   ```bash
   bash scripts/backup-db.sh
   ```

If startup fails, run `docker compose logs --tail=100 playbook`. Missing or
invalid required values in `.env` stop Compose/server startup instead of
silently creating an unexpected administrator.

Before any public exposure, set `PLAYBOOK_SOURCE_URL` to the hosted version's
public source repository and rebuild. The sidebar then gives remote users a
direct source-code link as required for hosted AGPL modifications.

## Update

Read the release notes, then back up before replacing images or running new
migrations:

```bash
bash scripts/backup-db.sh
git pull
docker compose up -d --build
docker compose ps
```

For a downloaded source archive, replace `git pull` with the project’s release
update instructions. Do not overwrite `.env` or the named Docker volume.

## Backup and restore

`bash scripts/backup-db.sh` creates a Postgres custom dump in `./backups` with
restrictive permissions. Set `BACKUP_DIR=/safe/path` to store it elsewhere.
Copy dumps to a separate protected device or backup service.

Restore replaces the configured database. First make a fresh backup, stop
exposure to users, and verify the exact dump path. Then run:

```bash
RESTORE_CONFIRM=RESTORE bash scripts/restore-db.sh /safe/path/playbook_YYYYMMDD_HHMMSS.dump
```

The explicit confirmation is intentional. Check `docker compose logs` and sign
in locally after restoring.

## Optional email recovery

Email recovery is disabled in the base install. To enable it, create a local
file outside this repository containing only the SMTP password/API key and
restrict it to the operator. Set SMTP values and `SMTP_PASSWORD_FILE` in
`.env`, then start with:

```bash
docker compose -f docker-compose.yml -f docker-compose.smtp.yml up -d --build
```

Set `APP_BASE_URL` to the final HTTPS URL before enabling recovery. Never put
the password in `.env`, Compose YAML, shell history, or Git.

## For coding agents

An agent should inspect `AGENTS.md`, preserve `.env` and Docker volumes, run
`npm test`, `npm run build`, and `docker compose config`, and avoid broad Docker
cleanup. It must not create a public endpoint, change DNS, or enable SMTP
without an operator’s explicit approval.
