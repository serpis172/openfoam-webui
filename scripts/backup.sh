#!/usr/bin/env bash
# Backup coerente dei dati persistenti dello stack:
# - /data/cases      tutti i casi (configurazioni, run, risultati)
# - /data/users.json account locali, se presente
# - /data/webui.db   indice SQLite dei metadati, se presente (i case.json
#                    restano la fonte di verita' e sono gia' nel backup)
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
if docker compose exec -T api test -f /data/webui.db; then
  # copia consistente del DB SQLite (WAL) con il modulo sqlite3 di Python
  docker compose exec -T api python -c "import sqlite3; s=sqlite3.connect('/data/webui.db'); d=sqlite3.connect('/data/webui.db.bak'); s.backup(d); d.close(); s.close()"
  files="$files webui.db.bak"
fi

docker compose exec -T api tar -czf "/tmp/$ARCHIVE_NAME" -C /data $files
docker compose cp "api:/tmp/$ARCHIVE_NAME" "$BACKUP_DIR/"
docker compose exec -T api rm -f "/tmp/$ARCHIVE_NAME" /data/webui.db.bak

echo "Backup creato: $BACKUP_DIR/$ARCHIVE_NAME"
echo "Contenuto: $files"
echo "Ripristino: vedi docs/it/DEPLOY.md oppure docs/en/DEPLOY.md."
