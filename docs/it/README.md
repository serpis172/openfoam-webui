# OpenFOAM Web UI

[![CI](https://github.com/serpis172/openfoam-webui/actions/workflows/ci.yml/badge.svg)](https://github.com/serpis172/openfoam-webui/actions/workflows/ci.yml)

*[🇬🇧 Read in English](../en/README.md)*

Interfaccia web per eseguire simulazioni CFD con
[OpenFOAM](https://www.openfoam.com/) senza terminale: si crea un caso,
si carica la geometria, si configurano fisica e condizioni al contorno,
si genera la mesh, si lancia il solver e si guardano i risultati nel
browser.

Il progetto è pensato per un deploy **locale o self-hosted a singolo
utente**. Limiti e modello di sicurezza sono descritti in
[Sicurezza](#sicurezza).

## Indice

1. [Funzionalità](#funzionalità)
2. [Architettura in breve](#architettura-in-breve)
3. [Requisiti](#requisiti)
4. [Installazione](#installazione)
5. [Configurazione](#configurazione)
6. [Utilizzo](#utilizzo)
7. [Guida al meshing](#guida-al-meshing)
8. [Test](#test)
9. [Sicurezza](#sicurezza)
10. [Risoluzione dei problemi](#risoluzione-dei-problemi)
11. [Struttura del progetto](#struttura-del-progetto)
12. [Documentazione](#documentazione)

## Funzionalità

- **Casi**: creazione, clone, cancellazione, metadati, storico delle run,
  ricerca e paginazione.
- **Geometria**: upload STL/OBJ/VTK/VTP, preview 3D e analisi di
  watertightness nel browser. Il nome del file STL determina il nome del
  patch creato da `snappyHexMesh`.
- **Fisica**: steady/transient, incomprimibile/comprimibile, isotermo o
  scambio termico. Il solver è derivato da queste scelte ed è mostrato
  nel pannello fisica. I solver comprimibili e termici usano aria con un
  modello a gas perfetto (gli altri fluidi sono rifiutati esplicitamente).
- **Boundary condition**: U, p, T, k/omega/epsilon/nuTilda per patch,
  con preset. Validazione nel browser e, in modo autoritativo, sul
  server: ogni BC deve riferirsi a un patch esistente e ogni patch della
  mesh deve avere una BC.
- **Pressione**: nei casi incomprimibili `p` è la pressione cinematica
  (p/ρ, m²/s²); in quelli comprimibili (`rho*`, `buoyant*`) la UI chiede
  una sovrapressione in pascal e il generatore scrive la pressione
  assoluta (`valore + 101325`, quindi 0 = 1 atm) sia in `0/p` sia in
  `0/p_rgh`. I due punti in cui si inserisce un valore (Fisica →
  Pressione di riferimento, dialog delle boundary condition) mostrano la
  pressione assoluta che finirà nel dizionario.
- **Stime aerodinamiche**: numero di Reynolds, regime e prima altezza di
  cella per y+ = 1/30 (correlazione da lastra piana) nel passo Fisica,
  con velocità, lunghezza di riferimento e viscosità **modificabili** e
  le ipotesi dichiarate. In regime laminare la stima di y+ non viene
  mostrata: la correlazione turbolenta lì non vale. Sono solo
  informative: non modificano la configurazione.
- **Mesh**: `blockMesh`, `snappyHexMesh` e `cfMesh` (`cartesianMesh` da
  `system/meshDict`), raffinamento per distanza e per box, boundary
  layer, `locationInMesh` modificabile, controlli di qualità da
  `checkMesh` (0 celle, celle invertite, skewness e non-ortogonalità
  eccessive bloccano la simulazione con il motivo).
  Attenzione: `cartesianMesh` mescola il volume delimitato dalla superficie,
  quindi per aerodinamica esterna serve uno STL di dominio (contenitore con
  la cavità dell'oggetto), non il solo oggetto.
- **Solver**: `simpleFoam`, `pimpleFoam`, `pisoFoam`, `icoFoam`,
  `rhoSimpleFoam`, `rhoPimpleFoam`, `buoyantSimpleFoam`,
  `buoyantPimpleFoam`; seriale o `mpirun`. I solver multifase non sono
  supportati.
- **Turbolenza**: k-ω SST, k-ε (e varianti), Spalart-Allmaras. Il
  generatore scrive i campi che ogni modello usa davvero
  (`k`/`omega`, `k`/`epsilon`, `nuTilda`) più `nut`.
- **Monitoraggio**: log e residui in tempo reale via **WebSocket**
  (`/api/live/case/{id}`, con fallback automatico al polling), step
  corrente, annullamento che termina l'intero process group, report di
  mesh e di simulazione.
- **Risultati**: viewer 3D **VTK nativo nel browser** (vtk.js sulle patch
  `.vtp`, con scelta del campo e legenda), viewer Trame per i volumi,
  download ZIP del caso, editor dei file OpenFOAM.
- **Accesso**: autenticazione a **sessioni** (pagina di login, cookie
  HttpOnly, sessione in Redis revocabile con logout) oppure API key per
  script e CI.

## Architettura in breve

Quattro servizi Docker e un volume dati condiviso, senza reverse proxy:

| Servizio | Ruolo | Porta |
|---|---|---|
| `api` | FastAPI; serve anche il frontend React compilato | 8000 |
| `worker` | Celery; esegue `blockMesh`, `snappyHexMesh`, solver e `foamToVTK` nell'immagine OpenFOAM | – |
| `viz` | viewer 3D trame + PyVista, in sola lettura | `VIZ_PORT` (default 8081) |
| `redis` | broker/backend Celery e flag di cancellazione | – |

L'API scrive i dizionari OpenFOAM, il worker li esegue. Il flusso
completo e le scelte di design sono in
[ARCHITECTURE.md](ARCHITECTURE.md).

## Requisiti

| Componente | Note |
|---|---|
| Docker + plugin Compose | `docker compose version` |
| Node.js 20 LTS + npm | serve sull'host per compilare il frontend |
| RAM / CPU | il worker è limitato a 16 GB / 8 CPU in `docker-compose.yml`: adattali alla macchina |
| Disco | l'immagine worker include OpenFOAM (vari GB) più i casi |
| Rete | il primo build del worker scarica OpenFOAM da `dl.openfoam.com` |

Python e OpenFOAM **non** vanno installati sull'host.

Su Windows usare WSL2 con Docker Desktop e tenere il repository nel
filesystem Linux (non sotto `/mnt/c`).

## Installazione

```bash
git clone https://github.com/serpis172/openfoam-webui.git
cd openfoam-webui

cp .env.example .env
# setup.sh genera REDIS_PASSWORD se è ancora il valore di esempio.
# Imposta API_KEY solo se vuoi il lucchetto sull'API (vedi Sicurezza).

bash scripts/setup.sh
```

`setup.sh`:

1. verifica Docker, Compose e Node;
2. genera una `REDIS_PASSWORD` casuale se serve;
3. esegue `npm ci && npm run build` **iniettando `VITE_API_KEY` presa
   dal `.env`**;
4. costruisce le immagini e avvia i servizi;
5. attende `/api/health` (se `curl` è disponibile).

Verifica:

```bash
docker compose ps
curl http://localhost:8000/api/health
```

Apri <http://localhost:8000>; il viewer è integrato nella pagina
Risultati ed è raggiungibile anche su `VIZ_PORT`.

> Il frontend va compilato **prima** di avviare i container, come fa
> `setup.sh`. Se `frontend/dist` non esiste, Docker la crea come `root` e
> il successivo `npm run build` fallisce con `EACCES`.

## Configurazione

Tutte le variabili sono in `.env`. In Docker `REDIS_URL` è derivata da
`REDIS_PASSWORD` da `docker-compose.yml`: non duplicarla.

| Variabile | Descrizione | Default |
|---|---|---|
| **`REDIS_PASSWORD`** | Password Redis. Solo alfanumerica (finisce in un URL). Generata da `setup.sh` se lasciata al valore di esempio. | `cambia-questa-password` |
| `DATA_ROOT` | Volume dati nei container; i casi sono in `$DATA_ROOT/cases`. | `/data` |
| `OPENFOAM_BASHRC` | Script d'ambiente OpenFOAM nel worker; se manca, il worker cerca in `/usr/lib/openfoam` e `/opt`. | `/opt/openfoam2406/etc/bashrc` |
| `DEFAULT_PROCESSORS` | Processi MPI di default per i nuovi casi. | `4` |
| `MAX_UPLOAD_MB` | Dimensione massima di un upload. | `2048` |
| `MAX_CASES` | Numero massimo di casi conservati. | `100` |
| `JOB_TIMEOUT_SECONDS` | Timeout di un singolo passo mesh/solver. | `86400` (24 h) |
| `ENABLE_TERMINAL` | Abilita `/api/terminal/exec` con comandi in allowlist. | `false` |
| `CORS_ORIGINS` | Origini ammesse, separate da virgola; le credenziali sono attive solo senza `*`. | `*` |
| `ALLOWED_GEOMETRY_EXTENSIONS` | Estensioni accettate in `constant/triSurface`. `snappyHexMesh` usa solo STL. | `.stl,.obj,.vtk,.vtp` |
| **`API_KEY`** | Richiesta su tutti gli endpoint `/api` (header `X-API-Key`). Vuota = nessuna auth (sviluppo locale). | *(vuota)* |
| `VIZ_PORT` | Porta host pubblicata per il viewer 3D. | `8081` |
| `VITE_VIZ_URL` | Override a build-time dell'URL del viewer (protocollo/host/porta), es. dietro reverse proxy. | *(stesso host, porta 8081)* |

`VITE_API_KEY` non va scritta a mano: `setup.sh` e `make frontend`
leggono `API_KEY` dal `.env` e la passano a Vite a build-time. Dopo aver
cambiato `API_KEY`, ricompila il frontend (`make frontend`) e ricrea il
container API (`docker compose up -d`).

## Utilizzo

1. **Crea un caso** (nome, solver opzionale). Viene subito creata una
   configurazione valida di default con `inlet`/`outlet`/`walls`.
2. **Carica la geometria** e premi **Usa** accanto al file STL. Il patch
   per `snappyHexMesh` prende il nome del file senza estensione, e la
   sua BC di parete viene aggiunta automaticamente.
3. **Configura fisica e boundary condition.** Il salvataggio rigenera
   tutti i dizionari OpenFOAM. Il server rifiuta configurazioni con
   patch sconosciute o mancanti, dominio invertito, celle a zero o
   `locationInMesh` non valido.
4. **Genera la mesh.** `locationInMesh` parte da un angolo del dominio:
   spostalo se la geometria occupa quell'angolo, poi controlla il report
   di qualità.
5. **Avvia la simulazione** e segui log/residui; annulla se necessario.
6. **Guarda i risultati** nel viewer 3D e scarica lo ZIP del caso.

## Guida al meshing

Quasi tutti gli errori di meshing nascono dalla geometria di input, non
dal codice.

**Geometria (STL)**
- Deve essere chiusa e con normali coerenti verso l'esterno (usa il
  pannello di watertightness).
- Le unità sono **metri**. Un STL in millimetri viene letto 1000 volte
  più grande.
- Il nome del file senza estensione diventa il nome del patch
  `snappyHexMesh`: `auto.stl` → patch `auto`.

**Dominio (`blockMesh`)**
- `domain_min`/`domain_max` devono contenere la geometria con margine
  (diverse lunghezze caratteristiche a monte, di più a valle per flussi
  esterni).
- La dimensione cella è `(domain_max − domain_min) / cells`. Ogni
  livello di raffinamento dimezza la cella locale.

**`locationInMesh`**
- Deve essere un punto **nel fluido**: dentro il dominio, fuori dal
  solido, non su una faccia. Il default della UI è un angolo del dominio
  perché `(0,0,0)` cade quasi sempre dentro la geometria e produce una
  mesh a 0 celle.
- Il validatore rifiuta subito un punto fuori dal dominio; un punto
  dentro il solido viene rilevato dalla validazione della mesh dopo il
  meshing.

**Controlli di qualità dopo la mesh**

| Condizione | Esito |
|---|---|
| 0 celle o 0 punti | **non valida**: la simulazione non parte |
| celle invertite (volume negativo) | **non valida** |
| skewness > 0.85 | avviso |
| skewness > 0.95 | **non valida** |
| non-ortogonalità > 65° | avviso |
| non-ortogonalità > 85° | **non valida** |

I log sono nella cartella del caso (`log.blockMesh`,
`log.snappyHexMesh`, `log.checkMesh`, `log.<solver>`) e nella UI.

## Test

```bash
# Backend: nessun servizio esterno; i test OpenFOAM sono saltati
cd backend && pip install -r requirements-dev.txt && pytest tests -q

# Worker: funzioni pure/di controllo, senza OpenFOAM né Redis
cd worker && pip install -r requirements-dev.txt && pytest tests -q

# Frontend: mapping/idratazione config, poi lint e build di produzione
cd frontend && npm ci && npm test && npm run lint && npm run build

# Integrazione con OpenFOAM reale (locale, richiede OpenFOAM)
cd backend && OPENFOAM_BASHRC=/percorso/etc/bashrc pytest tests/integration -v
```

La CI (`.github/workflows/ci.yml`) esegue quattro job a ogni push e pull
request: test backend, test worker, lint + test + typecheck/build del
frontend e `openfoam-integration`. Quest'ultimo installa OpenFOAM v2406
con [`gerlero/setup-openfoam`](https://github.com/gerlero/setup-openfoam)
— la stessa release ESI dell'immagine worker — genera casi reali ed
esegue `blockMesh`, `snappyHexMesh` e `checkMesh`, più tutte le famiglie
di solver supportate (`simpleFoam` con tutti i modelli di turbolenza,
`pimpleFoam`, `pisoFoam`, `icoFoam`, `buoyantSimpleFoam`,
`rhoSimpleFoam`, `rhoPimpleFoam`). Gira anche ogni settimana su schedule
e su richiesta (`workflow_dispatch`), cosi' una regressione nei dizionari
non passa inosservata.

## Sicurezza

- **Sessioni** (consigliate): impostando `AUTH_PASSWORD` (o
  `AUTH_PASSWORD_HASH`) l'app mostra la pagina di login e ogni endpoint
  `/api` richiede una sessione. La password non è mai salvata in chiaro
  (scrypt), la sessione è un token casuale in Redis e il cookie è
  `HttpOnly` + `SameSite=Lax`: il logout la revoca davvero, non solo lato
  browser. Il login è rate-limited (10 tentativi / 5 minuti per IP).
- `API_KEY` resta valida come alternativa per script e CI, ma viene
  iniettata nel bundle del frontend a build-time: chiunque possa caricare
  la pagina può leggerla. Con le sessioni attive non serve più
  distribuirla al browser.
- `SESSION_COOKIE_SECURE=true` va attivato quando l'app è servita in
  HTTPS (con `true` su http il browser non invia il cookie).
- Upload: limite di dimensione, allowlist di estensioni per
  `constant/triSurface`, path traversal bloccato.
- Dizionari generati: solver, nomi patch, tipi di patch e tipi di
  boundary sono validati con allowlist prima di arrivare a OpenFOAM.
- L'endpoint terminale opzionale è disabilitato di default ed esegue solo
  argv fissi.
- I job hanno un timeout e vengono annullati terminando l'intero process
  group; l'annullamento non uccide il worker Celery.
- Gli errori API vengono loggati lato server; al client arrivano
  messaggi generici più i dettagli di validazione, mai path del
  filesystem.

Limite noto: un solo processo viewer trame è condiviso da tutte le tab
del browser (vedi [ARCHITECTURE.md](ARCHITECTURE.md)).

## Risoluzione dei problemi

Parti sempre dal log del passo fallito: `docker compose logs worker`,
oppure il file `log.*` nella cartella del caso.

### Installazione

| Sintomo | Causa | Soluzione |
|---|---|---|
| `EACCES: permission denied, mkdir '…/frontend/dist/assets'` | `frontend/dist` creata da `root` | `sudo rm -rf frontend/dist`, poi `bash scripts/setup.sh` |
| `foamlib requires a different Python` | Python < 3.12 nell'immagine backend | usa il `backend/Dockerfile` fornito (Python 3.12) |
| `OpenFOAM non utilizzabile via …` durante il build del worker | `OPENFOAM_BASHRC` errato o download fallito | controlla la rete; `docker compose build worker` |
| Ogni job fallisce con `Authentication required` | password Redis diversa tra i servizi | `docker compose down && docker compose up -d`; password alfanumerica |
| La UI riceve `401` dopo aver impostato `API_KEY` | frontend compilato senza la chiave | `make frontend && docker compose up -d` |
| Pagina bianca / 404 | frontend non compilato | `make frontend && docker compose up -d` |

### Meshing

| Messaggio | Causa | Soluzione |
|---|---|---|
| `Mesh has zero cells — the geometry does not intersect the domain` | `locationInMesh` dentro il solido, dominio troppo piccolo, unità STL sbagliate | sposta il punto nel fluido, allarga il dominio, controlla le unità |
| `Missing boundary conditions for mesh patches: …` | un patch della mesh non ha una BC | aggiungila (il patch dello STL viene aggiunto quando selezioni il file) |
| `Boundary condition '…' does not match any mesh patch` | refuso o nome patch obsoleto | usa esattamente i nomi elencati nell'errore |
| `Nessun file STL selezionato` / `File STL … non trovato` | geometria non caricata/selezionata | caricala e premi **Usa** |
| `location_in_mesh (…) e' fuori dal dominio` | punto fuori dal dominio | scegli un punto dentro il box e fuori dal solido |
| `system/blockMeshDict mancante` | configurazione mai salvata | salva di nuovo la configurazione |
| `Case … is locked by another process` | un altro job di mesh sullo stesso caso | attendi o annulla |
| `Extreme mesh skewness` / `Extreme mesh non-orthogonality` | geometria difettosa o raffinamento insufficiente | ripara l'STL o raffina localmente |

### Simulazione

| Messaggio | Causa | Soluzione |
|---|---|---|
| `Configurazione non valida: physics.solver: …` | `config.json` modificato a mano con solver non in allowlist | correggi o rigenera la configurazione |
| `Cannot find patchField entry for …` | le BC non coprono un patch della mesh | aggiungi la BC mancante |
| `cannot find file "0/U"` | campi iniziali mancanti (caso vecchio) | salva di nuovo la configurazione |
| Run bloccata dopo l'annullamento | il worker non raggiunge Redis | controlla `docker compose ps`; al controllo successivo termina il process group |
| Il viewer mostra un caso vecchio | stato del viewer condiviso | ricarica o `docker compose restart viz` |

## Struttura del progetto

```
backend/    app FastAPI, modelli Pydantic, generazione dizionari
            (templates_generator.py, foam_templates/), test
worker/     task Celery, esecuzione OpenFOAM, validazione/preview mesh
viz/        viewer trame/PyVista
frontend/   app React/TypeScript, test Vitest, configurazione ESLint
scripts/    setup.sh, backup.sh, cleanup.sh
docs/       documentazione (it/ ed en/)
AUDIT.md    audit tecnico e limiti residui
```

## Documentazione

- [ARCHITECTURE.md](ARCHITECTURE.md) — servizi, ciclo di vita di un caso,
  scelte di design.
- [`ROADMAP.md`](../../ROADMAP.md) — diario tecnico storico e lavoro
  pianificato (in italiano).
- [`MESHING_FIXES.md`](../../MESHING_FIXES.md) — analisi dei bug di
  meshing (in inglese).
- [`AUDIT.md`](../../AUDIT.md) — risultati dell'audit, correzioni e stato
  delle verifiche.
