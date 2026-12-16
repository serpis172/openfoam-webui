# OpenFOAM Web UI — Manuale utente

> 🇬🇧 [English version](../en/README.md) · [Tutorial](TUTORIAL.md) · [Architettura](ARCHITECTURE.md) · [API](API.md)

OpenFOAM Web UI è un'applicazione web self-hosted che permette di impostare, eseguire e
analizzare simulazioni [OpenFOAM](https://www.openfoam.com/) da browser. Si rivolge a casi di
aerodinamica esterna e scambio termico (stazionari e transitori, incomprimibili e
comprimibili, isotermi e con galleggiamento).

![Workspace](images/03-geometria-analisi.png)

## Indice

1. [Funzionalità](#funzionalità)
2. [Requisiti](#requisiti)
3. [Installazione](#installazione)
4. [Configurazione](#configurazione)
5. [Il workspace](#il-workspace)
6. [Riferimento passo per passo](#riferimento-passo-per-passo)
7. [Viewer dei risultati](#viewer-dei-risultati)
8. [Accelerazione GPU (sperimentale)](#accelerazione-gpu-sperimentale)
9. [Risoluzione dei problemi](#risoluzione-dei-problemi)
10. [Test](#test)
11. [Sicurezza](#sicurezza)
12. [Struttura del progetto](#struttura-del-progetto)
13. [Limiti noti](#limiti-noti)

## Funzionalità

| Area | Cosa offre |
|---|---|
| Workspace | Tre pannelli: albero dei passi con icone di stato, viewport 3D persistente, pannello proprietà ridimensionabile. Lo stato è salvato per progetto (`ui_state.json`) e ripristinato al reload. |
| Geometria | Upload STL, anteprima, statistiche, **analisi** (tenuta stagna, area frontale, controllo unità), **riparazione**, numero di Reynolds, modello di turbolenza suggerito, altezza della prima cella per y⁺ = 1 e 30, dominio/celle suggeriti e **`locationInMesh` sicuro**. |
| Mesh | `blockMesh`, `snappyHexMesh` (raffinamento di superficie/volume, per distanza, box di raffinamento, strati limite) e `cfMesh` (`cartesianMesh`, dominio interno o esterno, dimensione massima e minima di cella). Opzione **2D** con `blockMesh`: un solo strato di celle lungo z e patch `front`/`back` di tipo `empty`; `snappyHexMesh` e `cfMesh` non creano quei patch, quindi con loro il 2D viene rifiutato. Parsing di `checkMesh`; mesh degeneri segnalate come non valide. L'immagine del worker **non** compila ancora cfMesh, vedi [Limiti noti](#limiti-noti). |
| Fisica | Stazionario/transitorio, incomprimibile/comprimibile, isotermo/scambio termico, laminare / k-ω SST / k-ε / Spalart–Allmaras, libreria materiali, gravità. |
| Condizioni al contorno | Editor per patch, validato contro le patch realmente esistenti (HTTP 422 con elenco delle patch disponibili). |
| Solver | Solver in whitelist, seriale o MPI (`decomposePar`/`reconstructPar`), annullamento cooperativo, timeout, lock Redis per caso. |
| Monitoraggio | Log e grafico dei residui *iniziali* in tempo reale via WebSocket (fallback a polling). |
| Risultati | Piano di taglio, clip, linee di flusso, isosuperfici lato server, colormap, slider del tempo, screenshot, export CSV, miniature automatiche in dashboard. Pannello **forze** con Cd/Cl/Cm nel tempo, centro di pressione e bilanciamento. |
| File | Esplora file, editor di testo per qualunque dizionario, download ZIP del caso, export CSV di forze e residui. |
| Accesso | Account locali con ruoli `admin`/`user`, login con cookie HttpOnly, sessione in Redis (fallback in memoria), hash scrypt, limite di tentativi. Casi propri e condivisi. Per script e CI resta l'header `API_KEY` (non nel bundle JS). |

## Requisiti

| Voce | Versione |
|---|---|
| Docker + plugin Compose | 24+ / v2 |
| Node.js (solo per costruire il frontend) | 20 LTS |
| RAM | 8 GB minimo, 16 GB+ consigliati oltre ~5 M celle |
| Disco | 10 GB per le immagini + spazio per i casi |
| Browser | Chrome, Edge o Firefox recenti con WebGL 2 |

L'immagine del worker è basata su Ubuntu 22.04 con **OpenFOAM ESI v2406**
(`openfoam2406-default`). Le versioni OpenFOAM Foundation (es. 11) **non** sono
supportate: keyword dei dizionari e utility differiscono.

## Installazione

### Linux / macOS

```bash
git clone https://github.com/serpis172/openfoam-webui.git
cd openfoam-webui
cp .env.example .env
# modifica .env: REDIS_PASSWORD (solo alfanumerica, es. `openssl rand -hex 16`)
#                API_KEY        (es. `openssl rand -hex 32`)
#                AUTH_PASSWORD  (opzionale: attiva la pagina di login)
bash scripts/setup.sh
```

`scripts/setup.sh` verifica Docker/Compose, costruisce le immagini (il frontend viene
costruito **dentro** l'immagine dell'API, quindi Node non serve sul host) e avvia lo stack.
Apri <http://localhost:8000>.

### Windows (WSL2)

1. Installa **Docker Desktop** e attiva *Use the WSL 2 based engine* e l'integrazione con la tua distribuzione Ubuntu.
2. Clona il repository **dentro il filesystem Linux** (`~/openfoam-webui`), non in `/mnt/c`: i bind mount su `/mnt/c` sono lenti e rompono il file watching.
3. Esegui i comandi della sezione Linux.

### Aggiornamento

```bash
git pull
docker compose up -d --build   # ricostruisce l'API (frontend incluso) e il worker
```

I dati dei casi stanno nel volume Docker `cases` e non vengono toccati dalle ricostruzioni.
Quando una release **elimina** file (vedi il changelog), applicala come copia completa con
`rsync -a --delete` invece di copiare file singoli, altrimenti restano moduli obsoleti.

## Configurazione

Tutte le impostazioni sono variabili d'ambiente lette da `.env`.

| Variabile | Default | Significato |
|---|---|---|
| `REDIS_PASSWORD` | — (obbligatoria) | Password di Redis. Solo alfanumerica (finisce in un URL). |
| `API_KEY` | vuota | Per script e CI: se impostata, ogni chiamata `/api` richiede l'header `X-API-Key`; la WebSocket si autentica col primo messaggio. La UI usa il login con cookie; con `API_KEY` impostata serve un account. **Impostala prima di esporre il servizio.** |
| `AUTH_MODE` | `auto` | `auto` attiva il login appena c'è una password, `password` lo impone, `off` lo disattiva. |
| `AUTH_USERNAME` | `admin` | Nome utente del login. |
| `AUTH_PASSWORD` | vuota | Password del login. Se resta vuota non compare nessuna pagina di login. |
| `AUTH_PASSWORD_HASH` | vuota | Alternativa a `AUTH_PASSWORD`: hash scrypt creato con `python -c "from app.sessions import hash_password; print(hash_password('…'))"` dentro `backend/`. |
| `SESSION_TTL_HOURS` | `12` | Durata della sessione. |
| `SESSION_COOKIE_SECURE` | `false` | `true` solo con HTTPS, altrimenti il browser scarta il cookie. |
| `CORS_ORIGINS` | `http://localhost:8000,http://localhost:5173` | Origini ammesse dal browser, separate da virgola. `*` solo in sviluppo. |
| `ENABLE_TERMINAL` | `false` | Abilita la console di comandi in whitelist (`/api/terminal`). |
| `MAX_UPLOAD_MB` | `2048` | Limite di upload. |
| `MAX_CASES` | `100` | Numero massimo di casi. |
| `JOB_TIMEOUT_SECONDS` | `86400` | Budget totale di un job. Il solver puo' usarlo tutto; gli step brevi hanno un limite proprio piu' corto (`blockMesh` 15 min, `checkMesh` 10 min, `snappyHexMesh`/`reconstructPar`/`foamToVTK` 1 h). |
| `DEFAULT_PROCESSORS` | `4` | Rank MPI di default. |

`VITE_API_KEY` è stato rimosso: nessuna chiave API finisce più nel bundle JavaScript. Per il browser si usa il login con cookie di sessione (`AUTH_PASSWORD` come admin di bootstrap, poi altri account da Impostazioni → Utenti). Gli amministratori vedono tutti i casi e gestiscono utenti; gli utenti standard vedono i propri casi e quelli condivisi (pulsante Condividi nel progetto). Per uso esposto su Internet metti comunque davanti un reverse proxy con TLS.

## Il workspace

![Workspace](images/04-mesh.png)

* **Sinistra — albero dei passi.** *Geometria → Mesh → Fisica → Condizioni al contorno →
  Simulazione → Risultati → File*. Icone: ✔ completato, ⚠ richiede attenzione (es. mesh non
  valida, run fallita), spinner = job in corso, ○ da fare.
* **Centro — viewport.** Sempre visibile; il contenuto segue il passo: l'STL (con il
  wireframe del dominio e un **pallino verde in `locationInMesh`**), la mesh generata, oppure i
  risultati. Toolbar: wireframe, overlay dominio/seed, reset vista, screenshot PNG.
* **Destra — proprietà.** Il form del passo corrente. Trascina il separatore per ridimensionare.
* **In alto a destra nell'intestazione** compare *Salvato* / *Salvataggio…*: ogni modifica
  viene scritta sul server circa un secondo dopo che smetti di digitare.

## Riferimento passo per passo

### 1. Geometria

Carica un STL (drag & drop). Poi usa **Analisi e suggerimenti**:

1. Inserisci la velocità della corrente (il flusso va lungo **+X**).
2. **Analizza** → metriche, Reynolds, regime, modello suggerito, altezze della prima cella,
   bloccaggio e avvisi (superficie aperta, normali rivolte all'interno, geometria che sembra in millimetri).
3. **Ripara** chiude i buchi piccoli, riallinea le normali e rimuove le facce degeneri.
   L'originale resta in `constant/triSurface/.original/`.
4. **Applica suggerimenti** compila in un colpo solo dominio, numero di celle, raffinamento
   di superficie, spessore del primo strato, modello di turbolenza e punto di seed sicuro.

### 2. Mesh

* **blockMesh** — box strutturato uniforme; non serve STL.
* **snappyHexMesh** — castellated + snap (+ layers) attorno al tuo STL.
  Il **punto di seed (`locationInMesh`)** deve stare *nel fluido e fuori dal solido*. Il viewport lo
  mostra come pallino verde; il form diventa rosso se è fuori dal dominio.
* **cfMesh** — `cartesianMesh` dallo STL. Scegli *interno* per mescolare il volume dentro la superficie chiusa,
  *esterno* per mescolare il box attorno a essa (l'app costruisce la superficie di dominio con patch nominate).
  Imposta la dimensione massima e minima di cella. Il worker deve avere il binario `cartesianMesh` nell'immagine.
* **Genera mesh** esegue il job (`blockMesh` / `snappyHexMesh` / `cartesianMesh`, `checkMesh`, `foamToVTK`) e mostra il
  risultato. Se la mesh è vuota o ha celle invertite compare un riquadro rosso con il motivo, non un crash.

### 3. Fisica

Scegli tipo di analisi, comprimibilità, modello termico, modello di turbolenza e materiale. Il solver
deriva da queste scelte (`simpleFoam`, `pimpleFoam`, `rhoSimpleFoam`, `rhoPimpleFoam`,
`buoyantSimpleFoam`, `buoyantPimpleFoam`, …). `interFoam` è ora disponibile per flussi incomprimibili a superficie libera
(bifase): genera `alpha.water`, `transportProperties` bifase, `setFieldsDict`
e lancia `setFields` prima del solver. I solver multifase comprimibili non sono
supportati.

### 4. Condizioni al contorno

Una riga per patch della mesh. Scegli un tipo (ingresso di velocità, uscita di pressione, parete,
simmetria, …) e i parametri. I nomi sono validati contro le patch esistenti; in caso di errore viene
restituito l'elenco di quelle valide.

### 5. Simulazione

*Parametri di esecuzione*: velocità di ingresso, iterazioni (stazionario) o tempo finale (transitorio),
intervallo di scrittura, Δt, **riparti da zero** e **acceleratore dei solver lineari**. **Avvia** accoda il
job; la tabella mostra stato/step; grafico dei residui e log si aggiornano in tempo reale. **Annulla**
ferma pulitamente l'intero process group del solver.

### 6. Risultati

In cima alla pagina c'è **Forze e coefficienti**: Cd, Cl e Cm nel tempo, il **centro di pressione**
(`r = (F × M)/|F|²`) e il controllo di **bilanciamento**, cioè il momento residuo attorno a quel punto.
Velocità, area, densità e corda di riferimento si possono cambiare: un coefficiente vale solo rispetto a
un riferimento. Il resto della pagina è il viewer descritto nella sezione successiva.

### 7. File

Elenco di tutti i file del caso e editor di testo per i dizionari. Attenzione: salvare di nuovo la
configurazione da Mesh/Fisica rigenera i dizionari e sovrascrive le modifiche manuali.

## Viewer dei risultati

![Risultati](images/10-risultati-clip.png)

Scegli il **campo** (scalari; i vettori sono mostrati come modulo), la **colormap**, il **range**
automatico o manuale e il **tempo** (slider se ci sono più tempi). Livelli:

| Livello | Significato |
|---|---|
| Superficie del dominio | Bordo dell'intero dominio, opacità regolabile. |
| Piano di taglio | Sezione con un piano normale a X/Y/Z a posizione relativa. |
| Clip | Rimuove metà volume e mostra il taglio. |
| Linee di flusso | Integrate da una griglia N×N di semi vicino all'ingresso, colorate per velocità. |
| Isosuperficie | Superficie dove il campo vale un valore scelto. |

*Perché lato server?* Il solver scrive `internal.vtu`, una **griglia non strutturata** VTK. vtk.js (verificato
sull'elenco dei reader XML) offre reader solo per PolyData e ImageData: un `.vtu` non si può aprire direttamente
nel browser. PyVista legge il volume una volta (con cache), calcola la geometria e invia solo il risultato in un
formato binario compatto (`OFB1`, vedi [API](API.md#formato-binario-ofb1)).

## Accelerazione GPU (sperimentale)

OGL ([OpenFOAM Ginkgo Layer](https://github.com/hpsim/OGL)) sposta i solver lineari su OpenMP/CUDA/HIP.
Stato: **implementata ma non verificata su hardware in questo repository.**

1. Host con GPU NVIDIA, driver e `nvidia-container-toolkit`.
2. `docker compose -f docker-compose.yml -f docker-compose.gpu.yml up -d --build`
3. In *Simulazione → Parametri di esecuzione* scegli *CUDA*.

Il generatore scrive `libs ("libOGL.so");` in `controlDict` e `solver GKOCG; executor cuda;` per
l'equazione di pressione in `fvSolution`. Gli speed-up dipendono da caso e hardware: misurali prima di
fidarti di un numero. Se manca `libOGL.so` il solver si ferma con un errore OpenFOAM chiaro.

## Risoluzione dei problemi

### Setup e avvio

| Sintomo | Causa / soluzione |
|---|---|
| `Authentication required` nei job | `REDIS_PASSWORD` contiene caratteri da codificare in URL. Usa solo alfanumerici. |
| I job non partono | `docker compose ps`; controlla i log di `redis` e `worker`. `GET /api/health` riporta `"redis": false` se Redis non è raggiungibile. |
| 401 su ogni richiesta | Sessione scaduta: rifai login. Se usi `API_KEY` da script, controlla l'header `X-API-Key`; il browser usa il cookie di sessione, non la chiave API. |
| Pagina bianca dopo l'aggiornamento | Immagine vecchia ancora in esecuzione o cache del browser: `docker compose up -d --build`, poi hard refresh. |

### Meshing

| Sintomo | Causa / soluzione |
|---|---|
| "Mesh con 0 celle" | `locationInMesh` dentro il solido o fuori dal dominio. Usa **Analisi → Applica suggerimenti** o porta il pallino verde nel fluido libero. |
| La geometria sparisce dopo lo snap | Superficie aperta. Esegui **Ripara**; controlla le unità (mm vs m). |
| Molte celle invertite | Normali rivolte all'interno o auto-intersezioni. Ripara, poi ispeziona l'STL in un CAD. |
| Gli strati collassano | Spessore del primo strato troppo grande per la cella locale: riducilo o aumenta il raffinamento di superficie. |
| `Patch not found` (422) | Una condizione al contorno nomina una patch che la mesh non ha. |

### Simulazione

| Sintomo | Causa / soluzione |
|---|---|
| «Simulazione già in corso» (409) | Un altro job tiene il caso. Attendi o annullalo. Il lock scade da solo ~2 minuti dopo la morte di un worker. Mentre il caso è occupato rispondono 409 anche il salvataggio dei dizionari nella pagina File, l'upload, la cancellazione file e la riparazione STL (resta scrivibile solo `ui_state.json`). |
| Residui piatti/assenti | I grafici mostrano i residui **iniziali** dal log del solver; controlla il log. |
| Floating point exception all'avvio | Valori di velocità/turbolenza in ingresso o qualità della mesh; vedi `checkMesh` nel report mesh. |

### Sviluppo

`make test` esegue tutto. Dev server frontend: `cd frontend && npm run dev` (proxy di `/api`, WebSocket inclusa, verso `localhost:8000`).

## Test

```bash
cd backend && pip install -r requirements-dev.txt && pytest tests -q
cd worker  && pip install -r requirements-dev.txt && xvfb-run -a pytest tests -q
cd frontend && npm ci && npm run typecheck && npm test
```

I test che richiedono OpenFOAM reale sono in `backend/tests/integration` e vengono saltati se
`blockMesh` non è nel `PATH`. La CI (`.github/workflows/ci.yml`) esegue le tre suite e costruisce le immagini Docker.

**Nota onesta sul perimetro:** i dizionari OpenFOAM generati sono validati sintatticamente (riletti con
foamlib), con test unitari e con test di integrazione che eseguono `blockMesh`, `snappyHexMesh`, il solver e
`foamToVTK` su una vera installazione OpenFOAM 2412 (vedi `backend/tests/integration/`). Le nuove combinazioni
solver/mesher vanno comunque verificate su una macchina con OpenFOAM prima di fidarsene.

## Sicurezza

* Login con password opzionale: hash scrypt, sessione in Redis (o in memoria senza Redis), cookie HttpOnly, limite di tentativi. La pagina di login sostituisce l'intera app finché la sessione non esiste.
* API key opzionale (`X-API-Key`), confronto a tempo costante; la WebSocket si autentica con un primo messaggio, mai nell'URL.
* Tutti i percorsi passano da `safe_join` (niente traversal); gli id dei casi sono validati.
* Solver e comandi del terminale sono in whitelist; nessuna shell.
* I valori scritti nei dizionari OpenFOAM sono tipizzati/in whitelist (compresi nome, patch e campi di `FunctionObject`): nessun testo libero arriva a `controlDict`.
* Limiti di estensione/dimensione sugli upload; origini CORS configurabili.
* Il terminale è **disattivato di default**.

## Struttura del progetto

```
backend/   app FastAPI (routers, models, foam_templates/, geometry_analysis.py, results_service.py)
worker/    task Celery (tasks.py, case_lock.py, mesh_export.py, thumbnails.py)
frontend/  workspace React + Vite + three.js
scripts/   setup.sh, backup.sh, cleanup.sh, demo_data.py
docs/      en/ it/ images/
```

## Limiti noti

* cfMesh è supportato end-to-end: `worker/Dockerfile` lo compila da sorgente
  (fork portato a OpenFOAM v2406) e installa `cartesianMesh` nell'immagine.
* Niente selezioni con nome / raffinamento per regione dalla vista 3D.
  Vedi [`ROADMAP.md`](../../ROADMAP.md) per stato e motivazioni.
* Gli account locali sono editabili da Impostazioni → Utenti (solo admin); per SSO/LDAP o permessi granulari per file serve un reverse proxy con autenticazione esterna.
* Un worker esegue fino a due job insieme (`--concurrency=2`, `--prefetch-multiplier=1`): due casi
  diversi procedono in parallelo, mentre due job sullo stesso caso restano esclusi dal lock Redis
  per caso. I job MPI si dividono le 8 CPU del container: valori alti di `processors` in due job
  contemporanei possono sovraccaricare la macchina.
* L'elaborazione dei risultati tiene in memoria un solo volume alla volta, senza
  gli array di cella dopo la conversione a punti. Un volume grande occupa centinaia
  di MB: più voci in cache possono esaurire la memoria dell'API.
* La UI è in italiano; la documentazione è bilingue.
* I template di progetto (Flusso Interno, Aerodinamica Esterna, …) cambiano solo
  il solver e la fisica iniziale: condizioni al contorno e mesh non sono
  precompilate, quindi vanno riviste prima di generare.
