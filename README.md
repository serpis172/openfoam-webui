# OpenFOAM Web UI

[![CI](https://github.com/serpis172/openfoam-webui/actions/workflows/ci.yml/badge.svg)](https://github.com/serpis172/openfoam-webui/actions/workflows/ci.yml)

Interfaccia web per creare, mescare ed eseguire casi
[OpenFOAM](https://www.openfoam.com/) dal browser, senza terminale.
A web interface to create, mesh and run OpenFOAM cases from the browser.

**Documentazione completa / Full documentation:**
[🇮🇹 Italiano](docs/it/README.md) · [🇬🇧 English](docs/en/README.md)

| Documento / Document | IT | EN |
|---|---|---|
| Guida utente e operativa / User and operator guide | [README](docs/it/README.md) | [README](docs/en/README.md) |
| Architettura / Architecture | [ARCHITECTURE](docs/it/ARCHITECTURE.md) | [ARCHITECTURE](docs/en/ARCHITECTURE.md) |
| Meshing (blockMesh, snappyHexMesh, cfMesh, dominio esterno) | [MESHING](docs/it/MESHING.md) | [MESHING](docs/en/MESHING.md) |
| Risultati e viewer (patch, volume, export) | [RESULTS](docs/it/RESULTS.md) | [RESULTS](docs/en/RESULTS.md) |
| API HTTP e WebSocket | [API](docs/it/API.md) | [API](docs/en/API.md) |

**Audit e stato del progetto / Audit and project status:**
[`AUDIT.md`](AUDIT.md)

## Cosa fa / What it does

- Casi di simulazione con metadati, storico run, clone e cancellazione.
- Upload geometria (STL/OBJ/VTK), preview 3D, controllo di
  watertightness e **analisi geometrica sul server**: volume, area,
  area frontale, lunghezza caratteristica (applicabile in Fisica con un
  click) e chiusura della superficie. La riparazione salda vertici,
  scarta duplicati/degeneri e riorienta le normali in un nuovo file,
  lasciando intatto l'originale.
- Wizard di fisica e boundary condition con validazione lato server
  (nomi patch, tipi, campo di turbolenza, dominio).
- Dominio calcolato dal bounding box dell'STL (1 lunghezza a monte, 3 a
  valle) con rapporto di blocco, e dominio cfMesh **esterno** costruito dal
  backend (box del tunnel + oggetto in cavità) per l'aerodinamica attorno
  a un corpo.
- Meshing `blockMesh` / `snappyHexMesh` / `cfMesh` con raffinamento per
  distanza e per regione (`localRefinement` per cfMesh, `minCellSize`
  configurabile), validazione della qualità e preview WebGL della mesh.
- Solver incomprimibili, comprimibili e con scambio termico
  (`simpleFoam`, `pimpleFoam`, `rhoSimpleFoam`, `rhoPimpleFoam`,
  `buoyantSimpleFoam`, `buoyantPimpleFoam`, …), seriali o MPI.
- Turbolenza k-ω SST, k-ε, Spalart-Allmaras (campi `nut` inclusi).
- Log e residui in tempo reale via WebSocket (con fallback al polling),
  annullamento dei job, report di mesh e di simulazione.
- Viewer 3D dei risultati, tutto in three.js: **superfici** `.vtp`
  (campi colorati, piano di taglio, screenshot PNG, animazione sui tempi) e
  **volumi** `.vtu` (sezione X/Y/Z, iso-superficie, linee di flusso), con
  range colori completo o percentili 2–98%; Trame resta disponibile.
- Esportazioni: ZIP del caso, CSV di forze/momenti e residui; storico run
  con rimozione delle singole voci; **anteprima PNG** della run nella
  dashboard, resa dal worker a fine simulazione.
- Log live con un tab per passo (`blockMesh`, solver, `checkMesh`…),
  evidenziazione degli errori e pannello inferiore nel workspace;
  dashboard con ricerca e filtro per solver.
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

Stato attuale delle verifiche: backend **176 passed, 28 skipped**
(integrazione OpenFOAM), worker **51 passed**, frontend **30 test Vitest**,
`tsc --noEmit` pulito, ESLint 0 errori, `npm run build` ok.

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
