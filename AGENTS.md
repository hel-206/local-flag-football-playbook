# Local Flag Football Playbook and Simulation App

This is a self-hosted React and Express application. Docker Compose is the
supported production installation: the `playbook` service serves the SPA and
API, and the `postgres` service stores all application data in a named volume.

## Working safely

- Keep changes small and focused. Inspect existing patterns and tests before
  editing. Use `npm test`, `npm run build`, and `docker compose config` for
  relevant changes.
- Do not commit `.env`, SMTP password files, keys, backup dumps, database
  files, or credentials. Copy `.env.example` to `.env` locally instead.
- Database data is user-owned. Never run `docker compose down -v`, `docker
  volume prune`, broad deletion commands, or restore a dump without the
  operator's explicit confirmation. Use `scripts/backup-db.sh` before a
  migration, upgrade, or restore.
- The default Compose port binds to `127.0.0.1`. Have the operator register
  the configured `PLAYBOOK_ADMIN_EMAIL` locally before exposing the app through
  a reverse proxy or Cloudflare Tunnel. For an organization-facing hostname,
  require a Cloudflare Access email/domain allowlist unless the operator
  explicitly accepts unrestricted public signup.
- Do not publish, deploy, create external repositories, or change host,
  tunnel, DNS, or email-provider configuration without the operator's explicit
  approval.

## Configuration

`PLAYBOOK_POSTGRES_PASSWORD` and `PLAYBOOK_ADMIN_EMAIL` are required for
Compose. The first signup matching the normalized configured admin email is an
administrator; other signups are ordinary users. SMTP is optional and is
configured only through the SMTP Compose override and a local secret file.
Set `PLAYBOOK_SOURCE_URL` and rebuild before public exposure so the UI offers
the deployed source to remote users.

## Product boundaries

This app deliberately supports manual play drawing, explicit route geometry,
and deterministic local simulation. Do not add or expand any of the following
without explicit product and legal review:

- preset-formation application;
- simultaneous co-drawing or a common live editing board (exclusive edit locks
  are intentional);
- forums, comments, or social feeds;
- inferred player actions from drawings;
- image, video, or OCR import;
- server-generated animation;
- automated tactical scoring, film/tracking comparison, or 3D views.

Existing organizations, team vaults, invitations, permissions, sharing, and
exclusive edit locks are in scope. Do not redesign their access controls
casually.

## Contribution and release

Use a focused branch and preserve user changes. Public contributions should be
compatible with `AGPL-3.0-only`; do not add dependencies or copied assets whose
license is unclear. GitHub Actions must use hosted runners only and must never
receive deployment or production secrets. See `README.md`, `docs/SELF_HOSTING.md`,
and `docs/CLOUDFLARE_TUNNEL.md` for the supported operator workflows.
