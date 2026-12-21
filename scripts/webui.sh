#!/usr/bin/env bash
# Comando semplice per avviare, fermare o riavviare la WebUI e tutti i suoi
# componenti (Redis, API/frontend, worker).
#
#   ./scripts/webui.sh start     avvia tutto (primo avvio: vedi scripts/setup.sh)
#   ./scripts/webui.sh stop      ferma tutti i container
#   ./scripts/webui.sh restart   riavvia tutti i container
#   ./scripts/webui.sh status    mostra lo stato dei container
#   ./scripts/webui.sh logs      segue i log di tutti i servizi
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

usage() {
  cat <<'EOF'
Uso: ./scripts/webui.sh <comando>

  start    avvia la WebUI e tutti i componenti (Redis, API/frontend, worker)
  stop     ferma tutti i componenti (i dati restano nei volumi Docker)
  restart  riavvia tutti i componenti
  status   mostra lo stato dei container
  logs     segue i log di tutti i servizi

Primo avvio: copia .env.example in .env, imposta le password e lancia
`bash scripts/setup.sh`, poi usa `./scripts/webui.sh start`.
EOF
}

if ! command -v docker >/dev/null 2>&1; then
  echo "Errore: Docker non installato." >&2
  exit 1
fi

if ! docker compose version >/dev/null 2>&1; then
  echo "Errore: Docker Compose plugin non installato (comando 'docker compose')." >&2
  exit 1
fi

CMD="${1:-start}"

case "$CMD" in
  start)
    if [ ! -f .env ]; then
      cp .env.example .env
      echo "Creato .env da .env.example: imposta REDIS_PASSWORD, API_KEY e AUTH_PASSWORD." >&2
    fi
    if ! docker info >/dev/null 2>&1; then
      echo "Errore: il daemon Docker non risponde. Avvialo e riprova." >&2
      exit 1
    fi
    docker compose up -d --remove-orphans
    echo "WebUI avviata su http://localhost:8000"
    ;;
  stop)
    docker compose stop
    echo "WebUI fermata. Per riavviarla: ./scripts/webui.sh start"
    ;;
  restart)
    docker compose restart
    echo "WebUI riavviata su http://localhost:8000"
    ;;
  status)
    docker compose ps
    ;;
  logs)
    docker compose logs -f --tail=200
    ;;
  -h|--help|help)
    usage
    ;;
  *)
    echo "Comando sconosciuto: $CMD" >&2
    usage >&2
    exit 1
    ;;
esac
