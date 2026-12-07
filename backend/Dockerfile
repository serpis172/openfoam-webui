# --- Frontend ------------------------------------------------------------
# Il bundle viene costruito qui, non sull'host. Prima docker-compose montava
# ./frontend/dist in sola lettura: senza `npm run build` sul host (e senza
# Node installato) l'API serviva solo "Frontend non costruito", e dopo un
# `git pull` restava servito un dist vecchio (pagina bianca). Ora
# `docker compose build` produce da solo uno stack completo.
FROM node:20-slim AS frontend

WORKDIR /frontend

# solo i manifest: il layer di npm ci resta in cache finche' non cambia un
# pacchetto, invece di invalidarsi a ogni modifica di un .tsx
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY frontend/ ./

# La chiave API del backend va incorporata nel bundle (vedi
# frontend/src/api/client.ts), altrimenti con API_KEY impostata ogni
# richiesta della UI riceve 401. docker-compose la passa come build arg
# dall'API_KEY del .env.
ARG VITE_API_KEY=""
ENV VITE_API_KEY=${VITE_API_KEY}
RUN npm run build

# --- API -----------------------------------------------------------------
FROM python:3.15-slim

WORKDIR /app

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

RUN apt-get update && apt-get install -y --no-install-recommends \
    gcc \
    libgl1 \
    libxrender1 \
    libx11-6 \
    && rm -rf /var/lib/apt/lists/*

COPY backend/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY backend/app ./app
COPY --from=frontend /frontend/dist /app/static

EXPOSE 8000

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
