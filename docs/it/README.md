# OpenFOAM Web UI — guida utente e operativa

[![CI](https://github.com/serpis172/openfoam-webui/actions/workflows/ci.yml/badge.svg)](https://github.com/serpis172/openfoam-webui/actions/workflows/ci.yml)

*[🇬🇧 Read in English](../en/README.md)*

Interfaccia web per eseguire simulazioni CFD con
[OpenFOAM](https://www.openfoam.com/) senza toccare un terminale: crei il
caso, carichi la geometria, configuri fisica e condizioni al contorno,
generi la mesh, lanci la simulazione e guardi i risultati nel browser,
comprese sezioni, iso-superfici e linee di flusso calcolate lato client.

Il progetto è pensato per un deployment **locale o self-hosted, a utente
singolo**. Modello di sicurezza e limiti sono nella sezione
[Sicurezza](#sicurezza).

## Indice

1. [Funzionalità](#funzionalità)
2. [Architettura in breve](#architettura-in-breve)
3. [Requisiti](#requisiti)
4. [Installazione](#installazione)
5. [Configurazione](#configurazione)
6. [Flusso di lavoro](#flusso-di-lavoro)
7. [Risultati e visualizzazione](#risultati-e-visualizzazione)
8. [Esportazioni](#esportazioni)
9. [Test](#test)
10. [Sicurezza](#sicurezza)
11. [Risoluzione problemi](#risoluzione-problemi)
12. [Struttura del progetto](#struttura-del-progetto)
13. [Documentazione](#documentazione)
14. [Limiti noti](#limiti-noti)

## Funzionalità

- **Casi** — creazione, clonazione, cancellazione; metadati, storico
  delle run (con rimozione per singola voce), ricerca e paginazione.
- **Geometria** — upload STL/OBJ/VTK/VTP, anteprima 3D, controllo di
  tenuta e bounding box. Il nome del file STL determina il nome della
  patch creata da `snappyHexMesh`. L'analisi sul server
  (`GET /cases/{id}/geometry`) calcola volume, area della superficie,
  **area frontale** (sagoma proiettata sul piano y-z), lunghezza
  caratteristica e chiusura (spigoli aperti, non-manifold, normali
  invertite, triangoli duplicati); da lì la lunghezza L si applica al
  pannello Fisica con un click e la riparazione scrive
  `<nome>_repaired.stl` senza toccare l'originale.
- **Dominio** — *Dominio → Calcola dal modello* ricava il box di calcolo
  dal bounding box dell'STL con i rapporti classici dell'aerodinamica
  esterna (1 lunghezza a monte, 3 a valle, 1 lateralmente) e mostra il
  **rapporto di blocco**, così un tunnel troppo stretto si vede prima
  della run. La proposta resta modificabile.
- **Fisica** — stazionario/transitorio, incomprimibile/comprimibile,
  isotermo o scambio termico. Il solver deriva da queste scelte ed è
  mostrato nel pannello: pannello e configurazione salvata non possono
  divergere. I solver comprimibili e termici usano aria con gas perfetto
  (gli altri fluidi sono rifiutati esplicitamente invece di generare una
  termodinamica sbagliata).
- **Condizioni al contorno** — U, p, T, k/omega/epsilon/nuTilda per
  patch, con preset. Validazione nel browser e, in modo autorevole, sul
  server: ogni boundary deve riferirsi a una patch esistente **e** ogni
  patch della mesh deve avere una boundary condition.
- **Pressione** — nei casi incomprimibili `p` è la pressione cinematica
  (p/ρ, m²/s²); in quelli comprimibili (`rho*`, `buoyant*`) la UI chiede
  una sovrapressione in pascal e il generatore scrive la pressione
  assoluta (`valore + 101325`, quindi 0 = 1 atm) in `0/p` e `0/p_rgh`.
- **Stime aerodinamiche** — numero di Reynolds, regime e altezza della
  prima cella per y+ = 1/30 (correlazione di piastra piana), con
  velocità, lunghezza di riferimento e viscosità **modificabili** e le
  ipotesi dichiarate. Solo informative: non toccano la configurazione.
- **Meshing** — `blockMesh`, `snappyHexMesh` e `cfMesh`
  (`cartesianMesh`), raffinamento per distanza e per regioni, strati
  limite, `locationInMesh` modificabile, quality gate su `checkMesh`
  (zero celle, celle invertite, skewness/non-ortogonalità eccessive
  fermano la run spiegando il motivo). Dettagli in [MESHING.md](MESHING.md).
- **Aerodinamica esterna con cfMesh** — `cfmesh_domain = external`
  costruisce un unico STL in cui il box del dominio è diviso in `inlet`
  (faccia x-min) e `outlet` (le altre cinque) e l'oggetto diventa
  `walls`, perché `cartesianMesh` mescola il volume *delimitato* dalla
  superficie. `changeDictionary` corregge poi i tipi di patch. Verificato
  su un cubo da 1 m: 3348 celle di fluido (3456 sarebbe il solido),
  `checkMesh` OK, patch `inlet`/`outlet` di tipo `patch`, `walls` di
  tipo `wall`.
- **Solver** — `simpleFoam`, `pimpleFoam`, `pisoFoam`, `icoFoam`,
  `rhoSimpleFoam`, `rhoPimpleFoam`, `buoyantSimpleFoam`,
  `buoyantPimpleFoam`; seriale o `mpirun`. I solver multifase non sono
  supportati.
- **Turbolenza** — k-ω SST, k-ε (e varianti), Spalart-Allmaras. Il
  generatore scrive i campi che ogni modello usa davvero
  (`k`/`omega`, `k`/`epsilon`, `nuTilda`) più `nut`.
- **Monitoraggio** — log live via WebSocket (con fallback HTTP), un tab
  per `log.<step>`, evidenziazione degli errori, grafico dei residui,
  step corrente, durata, annullamento che termina l'intero process group.
- **Risultati** — due viewer nativi nel browser più quello Trame:
  - *Superfici*: file `.vtp` di bordo, campi colorati, piano di taglio,
    screenshot PNG, animazione sui tempi salvati;
  - *Volume*: file `.vtu` interno, sezione, iso-superficie, linee di
    flusso, con la stessa scala colori.
  Vedi [RESULTS.md](RESULTS.md).
- **Esportazioni** — ZIP del caso, CSV di forze/momenti, CSV dei residui.

## Architettura in breve

Quattro servizi Docker e un volume dati condiviso, senza reverse proxy:

| Servizio | Ruolo | Porta |
|---|---|---|
| `api` | FastAPI; serve anche il frontend React compilato | 8000 |
| `worker` | Celery (`--pool=solo`); esegue `blockMesh`, `snappyHexMesh`, `cartesianMesh`, i solver e `foamToVTK` nell'immagine OpenFOAM | – |
| `viz` | viewer trame + PyVista, mount in sola lettura | `VIZ_PORT` (8081) |
| `redis` | broker/backend Celery, flag di annullamento, sessioni | – |

L'API scrive i dizionari OpenFOAM, il worker li esegue. Ciclo di vita del
caso, layout su disco e motivazioni di progetto sono in
[ARCHITECTURE.md](ARCHITECTURE.md).

## Requisiti

| Componente | Note |
|---|---|
| Docker + plugin Compose | `docker compose version` |
| Node.js 20 LTS + npm | serve sull'host per compilare il frontend |
| RAM / CPU | il worker è limitato a 16 GB / 8 CPU in `docker-compose.yml`; adatta alla macchina |
| Disco | l'immagine worker contiene OpenFOAM (diversi GB) più i casi |
| Rete | la prima build del worker scarica OpenFOAM da `dl.openfoam.com` |

Python e OpenFOAM **non** vanno installati sull'host.

Su Windows usare WSL2 con Docker Desktop e tenere il repository nel
filesystem Linux (non in `/mnt/c`).

## Installazione

```bash
git clone https://github.com/serpis172/openfoam-webui.git
cd openfoam-webui

cp .env.example .env
# setup.sh genera REDIS_PASSWORD se è ancora il valore di esempio.
# Imposta API_KEY solo se vuoi il lucchetto API (vedi Sicurezza).

bash scripts/setup.sh
```

`setup.sh` installa le dipendenze del frontend, compila il bundle con i
valori letti dal `.env` (`API_KEY` → `VITE_API_KEY`, `VITE_VIZ_URL`),
prepara le cartelle dati e avvia lo stack. Gli stessi passi sono
disponibili come `make frontend`, `make up`, `make down`.

Sviluppo senza Docker (API + Vite + Celery sull'host) richiede OpenFOAM e
Redis locali; punta `DATA_ROOT`, `OPENFOAM_BASHRC` e `REDIS_URL` su di
essi, poi:

```bash
# API
cd backend && uvicorn app.main:app --reload --port 8000
# worker
cd worker && celery -A tasks worker --loglevel=info --pool=solo
# frontend (proxy /api verso localhost:8000)
cd frontend && npm run dev
```

## Configurazione

Tutte le impostazioni sono lette dal `.env` da `backend/app/config.py`
(`pydantic-settings`); le variabili sconosciute sono ignorate. Quelle
segnate *build-time* finiscono nel bundle del frontend e richiedono una
ricompilazione.

| Variabile | Default | Significato |
|---|---|---|
| `DATA_ROOT` | `/data` | i casi stanno in `$DATA_ROOT/cases`; API, worker e viz leggono lo stesso valore |
| `REDIS_PASSWORD` | – | in Docker la `REDIS_URL` è costruita da questa password; solo alfanumerici |
| `REDIS_URL` | `redis://redis:6379/0` | override diretto (sviluppo sull'host) |
| `OPENFOAM_BASHRC` | `/opt/openfoam2406/etc/bashrc` | script d'ambiente caricato a ogni passo; se manca, il worker cerca anche in `/usr/lib/openfoam/openfoam*/etc/bashrc` e `/opt/openfoam*/etc/bashrc` |
| `DEFAULT_PROCESSORS` | `4` | processori di un caso nuovo |
| `MAX_UPLOAD_MB` | `2048` | limite di upload, applicato durante lo streaming |
| `MAX_CASES` | `100` | numero massimo di casi |
| `JOB_TIMEOUT_SECONDS` | `86400` | timeout di un singolo passo OpenFOAM |
| `ENABLE_TERMINAL` | `false` | abilita l'endpoint terminale con comandi in allow-list |
| `CORS_ORIGINS` | `*` | origini separate da virgola; le credenziali sono ammesse solo con origini esplicite |
| `ALLOWED_GEOMETRY_EXTENSIONS` | `.stl,.obj,.vtk,.vtp` | estensioni accettate in `constant/triSurface` |
| `API_KEY` | vuota | se impostata, ogni chiamata `/api` richiede `X-API-Key` (o una sessione) |
| `AUTH_MODE` | `auto` | `auto` attiva il login appena esiste una password; `off` lo disattiva; `password` lo forza |
| `AUTH_USERNAME` | `admin` | l'unico utente configurato |
| `AUTH_PASSWORD` | vuota | password in chiaro (hashatta in memoria all'avvio) |
| `AUTH_PASSWORD_HASH` | vuota | `scrypt$n$r$p$salt$hash`, alternativa al valore in chiaro |
| `SESSION_TTL_HOURS` | `12` | durata della sessione in Redis |
| `SESSION_COOKIE_SECURE` | `false` | true solo dietro HTTPS, altrimenti il browser non invia il cookie |
| `VIZ_PORT` | `8081` | porta pubblicata del viewer Trame |
| `VITE_VIZ_URL` | vuota | *build-time*: URL assoluto del viewer Trame quando non è `<host pagina>:8081` |
| `VITE_API_KEY` | da `API_KEY` | *build-time*: permette al bundle statico di inviare `X-API-Key` |

## Flusso di lavoro

Il workspace è una sequenza di pagine; ognuna salva lo stesso
`config.json` e il server è la fonte di verità (aprendo un progetto il
wizard viene idratato da lì).

1. **Geometria** — carica l'STL, controlla anteprima, tenuta e bounding
   box, poi premi **Usa** perché il file diventi `mesh.stl_file`. Senza
   questa selezione `snappyHexMesh`/`cfMesh` non partono (e la UI lo dice
   prima di accodare un job).
2. **Mesh** — scegli il mesher, poi:
   - *Dominio* — scrivi Min/Max, oppure premi **Calcola** e regola i
     rapporti a monte/valle/laterale/verticale (in lunghezze di
     riferimento) prima di applicare la proposta;
   - *Dimensione cella base* — lo slider guida i conteggi di celle del
     dominio;
   - *Raffinamento superficiale* e *fasce per distanza*/*regioni* —
     raffinamento a parete e box nella scia;
   - *Boundary layers*, spessore primo layer, growth ratio;
   - *solo cfMesh*: dominio interno/esterno e `minCellSize` opzionale.
   Premi **Genera Mesh** per eseguire solo meshing + `checkMesh` +
   anteprima. Il quality gate blocca la run su mesh a 0 celle o invertita
   e scrive il motivo in `mesh_report.json`.
3. **Fisica** — tipo di analisi, comprimibilità, modello termico; il
   solver segue la combinazione. I valori di riferimento alimentano le
   stime e la velocità di ingresso.
4. **Condizioni al contorno** — una voce per patch; l'elenco segue il
   mesher (cfMesh esterno ha esattamente `inlet`, `outlet`, `walls`).
5. **Run** — **Avvia Simulazione** salva la configurazione corrente,
   accoda il job e mostra log/residui live. Le run si annullano (process
   group terminato) e si rimuovono dallo storico (i file restano).
6. **Risultati** — vedi sotto.

## Risultati e visualizzazione

`foamToVTK -ascii` scrive, per ogni tempo salvato:

```
VTK/<caso>_<tempo>/internal.vtu          campo interno (volumi)
VTK/<caso>_<tempo>/boundary/<patch>.vtp  patch di bordo
```

La pagina **Risultati** offre tre viste:

| Vista | Legge | Cosa permette |
|---|---|---|
| Superfici (patch) | `.vtp` | scelta patch e campo, piano di taglio X, range colori, screenshot PNG, animazione sui tempi |
| Volume | `.vtu` | sezione su X/Y/Z, iso-superficie a un valore, linee di flusso seminate sulla faccia di ingresso |
| Trame | entrambi (PyVista) | interazione tipo ParaView in un servizio separato |

I due viewer nativi condividono palette (menta → neutro → salmone) e
controllo del range colori: **min/max completo** oppure **percentili
2–98%**, che impedisce a una singola cella fuori scala di appiattire
tutta la mappa.

Algoritmi e limiti sono descritti in [RESULTS.md](RESULTS.md).

## Esportazioni

| Esportazione | Endpoint | Contenuto |
|---|---|---|
| ZIP del caso | `GET /api/files/{id}/download-all` | tutti i file del caso |
| CSV forze | `GET /api/jobs/case/{id}/export/forces.csv` | `time, fx..fz, mx..mz` da `postProcessing/forces/*/forces.dat` (pressione + viscoso + poroso sommati) |
| CSV residui | `GET /api/jobs/case/{id}/export/residuals.csv` | un campione per riga, un campo per colonna; le serie più corte lasciano celle vuote invece di ripetere un valore |
| Anteprima dashboard | `GET /api/jobs/case/{id}/thumbnail` | PNG della sezione a metà dominio reso dal worker a fine run (pyvista); `404` se la run non l'ha prodotta |

Il CSV è generato sul server perché i sorgenti sono file che il browser
non ha; il download passa da `axios` così l'header della chiave API viaggia
con la richiesta.

## Test

```bash
cd backend  && python -m pytest tests -q     # 176 passed, 28 skipped
cd worker   && python -m pytest tests -q     # 51 passed
cd frontend && npx tsc --noEmit              # pulito
cd frontend && npm run lint                  # 0 errori, 0 warning
cd frontend && npm test                      # 30 passed (Vitest)
cd frontend && npm run build                 # bundle di produzione
```

I 28 test backend saltati sono la suite di integrazione con OpenFOAM
reale (`backend/tests/integration/`), che richiede `OPENFOAM_BASHRC`; la
CI li esegue nel job `openfoam-integration` con OpenFOAM v2406.

## Sicurezza

- **Utente singolo.** Le sessioni autenticano l'unico utente configurato
  con `AUTH_USERNAME`/`AUTH_PASSWORD(_HASH)`; non esiste un database
  utenti né ruoli. `API_KEY` resta valida per script e CI anche con il
  login attivo.
- **Sessioni.** Il login crea un token casuale in Redis con TTL,
  restituito come cookie `HttpOnly` + `SameSite=Lax`. Il logout cancella
  la chiave: la sessione è revocata lato server, non solo dimenticata dal
  browser. I tentativi falliti sono limitati per IP. Se Redis non è
  raggiungibile lo store cade in memoria (solo deployment a processo
  singolo).
- **Dizionari generati.** Nomi di solver, modelli di turbolenza, tipi e
  nomi di patch sono validati con allow-list prima di diventare sintassi
  OpenFOAM o `argv[0]`. Il worker ripete l'allow-list dei solver perché
  `config.json` è modificabile a mano.
- **File.** Ogni percorso passa da `safe_join`; la radice del caso non è
  cancellabile dall'API file; gli upload sono limitati durante lo
  streaming.
- **Terminale** disabilitato per default; quando abilitato esegue solo
  cinque comandi in allow-list con argomenti fissi, come job Celery.
- **Deployment.** Mettere l'app dietro un reverse proxy TLS prima di
  esporla in rete: l'app parla HTTP in chiaro.

## Risoluzione problemi

| Sintomo | Causa e rimedio |
|---|---|
| Ogni chiamata API risponde 401 | `API_KEY` impostata ma bundle compilato senza: ricompila con `make frontend` |
| Il login sembra non fare nulla | `SESSION_COOKIE_SECURE=true` su HTTP: il browser scarta il cookie |
| `Job failed: Ambiente OpenFOAM non trovato` | `OPENFOAM_BASHRC` punta a un file inesistente e non c'è un'installazione standard; correggi il percorso o ricostruisci il worker |
| Meshing fallisce con `command not found` (exit 127) | come sopra: lo script d'ambiente non è stato caricato |
| Mesh a 0 celle | `locationInMesh` dentro il solido o fuori dal dominio; con cfMesh esterno il dominio può non contenere l'oggetto |
| Il solver si ferma con `Cannot find patchField entry` | una patch della mesh non ha boundary condition; l'API ora lo rifiuta prima di accodare |
| `Simulazione già in corso su questo caso` | lock Redis tenuto da un altro job (o da un job morto entro il timeout); attendi la scadenza o annulla |
| Il viewer dice "Nessun risultato VTK" | `foamToVTK` non è ancora stato eseguito: lancia la simulazione o premi *Aggiorna* |
| La vista Volume è vuota | il caso è stato scritto con VTK binario; il worker usa sempre `-ascii`, rigenera i risultati |
| Pulsante Animazione disabilitato | è salvato un solo tempo: riduci `write_interval` o aumenta `end_time` |

## Struttura del progetto

```
backend/app/            app FastAPI: modelli, dizionari, router, sicurezza
backend/app/foam_templates/   scrittura campi OpenFOAM (foamlib)
backend/app/cfmesh_domain.py  dominio cfMesh esterno (box + cavità oggetto)
backend/app/domain_auto.py    dominio dal bounding box dell'STL
backend/app/case_series.py    parsing forze/residui ed export CSV
worker/                 task Celery, lock, anteprima mesh (PyVista)
viz/                    viewer trame (sola lettura)
frontend/src/lib/       mapping, parser VTK (vtp/vtu), algoritmi volume
frontend/src/components/viewport/  viewer three.js
docs/                   questa documentazione (it/en)
AUDIT.md                audit tecnico e registro delle modifiche
```

## Documentazione

| Documento | Contenuto |
|---|---|
| [ARCHITECTURE.md](ARCHITECTURE.md) | servizi, ciclo di vita del caso, dati su disco, livelli di validazione |
| [MESHING.md](MESHING.md) | i tre mesher, patch, dominio esterno, raffinamento, quality gate |
| [RESULTS.md](RESULTS.md) | file VTK, viewer, algoritmi del volume, range colori, esportazioni |
| [API.md](API.md) | riferimento degli endpoint, protocollo WebSocket, esempi |
| [../en/README.md](../en/README.md) | versione inglese di questa guida |
| [../../AUDIT.md](../../AUDIT.md) | risultati dell'audit, verifiche eseguite, limiti noti |

## Limiti noti

1. **Utente singolo, senza ruoli** — un account, nessuna proprietà per
   caso.
2. **Nessun database** — i metadati dei casi sono JSON su disco; modifiche
   concorrenti da più processi API non sono supportate.
3. **Un job alla volta** — concorrenza del worker a 1; CPU/RAM non
   partizionate per job.
4. **Post-processing del volume lato client** — sezione/iso/linee di
   flusso sono calcolate nel browser da file `.vtu` ASCII. Un caso da
   milioni di celle produce un file lento da scaricare e interpretare; per
   quelli si usa Trame (o un sottoinsieme di tempi).
5. **Approssimazioni nella vista Volume** — le linee di flusso usano
   un'interpolazione pesata sui vertici vicini invece che barycentrica per
   cella, e le celle sono tagliate assumendo convessità.
6. **Stato Trame condiviso** — un solo processo trame: tutte le tab
   vedono lo stesso caso e la stessa camera.
7. **Nessuna suite end-to-end** — il flusso UI è coperto da typecheck,
   build e test unitari, non da Playwright.
