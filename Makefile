.PHONY: help build up down logs frontend test lint coverage clean backup

help:
	@echo "Comandi disponibili:"
	@echo "  make build     - costruisce le immagini Docker"
	@echo "  make up        - avvia il sistema"
	@echo "  make down      - ferma il sistema"
	@echo "  make logs      - mostra i log"
	@echo "  make frontend  - costruisce il frontend sull'host (solo sviluppo)"
	@echo "  make test      - esegue tutti i test (backend, worker, frontend)"
	@echo "  make lint      - ruff (Python) + eslint (frontend)"
	@echo "  make coverage  - test con report di copertura"
	@echo "  make backup    - backup dei casi"
	@echo "  make clean     - rimuove volumi e cache"

build:
	docker compose build

up:
	docker compose up -d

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
	cd backend && python -m pytest tests -q --cov=app --cov-report=term-missing:skip-covered
	cd worker && xvfb-run -a python -m pytest tests -q --cov=. --cov-report=term-missing:skip-covered
	cd frontend && npm run test:coverage

backup:
	bash scripts/backup.sh

clean:
	@echo "ATTENZIONE: rimuove i volumi Docker, inclusi TUTTI i casi di simulazione."
	@read -p "Scrivi 'si' per confermare: " ans && [ "$$ans" = "si" ]
	docker compose down -v
	rm -rf frontend/dist frontend/node_modules