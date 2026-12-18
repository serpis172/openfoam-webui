#!/usr/bin/env bash
# Backup coerente dei dati persistenti dello stack:
# - /data/cases      tutti i casi (configurazioni, run, risultati)
# - /data/users.json account locali, se presente
# Uso: bash scripts/backup.sh
# Il ripristino e' descritto in docs/it/DEPLOY.md e docs/en/DEPLOY.md.
set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-./backups}"
DATE="$(date +%Y%m%d_%H%M%S)"
ARCHIVE_NAME="openfoam-backup-$DATE.tar.gz"

mkdir -p "$BACKUP_DIR"

files="cases"
if docker compose exec -T api test -f /data/users.json; then
  files="users.json cases"
fi

docker compose exec -T api tar -czf "/tmp/$ARCHIVE_NAME" -C /data $files
docker compose cp "api:/tmp/$ARCHIVE_NAME" "$BACKUP_DIR/"
docker compose exec -T api rm -f "/tmp/$ARCHIVE_NAME"

echo "Backup creato: $BACKUP_DIR/$ARCHIVE_NAME"
echo "Contenuto: $files"
echo "Ripristino: vedi docs/it/DEPLOY.md oppure docs/en/DEPLOY.md."
