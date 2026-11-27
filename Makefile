SHELL := /bin/bash
PYTHON ?= python3
ENV_FILE ?= .env

# La chiave API serve al backend a runtime e al frontend a build-time.
# Letta dal .env senza stamparla nei log.
VITE_API_KEY ?= $(shell sed -n 's/^API_KEY=//p' $(ENV_FILE) 2>/dev/null | head -n1 | tr -d '"')
VITE_VIZ_URL ?= $(shell sed -n 's/^VITE_VIZ_URL=//p' $(ENV_FILE) 2>/dev/null | head -n1 | tr -d '"')

.PHONY: help setup frontend build up down logs dev \
        test test-backend test-worker test-frontend lint check backup clean

help:
	@echo "Comandi disponibili:"
	@echo "  make setup        - installa dipendenze, compila il frontend, avvia i servizi"
	@echo "  make frontend     - compila il frontend (npm ci + build)"
	@echo "  make build        - costruisce le immagini Docker"
	@echo "  make up           - avvia il sistema"
	@echo "  make down         - ferma il sistema"
	@echo "  make logs         - mostra i log"
	@echo "  make dev          - dev server Vite (proxy verso l'API su :8000)"
	@echo "  make test         - test backend + worker + frontend"
	@echo "  make lint         - ESLint sul frontend"
	@echo "  make check        - lint + test + build del frontend"
	@echo "  make backup       - backup dei casi"
	@echo "  make clean        - rimuove volumi e cache (chiede conferma)"

setup:
	bash scripts/setup.sh

build:
	docker compose build

up:
	docker compose up -d

down:
	docker compose down

logs:
	docker compose logs -f --tail=200

dev:
	cd frontend && npm run dev

frontend:
	cd frontend && npm ci
	cd frontend && VITE_API_KEY="$(VITE_API_KEY)" VITE_VIZ_URL="$(VITE_VIZ_URL)" npm run build

test: test-backend test-worker test-frontend

test-backend:
	cd backend && $(PYTHON) -m pytest tests -q

test-worker:
	cd worker && $(PYTHON) -m pytest tests -q

test-frontend:
	cd frontend && npm test

lint:
	cd frontend && npm run lint

check: lint test frontend

backup:
	bash scripts/backup.sh

clean:
	@echo "ATTENZIONE: rimuove i volumi Docker, inclusi TUTTI i casi di simulazione."
	@read -p "Scrivi 'si' per confermare: " ans && [ "$$ans" = "si" ]
	docker compose down -v
	rm -rf frontend/dist frontend/node_modules
