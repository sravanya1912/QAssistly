#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# QAssistly MongoDB Production Backup Script
# Usage: ./scripts/backup.sh [BACKUP_DIR]
# ==============================================================================

BACKUP_DIR="${1:-./backups}"
TIMESTAMP=$(date +"%Y%m%d_%H%M%S")
BACKUP_FILE="${BACKUP_DIR}/qassistly_backup_${TIMESTAMP}.archive.gz"
RETENTION_DAYS=7

mkdir -p "${BACKUP_DIR}"

echo "[backup] Starting QAssistly MongoDB backup at $(date -u +"%Y-%m-%dT%H:%M:%SZ")..."

# If running within Docker Compose
if docker ps --format '{{.Names}}' | grep -q "qassistly-mongo"; then
  echo "[backup] Dumping from Docker container 'qassistly-mongo'..."
  docker exec qassistly-mongo mongodump --db=qassistly --archive --gzip > "${BACKUP_FILE}"
else
  # Using local or remote mongodump
  MONGO_URI="${MONGODB_URI:-mongodb://localhost:27017/qassistly}"
  echo "[backup] Dumping from URI ${MONGO_URI}..."
  mongodump --uri="${MONGO_URI}" --archive="${BACKUP_FILE}" --gzip
fi

BACKUP_SIZE=$(du -h "${BACKUP_FILE}" | cut -f1)
echo "[backup] Backup completed successfully: ${BACKUP_FILE} (${BACKUP_SIZE})"

# Prune backups older than RETENTION_DAYS
echo "[backup] Pruning backups older than ${RETENTION_DAYS} days..."
find "${BACKUP_DIR}" -name "qassistly_backup_*.archive.gz" -type f -mtime +${RETENTION_DAYS} -delete
echo "[backup] Retention policy applied."
