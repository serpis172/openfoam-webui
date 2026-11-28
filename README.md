# OpenFOAM Web UI

[![CI](https://github.com/serpis172/openfoam-webui/actions/workflows/ci.yml/badge.svg)](https://github.com/serpis172/openfoam-webui/actions/workflows/ci.yml)

Interfaccia web per creare, mescare ed eseguire casi
[OpenFOAM](https://www.openfoam.com/) dal browser, senza terminale.
A web interface to create, mesh and run OpenFOAM cases from the browser.

**Documentazione completa / Full documentation:**
[🇮🇹 Italiano](docs/it/README.md) · [🇬🇧 English](docs/en/README.md)

**Architettura / Architecture:**
[🇮🇹](docs/it/ARCHITECTURE.md) · [🇬🇧](docs/en/ARCHITECTURE.md)

**Audit e stato del progetto / Audit and project status:**
[`AUDIT.md`](AUDIT.md)

## Cosa fa / What it does

- Casi di simulazione con metadati, storico run, clone e cancellazione.
- Upload geometria (STL/OBJ/VTK), preview 3D e controllo di
  watertightness nel browser.
- Wizard di fisica e boundary condition con validazione lato server
  (nomi patch, tipi, campo di turbolenza, dominio).
- Meshing `blockMesh` / `snappyHexMesh` / `cfMesh` con raffinamento per
  distanza e per regione, validazione della qualità e preview WebGL della
  mesh.
- Solver incomprimibili, comprimibili e con scambio termico
  (`simpleFoam`, `pimpleFoam`, `rhoSimpleFoam`, `rhoPimpleFoam`,
  `buoyantSimpleFoam`, `buoyantPimpleFoam`, …), seriali o MPI.
- Turbolenza k-ω SST, k-ε, Spalart-Allmaras (campi `nut` inclusi).
- Log e residui in tempo reale via WebSocket (con fallback al polling),
  annullamento dei job, report di mesh e di simulazione.
- Viewer 3D dei risultati: VTK nativo nel browser (vtk.js) sulle patch
  `.vtp`, Trame per i volumi, download ZIP del caso.
- Accesso con sessione (login, cookie HttpOnly, sessione revocabile in
  Redis) oppure API key per script e CI.

## Avvio rapido / Quick start

Requisiti: Docker + Compose plugin, Node.js 20 LTS, alcuni GB di disco
(l'immagine worker include OpenFOAM).

```bash
cp .env.example .env
# REDIS_PASSWORD viene generata da setup.sh se è ancora il valore di esempio.
# Se vuoi proteggere l'API, imposta API_KEY (openssl rand -hex 32).

bash scripts/setup.sh
```

`setup.sh` installa il frontend con `npm ci`, lo compila **iniettando la
chiave API**, costruisce le immagini e avvia i servizi.

- App: <http://localhost:8000>
- Viewer 3D: <http://localhost:8081> (porta `VIZ_PORT`)
- OpenAPI: <http://localhost:8000/docs>

## Sviluppo / Development

```bash
make test      # backend + worker + test frontend
make lint      # ESLint
make check     # lint + test + build frontend
make dev       # Vite su :5173 con proxy /api -> :8000
```

Il backend richiede `pip install -r backend/requirements-dev.txt`; il
worker `pip install -r worker/requirements-dev.txt`. I test di
integrazione con OpenFOAM reale sono in `backend/tests/integration/` e
richiedono `OPENFOAM_BASHRC`.

## Architettura in breve / Architecture at a glance

| Servizio | Ruolo | Porta |
|---|---|---|
| `api` | FastAPI; serve anche il frontend compilato | 8000 |
| `worker` | Celery; esegue OpenFOAM in subprocess | – |
| `viz` | trame + PyVista, viewer 3D read-only | 8081 |
| `redis` | broker/backend Celery e flag di cancellazione | – |

Il volume `cases` è condiviso: API e worker leggono/scrivono, il viewer
legge soltanto. Dettagli e flusso completo in
[`docs/en/ARCHITECTURE.md`](docs/en/ARCHITECTURE.md).

## Sicurezza / Security

L'app è pensata per uso **locale o self-hosted a singolo utente**. Con
`AUTH_PASSWORD` impostata l'accesso passa da una pagina di login e da una
sessione (cookie `HttpOnly`, token in Redis, revocabile con logout);
`API_KEY` resta disponibile per script e CI, ma è leggibile nel bundle del
frontend perché viene iniettata a build-time. Per un'esposizione
multiutente serve comunque un reverse proxy con autenticazione.
Vedi [Sicurezza](docs/it/README.md#sicurezza) /
[Security](docs/en/README.md#security).

## Struttura / Layout

```
backend/    FastAPI, modelli Pydantic, generazione dict OpenFOAM, test
worker/     task Celery, esecuzione OpenFOAM, validazione mesh, test
viz/        viewer trame/PyVista
frontend/   React + TypeScript, Vite, test Vitest
scripts/    setup.sh, backup.sh, cleanup.sh
docs/       documentazione it/ e en/
AUDIT.md    audit tecnico e stato delle correzioni
```

## Licenza / License

Apache License 2.0 — vedi [`LICENSE`](LICENSE). /
Licensed under the Apache License, Version 2.0 — see [`LICENSE`](LICENSE).
