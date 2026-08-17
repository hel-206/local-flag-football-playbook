#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
ENV_FILE="${ENV_FILE:-${REPO_DIR}/.env}"
BACKUP_DIR="${BACKUP_DIR:-${REPO_DIR}/backups}"
COMPOSE_CMD=(docker compose)
if [[ -n "${COMPOSE_PROJECT:-}" ]]; then
  COMPOSE_CMD+=(-p "${COMPOSE_PROJECT}")
fi

if [[ $# -ne 1 || ! -f "$1" ]]; then
  echo "Usage: $0 /path/to/backup.dump" >&2
  echo "Backups are normally stored in ${BACKUP_DIR}" >&2
  exit 1
fi
if [[ -f "${ENV_FILE}" ]]; then
  set -a
  # shellcheck disable=SC1090
  . "${ENV_FILE}"
  set +a
fi
: "${PLAYBOOK_POSTGRES_PASSWORD:?Set PLAYBOOK_POSTGRES_PASSWORD in ${ENV_FILE}}"

backup_file="$1"
echo "WARNING: this replaces every table in the configured Docker Compose database."
echo "Create and verify a current backup first: bash scripts/backup-db.sh"
if [[ "${RESTORE_CONFIRM:-}" != "RESTORE" ]]; then
  echo "Refusing to restore. Re-run with RESTORE_CONFIRM=RESTORE after verifying the target." >&2
  exit 1
fi

cd "${REPO_DIR}"
if ! "${COMPOSE_CMD[@]}" exec -T postgres pg_restore --list < "${backup_file}" >/dev/null; then
  echo "Refusing to restore: the file is not a readable Postgres custom dump." >&2
  exit 1
fi
"${COMPOSE_CMD[@]}" stop playbook
if ! "${COMPOSE_CMD[@]}" exec -T postgres \
  env PGPASSWORD="${PLAYBOOK_POSTGRES_PASSWORD}" pg_restore --clean --if-exists --single-transaction \
  --exit-on-error --no-owner --no-acl --username "${PLAYBOOK_POSTGRES_USER:-playbook}" \
  --dbname "${PLAYBOOK_POSTGRES_DB:-playbook}" < "${backup_file}"; then
  echo "Restore failed; the transaction was rolled back. Restarting the application." >&2
  "${COMPOSE_CMD[@]}" up -d --wait --no-recreate playbook || true
  exit 1
fi
"${COMPOSE_CMD[@]}" up -d --wait --no-recreate playbook
echo "Restore complete. Verify the application before exposing it."
