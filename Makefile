.PHONY: help start stop restart build up down logs frontend test lint coverage check-real clean backup

help:
	@echo "Comandi disponibili:"
	@echo "  make start     - avvia la WebUI e tutti i componenti (./scripts/webui.sh start)"
	@echo "  make stop      - ferma tutti i componenti (./scripts/webui.sh stop)"
	@echo "  make restart   - riavvia tutti i componenti (./scripts/webui.sh restart)"
	@echo "  make build     - costruisce le immagini Docker"
	@echo "  make up        - avvia il sistema"
	@echo "  make down      - ferma il sistema"
	@echo "  make logs      - mostra i log"
	@echo "  make frontend  - costruisce il frontend sull'host (solo sviluppo)"
	@echo "  make test      - esegue tutti i test (backend, worker, frontend)"
	@echo "  make lint      - ruff (Python) + eslint (frontend)"
	@echo "  make coverage  - test con report di copertura (fallisce sotto soglia)"
	@echo "  make check-real - verifica end-to-end su macchina vera (STL=x.stl MESH=cfMesh; senza STL usa blockMesh)"
	@echo "  make backup    - backup dei casi"
	@echo "  make clean     - rimuove volumi e cache"

start:
	bash scripts/webui.sh start

stop:
	bash scripts/webui.sh stop

restart:
	bash scripts/webui.sh restart

build:
	docker compose build

up:
	docker compose up -d --remove-orphans

down:
	docker compose down

logs:
	docker compose logs -f --tail=200

frontend:
	cd frontend && npm install && npm run build

test:
	cd backend && python -m pytest tests -q
	cd worker && xvfb-run -a python -m pytest tests -q
	cd frontend && npm run typecheck && npm test

lint:
	ruff check backend worker
	cd frontend && npm run lint

coverage:
	cd backend && python -m pytest tests -q --cov=app --cov-report=term-missing:skip-covered --cov-fail-under=80
	cd worker && xvfb-run -a python -m pytest tests -q --cov=. --cov-report=term-missing:skip-covered --cov-fail-under=85
	cd frontend && npm run test:coverage

# Verifica completa su macchina vera: mesh reale, solver reale, permessi e
# endpoint veri. Scrive un rapporto in reports/. Richiede lo stack avviato.
check-real:
	python3 scripts/real_machine_check.py --mesh $(or $(MESH),$(if $(STL),cfMesh,blockMesh)) $(if $(STL),--stl $(STL),)

backup:
	bash scripts/backup.sh

clean:
	@echo "ATTENZIONE: rimuove i volumi Docker, inclusi TUTTI i casi di simulazione."
	@read -p "Scrivi 'si' per confermare: " ans && [ "$$ans" = "si" ]
	docker compose down -v
	rm -rf frontend/dist frontend/node_modules