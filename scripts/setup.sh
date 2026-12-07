#!/usr/bin/env bash
set -euo pipefail

echo "=== Setup OpenFOAM Web UI ==="

if ! command -v docker >/dev/null 2>&1; then
  echo "Errore: Docker non installato."
  exit 1
fi

# `command -v docker compose` controllava solo "docker": il plugin Compose
# non veniva mai verificato. `docker compose version` lo verifica davvero
# (e fallisce anche se il daemon non e' raggiungibile dal client).
if ! docker compose version >/dev/null 2>&1; then
  echo "Errore: Docker Compose plugin non installato (comando 'docker compose')."
  exit 1
fi

if ! docker info >/dev/null 2>&1; then
  echo "Errore: il daemon Docker non risponde. Avvialo (su WSL2: Docker Desktop"
  echo "aperto con l'integrazione WSL attiva, oppure 'sudo service docker start')"
  echo "e verifica di essere nel gruppo 'docker' (sudo usermod -aG docker \$USER)."
  exit 1
fi

if [ ! -f .env ]; then
  cp .env.example .env
  echo "Creato .env da .env.example"
  echo "IMPORTANTE: modifica REDIS_PASSWORD in .env"
fi

if grep -q '^REDIS_PASSWORD=cambia-questa-password' .env; then
  echo "ATTENZIONE: REDIS_PASSWORD e' ancora il valore di esempio. Cambiala in .env"
  echo "(consigliato: openssl rand -hex 16) - solo caratteri alfanumerici."
fi

# Il frontend non si costruisce piu' qui: lo costruisce l'immagine dell'API
# (backend/Dockerfile, stage "frontend") e docker-compose le passa API_KEY
# come VITE_API_KEY. Serviva Node sul host solo per questo, e un dist/
# rimasto indietro rispetto al codice veniva servito comunque.

echo "Build immagini Docker (API + frontend + worker, puo' richiedere minuti)..."
docker compose build

echo "Avvio servizi..."
docker compose up -d

echo ""
echo "Fatto!"
echo "Apri: http://localhost:8000"