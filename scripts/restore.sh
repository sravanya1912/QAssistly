#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# QAssistly MongoDB Production Restore Script
# Usage: ./scripts/restore.sh <BACKUP_ARCHIVE_FILE>
# ==============================================================================

if [ -z "${1:-}" ]; then
  echo "Error: Backup archive file must be provided."
  echo "Usage: $0 <path_to_backup_archive.gz>"
  exit 1
fi

ARCHIVE_FILE="$1"

if [ ! -f "${ARCHIVE_FILE}" ]; then
  echo "Error: Archive file '${ARCHIVE_FILE}' not found."
  exit 1
fi

echo "[restore] WARNING: Restoring will overwrite existing data in database 'qassistly'!"
read -p "Are you sure you want to proceed? (y/N): " -r CONFIRM
if [[ ! "${CONFIRM}" =~ ^[Yy]$ ]]; then
  echo "[restore] Aborted by user."
  exit 0
fi

echo "[restore] Restoring MongoDB data from ${ARCHIVE_FILE}..."

if docker ps --format '{{.Names}}' | grep -q "qassistly-mongo"; then
  echo "[restore] Restoring to Docker container 'qassistly-mongo'..."
  docker exec -i qassistly-mongo mongorestore --gzip --drop --archive < "${ARCHIVE_FILE}"
else
  MONGO_URI="${MONGODB_URI:-mongodb://localhost:27017/qassistly}"
  echo "[restore] Restoring to URI ${MONGO_URI}..."
  mongorestore --uri="${MONGO_URI}" --gzip --drop --archive="${ARCHIVE_FILE}"
fi

echo "[restore] Database restore completed successfully."
