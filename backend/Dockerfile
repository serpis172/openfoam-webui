# --- Frontend ------------------------------------------------------------
# Il bundle viene costruito qui, non sull'host. Prima docker-compose montava
# ./frontend/dist in sola lettura: senza `npm run build` sul host (e senza
# Node installato) l'API serviva solo "Frontend non costruito", e dopo un
# `git pull` restava servito un dist vecchio (pagina bianca). Ora
# `docker compose build` produce da solo uno stack completo.
FROM node:26-slim AS frontend

WORKDIR /frontend

# solo i manifest: il layer di npm ci resta in cache finche' non cambia un
# pacchetto, invece di invalidarsi a ogni modifica di un .tsx
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY frontend/ ./

# Nessuna chiave API nel bundle: la UI usa il login con cookie di sessione
# HttpOnly (vedi frontend/src/api/client.ts).
RUN npm run build

# --- API -----------------------------------------------------------------
# Python 3.12: le dipendenze pinnate (numpy <2.3, pydantic-core 2.14.4)
# hanno ruote pronte per 3.12; su 3.15 mancano e la build fallisce.
FROM python:3.12-slim

WORKDIR /app

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

RUN apt-get update && apt-get install -y --no-install-recommends \
    gcc \
    libgl1 \
    libxrender1 \
    libx11-6 \
    && rm -rf /var/lib/apt/lists/*

COPY backend/requirements.lock .
RUN pip install --no-cache-dir -r requirements.lock

COPY backend/app ./app
COPY --from=frontend /frontend/dist /app/static

EXPOSE 8000

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
