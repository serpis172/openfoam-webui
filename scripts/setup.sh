#!/usr/bin/env bash
set -euo pipefail

echo "=== Setup OpenFOAM Web UI ==="

if ! command -v docker >/dev/null 2>&1; then
  echo "Errore: Docker non installato."
  exit 1
fi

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
fi

# Una REDIS_PASSWORD lasciata al valore di esempio e' una password pubblica.
# La generiamo qui invece di limitarci a un avviso: il setup deve produrre
# un'installazione utilizzabile, non una da sistemare a mano.
if grep -q '^REDIS_PASSWORD=cambia-questa-password' .env; then
  NEW_PASSWORD="$(openssl rand -hex 16 2>/dev/null || python3 -c 'import secrets; print(secrets.token_hex(16))')"
  sed -i.bak "s|^REDIS_PASSWORD=.*|REDIS_PASSWORD=${NEW_PASSWORD}|" .env
  rm -f .env.bak
  echo "Generata una REDIS_PASSWORD casuale in .env"
fi

if ! command -v node >/dev/null 2>&1; then
  echo "Errore: Node.js non installato. Installa Node.js LTS."
  exit 1
fi

# Un frontend/dist creata da root (tipicamente da un container avviato prima
# della build) impedisce a npm di scriverci: EACCES.
if [ -e frontend/dist ] && [ ! -w frontend/dist ]; then
  echo "Errore: frontend/dist non e' scrivibile dal tuo utente (probabilmente creata da root)."
  echo "Rimuovila e rilancia: sudo rm -rf frontend/dist && bash scripts/setup.sh"
  exit 1
fi

# Il frontend conosce la chiave API solo a build-time. Senza questo
# passaggio, impostare API_KEY rende ogni chiamata 401 dalla UI.
API_KEY_VALUE="$(sed -n 's/^API_KEY=//p' .env | head -n1 | tr -d '"')"
VIZ_URL_VALUE="$(sed -n 's/^VITE_VIZ_URL=//p' .env | head -n1 | tr -d '"')"
VIZ_PORT_VALUE="$(sed -n 's/^VIZ_PORT=//p' .env | head -n1 | tr -d '"')"

echo "Installazione dipendenze frontend..."
cd frontend
if [ -f package-lock.json ]; then
  npm ci
else
  npm install
fi

echo "Build frontend..."
VITE_API_KEY="$API_KEY_VALUE" VITE_VIZ_URL="$VIZ_URL_VALUE" npm run build
cd ..

if [ -n "$API_KEY_VALUE" ]; then
  echo "Frontend compilato con API_KEY. Nota: la chiave e' nel bundle JS"
  echo "(limite noto, vedi docs/it/README.md#sicurezza)."
fi

echo "Build immagini Docker..."
docker compose build

echo "Avvio servizi..."
docker compose up -d

if command -v curl >/dev/null 2>&1; then
  echo "Attendo che l'API risponda..."
  for _ in $(seq 1 30); do
    if curl -fsS http://localhost:8000/api/health >/dev/null 2>&1; then
      break
    fi
    sleep 2
  done

  if curl -fsS http://localhost:8000/api/health >/dev/null 2>&1; then
    echo "API pronta."
  else
    echo "ATTENZIONE: l'API non risponde ancora su :8000. Controlla 'docker compose ps' e 'docker compose logs api'."
  fi
fi

echo ""
echo "Fatto!"
echo "Apri: http://localhost:8000"
echo "Viewer 3D: http://localhost:${VIZ_PORT_VALUE:-8081}"
