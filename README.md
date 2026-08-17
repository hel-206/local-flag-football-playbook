# Local Flag Football Playbook and Simulation App

A self-hosted app for manually drawing five-player American flag football
plays, simulating defensive coverage, and organizing plays with a team. It is
licensed under **AGPL-3.0-only**. See [LICENSE](LICENSE).

The supported installation is Docker Compose on one computer. It binds only to
`http://localhost:4180` by default. An optional Cloudflare Tunnel can later
publish it behind a Cloudflare Access allowlist without opening an inbound
router port.

## Quick start

Prerequisites: Docker Desktop or Docker Engine with the Compose plugin, and a
terminal. Clone or download this repository, then:

```bash
cp .env.example .env
# Edit .env: set a strong PLAYBOOK_POSTGRES_PASSWORD and your PLAYBOOK_ADMIN_EMAIL.
docker compose up -d --build
docker compose ps
```

Open `http://localhost:4180` and register **exactly** the email configured as
`PLAYBOOK_ADMIN_EMAIL`. That first matching signup becomes the application
administrator. Register and verify it locally before exposing the app to a
network or subdomain. Do not put an admin password in `.env`.

Before exposing a hosted copy, set `PLAYBOOK_SOURCE_URL` to its public source
repository and rebuild so remote users receive the AGPL source link in the UI.
The example configuration points to this project's public GitHub repository.

For complete installation, update, backup, restore, and recovery steps, see
[docs/SELF_HOSTING.md](docs/SELF_HOSTING.md). To publish an optional HTTPS
subdomain with Cloudflare Tunnel, see
[docs/CLOUDFLARE_TUNNEL.md](docs/CLOUDFLARE_TUNNEL.md).

## Operations

```bash
# Read service status and logs.
docker compose ps
docker compose logs --tail=100 playbook

# Create a restrictive Postgres custom dump in ./backups by default.
bash scripts/backup-db.sh

# Update after reviewing release notes; back up first.
bash scripts/backup-db.sh
docker compose pull
docker compose up -d --build
```

SMTP password recovery is optional. The base Compose file does not mount a
secret or enable it. Configure a local password file and use the documented
`docker-compose.smtp.yml` override only if the operator wants it.

## Development

```bash
npm ci
npm test
npm run build
docker compose config
```

The app intentionally supports explicit manual routes and deterministic local
simulation. It does not implement preset-formation application, simultaneous
co-drawing, forums/comments, inferred actions, image/OCR import,
server-generated animation, automated tactical scoring, film/tracking
comparison, or 3D views. Existing organization sharing uses exclusive edit
locks rather than a shared live drawing board.

## Security and contributions

Do not commit `.env`, SMTP password files, backups, database files, or private
keys. Report vulnerabilities privately as described in [SECURITY.md](SECURITY.md).
Copyright (C) 2026 Christopher Gorman. Changes must remain compatible with
AGPL-3.0-only; hosted modified versions
must offer their corresponding source to remote users as required by that
license.
