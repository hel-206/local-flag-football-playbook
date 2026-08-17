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

if [[ -f "${ENV_FILE}" ]]; then
  set -a
  # shellcheck disable=SC1090
  . "${ENV_FILE}"
  set +a
fi

: "${PLAYBOOK_POSTGRES_PASSWORD:?Set PLAYBOOK_POSTGRES_PASSWORD in ${ENV_FILE}}"
umask 077
mkdir -p "${BACKUP_DIR}"
chmod 700 "${BACKUP_DIR}"

timestamp="$(date +%Y%m%d_%H%M%S)"
backup_file="${BACKUP_FILE:-${BACKUP_DIR}/playbook_${timestamp}.dump}"
backup_parent="$(dirname "${backup_file}")"
mkdir -p "${backup_parent}"
if [[ -e "${backup_file}" ]]; then
  echo "Refusing to overwrite existing backup: ${backup_file}" >&2
  exit 1
fi
temp_file="$(mktemp "${backup_file}.tmp.XXXXXX")"
cleanup() {
  if [[ -n "${temp_file:-}" ]]; then
    rm -f -- "${temp_file}"
  fi
}
trap cleanup EXIT INT TERM

cd "${REPO_DIR}"
"${COMPOSE_CMD[@]}" exec -T postgres \
  env PGPASSWORD="${PLAYBOOK_POSTGRES_PASSWORD}" pg_dump --format=custom --no-owner --no-acl \
  --username "${PLAYBOOK_POSTGRES_USER:-playbook}" "${PLAYBOOK_POSTGRES_DB:-playbook}" > "${temp_file}"
chmod 600 "${temp_file}"
mv "${temp_file}" "${backup_file}"
temp_file=""
echo "Backup created: ${backup_file}"
