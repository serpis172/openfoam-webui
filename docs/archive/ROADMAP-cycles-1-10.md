# ROADMAP — archivio dei cicli 1–10

> Estratto storico di `ROADMAP.md` (design iniziale, fasi 1–7, stato release 5.1.0, audit 2026-12-11, port, cicli 2°–10°).
> I percorsi citati sono relativi alla radice del repository. Il documento corrente e' [`ROADMAP.md`](../../ROADMAP.md).

---

# Roadmap — OpenFOAM Web UI (SimFlow Parity)

> 🇮🇹 Diario tecnico interno e piano di implementazione graduale.
> Questo documento sostituisce le precedenti iterazioni della roadmap e definisce il percorso ingegneristico esatto per portare la piattaforma da un wrapper OpenFOAM a una piattaforma CFD web nativa, in grado di competere con software commerciali come SimFlow.

**Obiettivo Finale:** Creare un'interfaccia web CFD completa, visivamente coerente con SimFlow (layout a 3 pannelli), con visualizzazione 3D integrata (VTK nativo nel browser), meshing intelligente, validazione proattiva dei CAD e accelerazione GPU per la risoluzione dei sistemi lineari.

**Principio Guida:** L'implementazione segue un ordine rigoroso a "strati concentrici". Nessuna feature di visualizzazione o accelerazione verrà toccata prima che il core di validazione dei dati (meshing e dizionari) sia strutturalmente infallibile. Questo previene regressioni e debug a cascata.

---

## 0. Design System e Palette Visiva

Prima di scrivere codice, l'architettura frontend deve adottare rigorosamente la seguente palette per garantire leggibilità dei dati scientifici e coerenza visiva.

*   **Background Canvas (UI Generale):** `HEX #dddddd` (Grigio Chiaro)
*   **Pannelli Strutturali (Tree View, Sidebar, Proprietà):** `HEX #22223B` (Colore 1 - Blu/Grigio Scuro)
*   **Viewport 3D (Background del Canvas WebGL):** `HEX #071013` (Colore 2 - Nero/Blu Profondo per massimo contrasto con la mesh)
*   **Testo Globale e Icone:** `HEX #dddddd`
*   **Dettagli Positivi (Mesh Quality OK, Residui Convergenti):** `HEX #ccffdd` (Verde Menta Chiaro)
*   **Dettagli Negativi (Skewness alta, Divergenza, Errori):** `HEX #ffaaaa` (Rosso/Rosa Chiaro)

---

## 1. Fase 1: Consolidamento del Core e Sicurezza Strutturale

**Obiettivo:** Eliminare i crash silenziosi del worker e le iniezioni di codice nei dizionari OpenFOAM. Nessun lavoro di UI o visualizzazione può iniziare se il motore di generazione dei file non è deterministico.

### 1.1. Chiusura della falla di escaping nei dizionari
*   **Problema Trovato:** `templates_generator.py` genera dizionari complessi (`blockMeshDict`, `snappyHexMeshDict`) tramite f-strings. Caratteri speciali nei nomi delle patch corrompono la sintassi OpenFOAM.
*   **Soluzione:** Completare la migrazione a `foamlib` (`FoamFile`, `FoamFieldFile`). La libreria gestisce nativamente l'escaping strutturale dei dizionari Python, rendendo impossibile l'iniezione di sintassi OpenFOAM arbitraria.
*   **Implementazione:** Rimuovere definitivamente `templates_generator.py` a favore di un package `backend/app/foam_templates/` che restituisce dizionari Python puri, serializzati da `foamlib`.

### 1.2. Validazione Proattiva delle Boundary Conditions
*   **Problema Trovato:** L'utente può configurare una BC su una patch (es. `inlet2`) che non esiste nella mesh generata. Il solver crasha ore dopo con errori criptici.
*   **Soluzione:** Implementare un `@model_validator(mode="after")` in `models.py` su `CaseConfig`. Il validatore deve incrociare i nomi delle BC con l'output atteso del meshatore (nomi STL + patch hardcoded di `blockMesh`).
*   **Implementazione:** Se una patch non esiste, l'API restituisce un errore `422` immediato con l'elenco delle patch disponibili, bloccando il submit del job.

### 1.3. Gestione Deterministica delle Mesh Degeneri
*   **Problema Trovato:** `mesh_export.py` crasha (PyVista exception) se la mesh ha 0 celle o volumi negativi, causando un errore 500 nel worker e nessun feedback a UI.
*   **Soluzione:** Inserire un blocco di validazione geometrica *prima* della conversione VTK.
*   **Implementazione:** Calcolare `mesh.n_cells` e `mesh.compute_cell_sizes()["Volume"]`. Se i volumi negativi superano una soglia o le celle sono zero, il worker scrive `mesh_valid: false` nel report e popola il campo `issues` (es. "Geometria fuori dal dominio", "Celli invertite"). Il worker si ferma prima di invocare `foamToVTK`.

### 1.4. Atomicità dei Job Concorrenti
*   **Problema Trovato:** I file lock (`fcntl`) mitigano le race condition ma non sono atomici a livello di database/Redis.
*   **Soluzione:** Implementare un sistema di lock distribuito basato su Redis (`redis-py` con `SET NX EX`). Prima di eseguire `clean_case` o avviare il solver, il worker deve acquisire un lock sul `case_id`. Se il lock esiste, il job viene rifiutato a monte con un messaggio "Simulazione già in corso".

---

## 2. Fase 2: Architettura UI e Layout (SimFlow Parity)

**Obiettivo:** Trasformare l'interfaccia in un ambiente di lavoro professionale a 3 pannelli, eliminando i componenti orfani e modernizzando il flusso dei dati.

### 2.1. Refactoring del Layout a 3 Pannelli
*   **Problema Trovato:** `ProjectWorkspace.tsx` e `Viewport3D.tsx` sono orfani, non collegati a `App.tsx`. L'UI attuale è un wizard sequenziale piatto.
*   **Soluzione:** Eliminare i componenti orfani. Creare un layout globale persistente:
    *   **Sinistra (Tree View - `#22223B`):** Navigazione gerarchica (Geometria, Mesh, Regioni Fisiche, BC, Solutori).
    *   **Centro (Viewport 3D - `#071013`):** Canvas WebGL sempre visibile che reagisce alla selezione nella Tree View.
    *   **Destra (Pannello Proprietà - `#22223B`):** Form dinamici che popolano il modello Pydantic.

### 2.2. Sostituzione del Polling con WebSocket
*   **Problema Trovato:** Il polling SSE a 2 secondi per i log e i residui satura le connessioni e introduce latenza inaccettabile per il monitoring CFD.
*   **Soluzione:** Implementare WebSocket nativi in FastAPI (`fastapi.WebSocket`).
*   **Implementazione:** Il worker, durante il run del solver, invia i pacchetti dei residui e le metriche di avanzamento direttamente a un canale Redis Pub/Sub. Il backend FastAPI sottoscrive il canale e lo inoltra via WebSocket al client. Questo permette grafici dei residui in tempo reale con latenza < 50ms.

---

## 3. Fase 3: Intelligenza CAD e Meshing Avanzato

**Obiettivo:** Dotare il software di un "Aero Intelligence Engine" che guidi l'utente, riducendo gli errori di setup tipici dei neofiti.

### 3.1. Integrazione di `trimesh` per l'Analisi Geometrica
*   **Problema Trovato:** L'utente deve inserire manualmente dominio, raffinamento e condizioni al contorno senza conoscere le proprietà del CAD.
*   **Soluzione:** Integrare la libreria Python `trimesh` nel backend al momento dell'upload STL.
*   **Implementazione:**
    *   **Riparazione Automatica:** Chiudere buchi e normali invertite.
    *   **Calcolo Metriche:** Estrarre Bounding Box, Area Frontale, Lunghezza Caratteristica.
    *   **Aero Intelligence Engine:** Calcolare il Numero di Reynolds in base alla velocità di ingresso e suggerire automaticamente il modello di turbolenza (es. $k-\omega$ SST per strati limite) e la dimensione della prima cella ($y+$) direttamente nel pannello Mesh.

### 3.2. Supporto per Named Selections e Meshatori Alternativi
*   **Problema Trovato:** Il raffinamento è limitato a bounding box globali. `snappyHexMesh` è potente ma fallisce su CAD complessi.
*   **Soluzione:**
    *   **Named Selections:** Permettere all'utente di cliccare su una patch nel Viewport 3D e assegnarle un nome logico (es. "ala_aereo"). Il backend genera le `refinementRegions` in `snappyHexMeshDict` basandosi su queste selezioni.
    *   **Integrazione `cfmesh`:** Aggiungere `cfmesh` (open source) come opzione alternativa a `snappyHexMesh` nel `worker/Dockerfile`. `cfmesh` è notoriamente più robusto e rapido per geometrie industriali "sporche".

---

## 4. Fase 4: Visualizzazione 3D Integrata (VTK Nativo)

**Obiettivo:** Eliminare la dipendenza dal container `viz` separato e portare il rendering VTK direttamente nel browser, come fa SimFlow.

### 4.1. Abbandono del Container `viz` Isolato
*   **Problema Trovato:** Il container `viz` (porta 8081) è un silos. L'utente deve cambiare URL o usare iframe goffi per vedere i risultati, distruggendo l'esperienza "tutto in uno".
*   **Soluzione:** Il backend genera i risultati in formato VTK XML (`.vtu` per volumi, `.vtp` per superfici) tramite `foamToVTK` e li serve come static assets.

### 4.2. Implementazione Viewer con `@kitware/vtk.js`
*   **Scelta Tecnologica:** `vtk.js` è lo standard industriale per il rendering VTK WebGL.
*   **Implementazione Frontend:**
    *   Creare il componente `Viewport3D` usando `vtk.js`.
    *   Caricare i file `.vtu` direttamente nel browser.
    *   **Interattività:** Implementare i widget nativi di VTK per **Clip Planes** (piani di taglio interattivi per vedere l'interno del dominio), **Streamlines** (linee di flusso calcolate sul client) e **Iso-surfaces** (es. isobare).
    *   **Color Maps:** Mappare i campi (`p`, `U`, `k`, `omega`) su scale di colori scientifiche, usando la palette definita (es. gradiente dal `#ccffdd` al `#ffaaaa` per la pressione).

---

## 5. Fase 5: Ottimizzazione Computazionale (GPU e I/O)

**Obiettivo:** Rendere il software competitivo su mesh di grandi dimensioni (> 5 milioni di celle).

### 5.1. Accelerazione GPU con Ginkgo
*   **Problema Trovato:** OpenFOAM nativo non sfrutta CUDA in modo trasparente. Fork come RapidCFD sono obsoleti e incompatibili con OpenFOAM 2406+.
*   **Soluzione:** Integrare **Ginkgo** (libreria matematica open source per algebra lineare su GPU).
*   **Implementazione:**
    *   Compilare OpenFOAM nel `worker/Dockerfile` con il supporto Ginkgo.
    *   Configurare `fvSolution` per usare i solver Ginkgo (es. `GinkgoPCG`, `GinkgoPBiCGStab`) per i sistemi lineari di pressione e velocità.
    *   **Risultato Atteso:** Speedup del 500-800% sulla fase di solve lineare, riducendo drasticamente i tempi di simulazione per mesh complesse.

### 5.2. Ottimizzazione I/O e Thumbnailing Automatico
*   **Problema Trovato:** La dashboard dei casi non mostra anteprime visive, costringendo l'utente ad aprire il viewer 3D per ogni run.
*   **Soluzione:** Usare `pyvista` nel worker per il rendering server-side.
*   **Implementazione:** Al termine di ogni simulazione, il worker genera automaticamente screenshot (PNG) di piani di taglio predefiniti (es. piano Y a metà dominio per pressione e velocità). Questi vengono salvati nella cartella del caso e mostrati come thumbnail nella dashboard, permettendo una valutazione visiva immediata.

---

## 6. Architettura Tecnologica Finale

Al termine di questa roadmap, lo stack sarà così composto:

| Layer | Tecnologia | Scopo |
| :--- | :--- | :--- |
| **Frontend** | React, TypeScript, Tailwind, **vtk.js** | UI 3-pannelli, rendering VTK nativo, WebSocket client. |
| **Backend** | FastAPI, **foamlib**, Pydantic, WebSockets | Validazione CAD (trimesh), generazione dizionari, routing real-time. |
| **Worker** | Celery, Redis, **Ginkgo (GPU)**, **cfmesh**, PyVista | Esecuzione OpenFOAM, meshing robusto, thumbnailing, lock distribuiti. |
| **Storage** | Docker Volumes, Postgres (opzionale per metadata) | Persistenza casi, file VTK (.vtu/.vtp). |

---

## 7. Checklist di Validazione Finale (Definition of Done)

Prima di considerare il progetto completato, ogni rilascio deve superare:

1.  **Zero Parser Regex:** Nessun parser regex sopravvive nel worker; tutto è gestito da `foamlib`.
2.  **Validazione Pydantic:** Impossibile salvare una configurazione con patch inesistenti o parametri fisici incoerenti.
3.  **Viewport 3D Integrato:** I file `.vtu` si caricano nel browser con Clip Planes e Streamlines funzionanti senza server esterni.
4.  **Resilienza Mesh:** Mesh a 0 celle o degenerate mostrano un report di errore chiaro in UI, senza crash 500 del worker.
5.  **Palette Visiva:** Tutti i componenti rispettano rigorosamente i codici HEX definiti nella sezione 0.
6.  **Performance GPU:** I job di benchmark (es. DrivAer) mostrano speedup misurabili usando i solver Ginkgo.

Questo documento rappresenta il contratto ingegneristico per lo sviluppo. Ogni modifica al codice deve essere tracciabile a uno di questi punti.

---

## Stato di implementazione (release 5.1.0, 2026-12-10)

Legenda: ✅ fatto e coperto da test · 🟡 fatto ma non verificabile senza OpenFOAM/hardware · ❌ non fatto (con motivo).

| Voce | Stato | Note |
|---|---|---|
| §0 Palette | ✅ | Token CSS in `globals.css`; pannelli `.dark`, viewport `#071013`, ok `#ccffdd`, errore `#ffaaaa`. |
| 1.1 Eliminare `templates_generator.py` | 🟡 | Spostato in `foam_templates/dicts.py`. **Deviazione:** foamlib 1.8.1 non rappresenta le liste eterogenee di `blockMeshDict`/`snappyHexMeshDict` (provato), quindi restano template. L'obiettivo (nessun dizionario malformato/iniettato) è raggiunto con valori tipizzati/whitelist + rilettura con il parser foamlib dopo ogni scrittura + matrice di test 8 solver × 2 mesher. |
| 1.2 Validazione BC | ✅ | Già presente (422 con patch disponibili); invariato. |
| 1.3 Mesh degeneri | ✅ | `inspect_mesh` / `DegenerateMeshError`, `mesh_valid:false`, parsing celle invertite di `checkMesh`. |
| 1.4 Lock Redis | ✅ | `worker/case_lock.py`, 409 dall'API, TTL rinnovato, rilascio Lua. |
| 2.1 Layout a 3 pannelli | ✅ | `ProjectLayout` + viewport persistente. Screenshot in `docs/images/`. |
| 2.2 WebSocket | ✅ | Pub/Sub Redis → WS, snapshot iniziale, fallback a polling. SSE mantenuto per compatibilità. |
| 3.1 Aero Intelligence Engine | ✅ | `geometry_analysis.py`: Reynolds, turbolenza, y⁺, dominio, `locationInMesh` sicuro, riparazione. Le formule sono stime da lastra piana: indicative, non sostituiscono il giudizio dell'utente. |
| 3.2 cfMesh | 🟡 | Codice portato il 2026-12-12: `system/meshDict` (`generate_cfmesh_dict`), `cartesianMesh` nel worker, selettore in UI, dominio interno/esterno con superficie `_domain.stl` e patch nominate, max/min cell size. Coperto da test sui dizionari e sul worker. **Aggiornamento 2026-12-14:** `worker/Dockerfile` ora clona e compila cfMesh (`Allwmake`, poi `cartesianMesh -help` in fase di build), quindi il binario dovrebbe esserci; la build Docker non è stata eseguita qui. Mai eseguito su OpenFOAM reale. |
| 3.2 interFoam | ✅ | Flussi incomprimibili a superficie libera: `alpha.water`, `transportProperties` bifase, `setFieldsDict`, `g`, `p_rgh`, `nut`; il worker lancia `setFields` prima del solver. Verificato su OpenFOAM 2412 (damBreak-like). I solver multifase comprimibili restano fuori. |
| 3.2 Named selections | ❌ | Richiede il parsing dei solid/regioni dell'STL, picking 3D e mappatura su `regions{}` di snappy + BC. Non implementato. (Il raffinamento per box nominato è già disponibile via `refinement_boxes`.) |
| 4.1 Rimozione trame | ✅ | Container `viz/` eliminato. |
| 4.2 Viewer vtk.js | ✅ | **Deviazione motivata:** vtk.js non ha un reader per `vtkUnstructuredGrid` (formato di `internal.vtu`). Slice/clip/streamline/iso sono calcolati con PyVista lato server e disegnati con three.js. Verificato su output reale di `foamToVTK` (test di integrazione). |
| 5.1 GPU/Ginkgo | 🟡 | I nomi `GinkgoPCG` del piano non esistono in OGL: il solver è `GKOCG` con `libs ("libOGL.so")` e `executor`. Generazione coperta da test; build `Dockerfile.gpu` e speed-up mai misurati. La stima «500–800%» del piano non è verificata. |
| 5.2 Miniature | ✅ | `worker/thumbnails.py` (sotto `xvfb-run`), mostrate nelle card. |

Il resto del file sopra è il piano originale, conservato come registro delle decisioni.

---

# Audit completo — 2026-12-11 (su `main`, versione 5.0.0)

> **Superato in parte:** lo stato aggiornato, le percentuali e il piano di lavoro sono nella sezione
> «Audit completo — 2026-12-12 (2° ciclo)» in fondo al file. Questa sezione resta come registro.

Questo audit sostituisce, per il lavoro futuro, le sezioni 1–5 qui sopra: quelle restano come registro
delle decisioni, ma lo stato reale e le priorità sono quelle di questa sezione.

## A. Misure eseguite (non stime)

Comandi lanciati su questo repo, con i risultati ottenuti:

| Controllo | Comando | Esito |
|---|---|---|
| Typecheck frontend | `npm run typecheck` (`tsc --noEmit`) | ✅ 0 errori |
| Lint frontend | `npm run lint` (`eslint . --ext ts,tsx`) | ✅ 0 errori, 0 warning |
| Test frontend | `vitest run` | ✅ 7 file, **26 test** passati |
| Build frontend | `vite build` | ✅ ok, ma chunk sopra 500 kB: `charts` **1,1 MB**, `three` **652 kB**, `index` **419 kB** |
| Test backend | `pytest tests -q` | ✅ **187 passati, 4 saltati** |
| Copertura backend | `pytest --cov=app` | ✅ **90%** (models 96%, dicts 96%, fields 98%, results_service 93%; `main.py` 72%, `residuals.py` 65%) |
| Test worker | `pytest tests -q` in `worker/` | ✅ **83 passati, 1 saltato** |
| Copertura frontend | `vitest run --coverage` | ⚠️ **15,2%** istruzioni (api 0%, features 0%, components/ui 75%, hooks 72%) |
| Verifica manuale (script) | `CaseConfig(boundaries=[])` + `generate_case_files` | ❌ `0/U` contiene `boundaryField\n{\n}` (nessuna patch) |
| Verifica manuale (script) | preset «External Aerodynamics» (`farfield`, `body`) | ❌ rifiutato: «Boundary condition 'farfield' does not match any mesh patch» |

Le due verifiche manuali hanno prodotto i primi due difetti P0 (sotto); il terzo (P0-3) viene dalla lettura del
codice, non da uno script. Nessuno dei tre era nella tabella di stato precedente.

## B. Percentuale di completamento (pesata sul valore per l'utente)

| Area | Peso | Stato | Perché |
|---|---|---|---|
| Motore dizionari + validazione | 15% | **95%** | Tipizzato, riletto con foamlib, 96–98% di copertura. Manca solo la migrazione completa a foamlib (§1.1, bloccata da una limitazione reale della libreria). |
| Pipeline meshing | 15% | **75%** | `blockMesh`/`snappyHexMesh` solidi e con controlli pre-flight; mancano feature snapping, named selections, patch di dominio configurabili (le 3 patch sono hard-coded). **Aggiornamento 2026-12-12:** cfMesh c'è nel codice (dict, worker, UI), ma il binario non è nell'immagine del worker; la percentuale non cambia finché non gira davvero. |
| Esecuzione solver | 10% | **85%** | Lock, cancel cooperativo, timeout per step, MPI, residui live. Non verificato su OpenFOAM reale in questo ambiente; concurrency 1. |
| Risultati / post-processing | 10% | **80%** | Slice/clip/streamline/iso lato server funzionanti. Mancano forze, sonde, export dei campi, isosuperfici di vettori. |
| API e sicurezza | 10% | **90%** | Whitelist, `safe_join`, lock, 409/422 corretti. Manca auth multi-utente (dichiarato) e un `PATCH` sui metadati del caso. |
| UI (componenti, coerenza) | 10% | **65%** | Buoni componenti base, ma pulsanti morti, contrasto errato in tema chiaro, nessun error boundary, fisica/step indicator finti. |
| UX / flusso utente | 15% | **55%** | **Tre P0**: BC predefinite assenti, preset che il backend rifiuta, errori 422 illeggibili. Niente rinomina, niente paginazione. |
| Design system / palette §0 | 5% | **70%** | Palette applicata a viewport e pannelli workspace; Topbar/Sidebar usano ancora `bg-card`, font dichiarati ma mai caricati. |
| Test e CI | 5% | **75%** | CI completa (lint, 3 suite, integrazione OpenFOAM, audit, docker), backend 90%, **frontend 15%**. |
| Documentazione | 3% | **80%** | Bilingue e onesta, ma con deriva (vedi §G). |
| Operazioni / deploy | 2% | **80%** | Compose, healthcheck, limiti di memoria, backup. Manca un job di pulizia automatica dei casi. |

**Stato complessivo: 77%** (media pesata).

Lettura onesta: il **motore** è a ~90% e la piattaforma è **usabile end-to-end da un singolo utente esperto**
(~85% per quel perimetro). È **lontana dall'essere un prodotto** (~60%) perché il primo giro in UI, fatto da
un utente nuovo, si rompe su due punti P0.

## C. P0 — bloccanti per un utente nuovo (verificati)

### P0-1 · Nessuna boundary condition predefinita → il solver non parte
* **Dove:** `frontend/src/stores/wizardStore.ts:94` (`boundaryConditions: []`), `frontend/src/lib/configMapping.ts:132`
  (`mapBoundaryConditions`), `backend/app/models.py:319` (i default del backend esistono ma la UI non li usa).
* **Sintomo:** progetto nuovo → passo Mesh → «Genera Mesh» salva `config.json` con `boundaries: []` → `0/U`, `0/p`,
  `0/k`, `0/omega` hanno `boundaryField { }` → `simpleFoam` si ferma con «Cannot find patchField entry for inlet».
  La mesh invece si genera (non legge `0/*`), quindi l'utente vede una mesh valida e un errore criptico dopo.
* **Verifica:** eseguita (tabella §A). Riproducibile al 100%.
* **Fix:** (1) `defaultBoundaryConditions(mesh)` in `lib/` che restituisce `inlet`/`outlet`/`walls` (+ `Path(stl).stem`
  come `wall` quando `meshType === 'snappyHexMesh'`); (2) usarla in `hydrate()` quando lo stato salvato è `null`;
  (3) `mapBoundaryConditions` lancia `ConfigMappingError` se la lista è vuota, con il testo «Aggiungi le condizioni
  al contorno: senza, 0/U non ha nessuna patch»; (4) banner nella pagina BC quando `bcCount === 0`.
* **Test di accettazione:** vitest su `buildCaseConfig` (lista vuota → errore) + pytest che genera un caso e legge
  `0/U` verificando la presenza di `inlet`, `outlet`, `walls`. Oggi **nessun test copre questo caso**.

### P0-2 · Tre preset su cinque producono una config che il backend rifiuta
* **Dove:** `frontend/src/features/boundaryConditions/BCPresets.tsx:35` (`farfield`), `:37` (`body`), `:60` (`hotFins`),
  `:66` (`ductWalls`), `:81-83` (`hotWall`, `coldWall`, `openings`), validatore
  `backend/app/models.py::validate_boundary_patches_exist`.
* **Sintomo:** «External Aerodynamics», «Radiatore», «Natural Convection» nominano patch che `blockMesh` non crea mai
  (crea solo `inlet`, `outlet`, `walls`; `snappyHexMesh` aggiunge solo lo stem dell'STL). Applicare il preset e poi
  salvare dà **422** — corretto lato backend, ma il preset è inapplicabile per costruzione.
* **Verifica:** eseguita (tabella §A).
* **Fix:** (1) `availablePatches(mesh, geometryFileName)` condivisa da UI e messaggi; (2) `BCPresets` disabilita i
  preset incompatibili con la mesh corrente e spiega perché (tooltip + testo); (3) in `BCEditDialog` il campo «Patch»
  diventa una `<select>` con le patch realmente disponibili (il testo libero resta solo se la mesh non è ancora stata
  generata); (4) i preset si applicano «arricchendo» le patch base invece di inventarne di nuove.
* **Test di accettazione:** vitest che applica ogni preset a `blockMesh` e `snappyHexMesh` e verifica che il risultato
  passi `buildCaseConfig` senza errori di patch.

### P0-3 · Gli errori 422 diventano «[object Object]» nei toast
* **Dove:** `frontend/src/api/client.ts:21` — `detail` di FastAPI per una `ValidationError` è una **lista di oggetti**,
  non una stringa.
* **Sintomo:** qualunque errore di validazione della configurazione (patch inesistente, dominio invertito,
  `location_in_mesh` fuori dominio) mostra all'utente `[object Object]`. Cioè: proprio il messaggio progettato per
  spiegare cosa correggere è illeggibile.
* **Fix:** `formatApiError()` che gestisce stringa, lista di `{loc,msg}` (→ `"mesh.domain_max: ..."`) e fallback;
  usarlo in `client.ts` e nei `onError` di MeshPage/RunsPage, che oggi leggono `err.response.data.detail` direttamente.
* **Test:** unit test su stringa, lista e corpo vuoto.

## D. P1 — funzioni mancanti o incoerenti

1. **Nessuna rinomina/modifica metadati del progetto.** `routers/cases.py` ha solo `POST/GET/DELETE/clone/config`:
   nome, descrizione e solver non si possono cambiare dopo la creazione. Aggiungere `PATCH /api/cases/{id}`
   (`CaseUpdate`: `name`, `description`), con `ensure_case_free`, e rinomina inline nel breadcrumb di `ProjectLayout`.
2. **La Dashboard non pagina.** `Dashboard.tsx:18` chiama `projectsApi.list({q})`; il backend restituisce 20 elementi
   e un `total`, che la UI ignora. Oltre il ventesimo progetto non è raggiungibile in nessun modo. Aggiungere
   controlli pagina + `size`, oppure alzare `size` a 100 e mostrare «20 di N».
3. **Forze e sonde non vengono mai calcolate** per i solver incomprimibili: `configMapping.ts:201` scrive
   `function_objects: []` tranne che per i buoyant. Per un caso aerodinamico il `forces` è l'output principale e non
   esiste né il dato né una UI per configurarlo. Aggiungere un pannello «Function objects» (forces: patch, CofR, rho;
   probes: coordinate) e leggere `postProcessing/forces/0/forces.dat` in un endpoint risultati.
4. **k e omega sono costanti** (`k_type/k_value = fixedValue/0.1`, `omega = 1.0`, `configMapping.ts:176-179`).
   `geometry_analysis.py` calcola già velocità e lunghezza: derivare `k = 1.5 (I·U)²` e `omega = k^0.5/(C_μ^0.25 L)`
   con `I` selezionabile (1–10%) e mostrarli nella tabella BC.
5. **Indicatore dei passi non veritiero:** `ProjectLayout.tsx:86` scrive `physics: 'done'` sempre, e `files: 'todo'`
   senza mai mostrarlo (`path !== 'files'` a riga 124). Calcolare `physics` da `solver` ≠ default e marcare `files`
   come informativo, non come passaggio.
6. **Nessun error boundary.** Un errore di render in una pagina svuota l'intera shell. Aggiungere un `ErrorBoundary`
   sopra `<Outlet/>` con «Ricarica» e il messaggio.
7. **Contrasto WCAG violato in tema chiaro:** `text-ok` (`#ccffdd`) su `bg-card` (`#F2F2F2`) dà ~1,2:1
   (es. `GeometryAnalysis.tsx:80` «Nessun problema rilevato», `RunMonitoring.tsx` «Live»). Introdurre un token
   `--ok-strong` scuro (`#1f7a4d`) per il testo e lasciare `#ccffdd` solo per sfondi/bordi.
8. **Log viewer limitato:** mostra solo gli ultimi 3 file, non si può scegliere il file, non c'è ricerca né download
   del log. `GET /jobs/case/{id}/log/{name}` esiste già e non è usato.
9. **Nessuna pagina Impostazioni e nessun help:** i tre pulsanti della Topbar sono `disabled`. O si rimuovono
   (coerenza con la scelta «niente bottoni finti») o si implementa «Impostazioni» (processori di default, unità,
   tema, lingua).
10. **`GET /api/cases/{id}` non protegge il parse di `config.json`** (`cases.py:155`): un file troncato dà 500.
    Usare `read_json_or_500` come nel resto del file.
11. **Nessuna scelta di dominio non rettangolare:** le patch sono le 3 hard-coded di `blockMeshDict`, quindi niente
    simmetria su un lato, niente `empty` per 2D, niente `wedge` assialsimmetrico — nonostante la UI offra quei tipi
    di BC. Va dichiarato in UI quali tipi sono realmente utilizzabili, o va aggiunta la generazione delle patch per
    faccia (blocchi multipli in `blockMeshDict`).

## E. P2 — inefficienze misurate o evidenti

| # | Dove | Problema | Rimedio |
|---|---|---|---|
| E1 | `routers/jobs.py:303` | `list_runs` crea un `AsyncResult` per run (fino a 50) a **ogni** polling: 50 chiamate Redis per volta | `pipeline()` su `result.meta` oppure persistere lo stato terminale in `case.json` |
| E2 | `worker/tasks.py:367` | `parse_residuals` legge **interi** log (possono essere GB) | leggere solo la coda (come `tail_lines`) o usare `residuals.json` incrementale |
| E3 | bundle | `charts` 1,1 MB, `three` 652 kB caricati all'avvio | `React.lazy` sulle rotte workspace/results, `manualChunks` per `cmdk`/`echarts` |
| E4 | `results_service.py` | cache `maxsize=1`: cambiare tempo ricarica il volume; ogni slice ricalcola `extract_surface` | cache 2 voci con limite di memoria + superficie pre-calcolata per (file, mtime) |
| E5 | `routers/files.py:download-all` | zip dell'intero caso costruito in `/tmp` e poi servito | streaming zip, o escludere `VTK/`, `processor*` e `postProcessing/thumb_*` |
| E6 | `routers/jobs.py:446` | endpoint SSE `/case/{id}/stream` non è più usato da nessun client | rimuovere (la WS è il percorso supportato) |
| E7 | `components/layout/Sidebar.tsx:33` | `workspaceNavigation` duplica `STEPS` di `ProjectLayout` e non è mai visibile dentro un progetto | rimuovere il blocco `isProjectPage` |
| E8 | `tailwind.config.js:84` | dichiara `Inter`/`JetBrains Mono` che nessun file carica | usare `ui-sans-serif`/`ui-monospace` o caricare i font in locale |
| E9 | `worker/tasks.py` | un solo job per worker (`--concurrency=1`): due casi indipendenti si accodano | documentato, ma con lock per caso si può alzare a 2 con CPU cap per job |

## F. Copertura dei test — dove manca davvero

* Frontend **15,2%**: zero test su `MeshPage`, `MeshSettingsForm`, `ResultsScene`, `BCEditDialog`, `BCPresets`,
  `Dashboard`, `ProjectLayout`. I due P0 non sarebbero potuti emergere dalla suite attuale.
* Backend **90%**, ma nessun test asserisce il **contenuto** di `0/U`/`0/p` rispetto alle BC attese: si testa che il
  file *parsi*, non che contenga le patch giuste.
* Nessun test end-to-end (Playwright) sul percorso «nuovo progetto → mesh → run» con il dataset demo.

## G. Documentazione da allineare (deriva verificata)

1. `docs/it/README.md:280` (e `docs/en/README.md`): «cache LRU fino a tre volumi» → è **una** mesh
   (`results_service.CACHE_MAXSIZE = 1`).
2. `MESHING_FIXES.md` tabella finale: B2, B3, D4 e il race B7 risultano **Open** ma sono chiusi in 5.0.0.
3. `ROADMAP.md` §Stato 5.0.0: non menziona i due P0 di questo audit; la sezione A di questo audit la integra.
4. `docs/*/API.md`: verificare che `PATCH /cases/{id}` (quando esisterà) e la rimozione di `/jobs/case/{id}/stream`
   siano riportati.

## H. Piano di lavoro, in ordine di esecuzione

| Fase | Contenuto | Effort | Definition of Done |
|---|---|---|---|
| **A — Sblocco primo giro** | P0-1, P0-2, P0-3 | 1–1,5 giorni | Progetto nuovo → Mesh → Simulazione senza toccare la pagina BC; un preset applicato salva senza 422; i 422 si leggono in chiaro. Test vitest + pytest aggiunti. |
| **B — Rifinitura flusso** | D1 rinomina, D2 paginazione, D5 stati passi, D6 error boundary, D7 contrasto | 2 giorni | Rinominare un progetto; 25 progetti navigabili; nessun testo con contrasto < 4,5:1 in tema chiaro. |
| **C — Output mancanti** | D3 forces/probes (UI + endpoint + grafico), D4 k/omega, D8 log viewer | 3–4 giorni | Coefficienti Cd/Cl nel pannello Risultati per un caso `simpleFoam`; k/omega coerenti con la velocità; log selezionabile e scaricabile. |
| **D — Parità con SimFlow** | §3.2 named selections + regions da vista 3D, cfMesh, §3.2 feature snapping | 2 settimane | Raffinamento per regione applicato da una selezione nel viewport, con test sui dict generati. |
| **E — Prestazioni** | E1–E5 | 2 giorni | `list_runs` con 1 round trip Redis; bundle iniziale < 500 kB; download-all in streaming. |
| **F — Verifica reale** | §5.1 GPU/ginkgo benchmark, integrazione end-to-end con OpenFOAM, aggiornamento §G | 1 settimana (+ hardware) | Numeri di speed-up misurati su DrivAer o caso equivalente, non stime. |

Regola invariata: non si tocca la fase D prima che A–C siano chiuse e coperte da test, perché A–C sono
prerequisiti del primo giro utente completo.

## I. Stato atteso dopo ogni fase

| Dopo | Complessivo | Note |
|---|---|---|
| oggi | **77%** | due flussi bloccanti |
| A | **82%** | primo giro utente completo |
| B | **85%** | UI coerente |
| C | **88%** | output CFD utilizzabili |
| D | **93%** | parità dichiarata con il piano originale |
| E | **95%** | prestazioni accettabili |
| F | **97%+** | numeri verificati su OpenFOAM/hardware reali |

Le percentuali restano una stima: variano con il peso che si dà a «prodotto» rispetto a «motore». Il numero che
conta è che i primi due P0 sono verificati e riproducibili con uno script, e che nessun test attuale li copre.

---

# Aggiornamento — 2026-12-12 (port del branch `freebuff/dacd7986ea13f9f7d5058615`)

`main` è una riscrittura più recente dello stesso progetto, quindi il port è stato un adattamento, non un
cherry-pick: sono entrate solo le funzioni davvero assenti. Sei commit, ognuno con i test aggiornati.

| Commit | Funzione | Stato |
|---|---|---|
| `6d42f71` | cfMesh come terzo mesher (`meshDict`, `cartesianMesh`, max/min cell size) | 🟡 codice e test; binario non nell'immagine |
| `6bd5e4d` | Login a sessioni: cookie HttpOnly, sessione in Redis (fallback in memoria), scrypt, rate limit, `/api/auth/{mode,login,logout,session}`, pagina di login e logout | ✅ test backend; UI non provata in browser |
| `3644898` | Analisi e riparazione STL via API, dominio suggerito dalla geometria, export CSV di forze e residui | ✅ test backend |
| `0f8c14b` | CI su ogni branch con annotazioni `::error`; scelta dominio interno/esterno in UI per cfMesh | ✅ workflow |
| `414e287` | Stime di Reynolds e altezza prima cella nel passo Fisica (`aeroEstimates.ts`) | ✅ test frontend |
| `6c08d55` | Convenzione di pressione: il valore inserito è quello effettivamente scritto nel dizionario | ✅ |

## Cosa non è stato portato, e perché

* **Viewer vtk.js nel browser** (`44354ec`, `2aaa1ff`): `main` calcola i risultati lato server
  (`results_service.py`) e li disegna con three.js. Due viewer sarebbero codice morto.
  Resta valida la deviazione del §4.2: vtk.js non legge `internal.vtu`.
* **Licenza Apache** (`c3b1361`): `main` è MIT; le due non convivono.
* **Commit già presenti in forma equivalente** (`4958233`, `1641c38`, `646252b`, `e50bae7`, `e1699bc`,
  `46875e4`, `64c8d06`): lock Redis, gestione mesh degeneri, export, fix UI. Portarli avrebbe
  duplicato codice.

## Cosa resta fuori adesso

1. **cfMesh nell'immagine del worker.** Manca il blocco di build (clone + `Allwmake`) e il `PATH` per
   `cartesianMesh`. Fino ad allora la feature è raggiungibile dalla UI ma il job fallisce con
   «command not found» al passo `cartesianMesh`. Non verificato: build Docker non eseguibile qui.
2. **Named selections / raffinamento per regione dalla vista 3D** (invariato, §3.2).
3. **Login multiutente.** Il login è un solo account: niente elenco utenti, ruoli o casi per utente.
   `API_KEY` resta un lucchetto sulla porta.
4. **Verifica su OpenFOAM reale** di `cartesianMesh` e `changeDictionary` con dominio esterno: qui non
   c'è OpenFOAM, quindi i test coprono solo i dizionari generati.
5. **Prova in browser** di login, selettore cfMesh e stime aero: non eseguita in questa sessione.

## Verifiche eseguite dopo il port

Backend `249 passed, 5 skipped`; worker `102 passed, 1 skipped`; frontend `tsc --noEmit` 0 errori,
`vitest run` 14 file / 63 test, `vite build` ok (solo warning chunk > 500 kB).

Lo stato delle fasi A–F della §H non cambia: il lavoro portato non chiude i P0 dell'audit.

---

# Audit completo — 2026-12-12 (2° ciclo, su `main` @ `6c08d55`)

Secondo audit completo: codice, architettura, UI e UX. Aggiorna le percentuali del primo audit e
sostituisce il piano §H. I difetti P0 sono stati **riprodotti oggi con uno script**, non copiati dal
ciclo precedente.

## A. Misure eseguite oggi

Comandi lanciati in questa sessione, con l'esito reale:

| Controllo | Comando | Esito |
|---|---|---|
| Test backend | `pytest backend -q` | ✅ **249 passati, 5 saltati** (11,8 s) |
| Copertura backend | `pytest backend --cov=app -q` | ✅ **89%** (`main.py` 76%, `models.py` 96%) |
| Test worker | `pytest worker -q` | ✅ **102 passati, 1 saltato** |
| Typecheck frontend | `npx tsc --noEmit` | ✅ 0 errori |
| Lint frontend | `npm run lint` | ✅ 0 errori |
| Test frontend | `vitest run` | ✅ 14 file, 63 test |
| Copertura frontend | `vitest run --coverage` | ⚠️ **25,6% istruzioni** (era 15,2%): `api/` 0%, `features/` 0%, `authStore.ts` 0% |
| Build frontend | `vite build` | ✅ ok, chunk: `index` **416 kB**, `charts` **542 kB**, `react-three` **946 kB** (gzip 136/183/252 kB) |
| Riproduzione P0-1 | `CaseConfig(boundaries=[])` + `generate_case_files` | ❌ `0/U` **non contiene** `inlet`: `boundaryField\n{\n}` vuoto |
| Riproduzione P0-2 | `CaseConfig` con preset «External Aerodynamics» | ❌ rifiutato: `farfield`/`body` non sono patch della mesh |

Non misurati: lint Python (`ruff` non installato in questa VM; il job CI lo esegue), build Docker,
run OpenFOAM reale, resa in browser.

## B. Percentuale di completamento (pesata sul valore per l'utente)

| Area | Peso | 2026-12-11 | **Ora** | Perché |
|---|---|---|---|---|
| Motore dizionari + validazione | 15% | 95% | **95%** | Invariato: tipizzato, riletto con foamlib, 96–98% di copertura. |
| Pipeline meshing | 15% | 75% | **78%** | cfMesh nel codice, ma il binario non è nell'immagine e le patch restano 3 fisse. |
| Esecuzione solver | 10% | 85% | **87%** | Lock Redis, cancel, timeout per step. Non provato su OpenFOAM qui; 1 job alla volta. |
| Risultati / post-processing | 10% | 80% | **82%** | Export CSV forze/residui; mancano forze calcolate per gli incomprimibili e sonde. |
| API e sicurezza | 10% | 90% | **92%** | Login a sessioni, rate limit, cookie `HttpOnly`/`SameSite=Lax`. Un solo account. |
| UI (componenti, coerenza) | 10% | 65% | **68%** | Pagina Impostazioni e AuthGate reali; indicatori di passo ancora falsi, nessun error boundary. |
| UX / flusso utente | 15% | 55% | **58%** | Analisi STL e login aiutano; i tre P0 sono ancora aperti. |
| Design system / palette §0 | 5% | 70% | **72%** | Palette applicata; font dichiarati e mai caricati. |
| Test e CI | 5% | 75% | **80%** | Frontend 15%→25,6%, CI su ogni branch, nessuna soglia di copertura. |
| Documentazione | 3% | 80% | **81%** | Bilingue e onesta; `docs/*/API.md` non cita `/api/auth`. |
| Operazioni / deploy | 2% | 80% | **82%** | Compose, healthcheck, limiti di memoria. Nessuna pulizia automatica dei casi. |

**Stato complessivo: 79%** (media pesata: 7925/100).

Tre letture diverse, tutte vere:

* **Motore** (dizionari, meshing, solver, API): **~90%**.
* **Piattaforma usabile da un utente esperto**: **~87%**.
* **Prodotto pronto per un utente nuovo**: **~66%**, perché il primo giro si rompe ancora sui P0.

Il +2% rispetto al 77% viene da login, analisi STL, export CSV, stime aero e copertura frontend.
Non viene dai P0: sono tutti e tre ancora aperti.

## C. Cosa manca (funzioni non presenti)

1. **Forze e coefficienti (Cd, Cl, Cm).** È l'output principale di un caso aerodinamico e non esiste:
   `configMapping.ts:199-207` scrive `function_objects: []` per ogni solver non buoyant, quindi nemmeno
   `postProcessing/forces` viene prodotto. Non c'è UI per configurare patch, centro di rotazione, rho.
2. **Sonde (probes).** Il modello `FunctionObject` le supporta (`models.py`), la UI no: nessun punto di
   misura, nessun grafico nel tempo.
3. **Named selections / raffinamento per regione dalla vista 3D.** Invariato dal piano §3.2.
4. **Patch per faccia nel `blockMeshDict`.** Oggi esistono solo `inlet`, `outlet`, `walls`. Mancano
   `front`/`back` (2D con `empty`), simmetria su un lato, `wedge` assialsimmetrico: la UI offre quei tipi
   di BC (`BCEditDialog.tsx:21-23`) ma nessuna mesh può soddisfarli.
5. **Multiutente e ruoli.** Login a un solo account; casi condivisi; `API_KEY` nel bundle JS.
6. **Pulizia automatica dei casi.** `MAX_CASES=100` blocca la creazione (`cases.py:57`), ma non esiste
   un job che elimini casi vecchi: a 100 casi l'utente non può più creare nulla.
7. **Confronto tra run.** Lo storico esiste, ma non si possono sovrapporre residui o forze di due run.
8. **Report esportabile.** Ci sono CSV di forze e residui; manca un PDF/immagine con mesh, BC e risultati.
9. **Interfaccia multilingua.** La UI è solo in italiano, la documentazione è bilingue.
10. **Modelli LES/DES.** `configMapping.ts:22-27` li blocca con un messaggio: corretto, ma sono una
    funzione attesa in un prodotto CFD.
11. **GPU misurata.** `GKOCG` è generato, ma nessuno speed-up è stato misurato (invariato §5.1).
12. **cfMesh usabile.** Codice, UI e test ci sono; il binario no (§D-1).

## D. Cosa è incompleto (difetti verificati oggi)

### P0 — bloccano il primo giro di un utente nuovo

**P0-1 · Nessuna BC predefinita → `0/U` senza patch → il solver non parte.**
* `wizardStore.ts:94` parte con `boundaryConditions: []`; `hydrate()` non aggiunge default.
* `mapBoundaryConditions` (`configMapping.ts:131`) mappa una lista vuota in una lista vuota, senza errore.
* Riprodotto: `0/U` contiene `boundaryField\n{\n}`; `simpleFoam` si fermerebbe con «Cannot find patchField
  entry for inlet». La mesh invece si genera, quindi l'utente vede una mesh valida e un errore criptico dopo.
* Fix: `lib/availablePatches.ts` con `defaultBoundaryConditions(mesh, stl)`; usarli in `hydrate()` quando lo
  stato salvato è `null`; `mapBoundaryConditions` lancia `ConfigMappingError` su lista vuota; banner nella
  pagina BC quando `bcCount === 0`.

**P0-2 · Tre preset su quattro nominano patch che non esistono.**
* `BCPresets.tsx:35` (`farfield`), `:37` (`body`), `:60` (`hotFins`), `:66` (`ductWalls`), `:81-83`
  (`hotWall`, `coldWall`, `openings`) contro `models.py::_available_patches` che restituisce solo
  `inlet`, `outlet`, `walls` (+ stem STL per snappy/cfMesh).
* Riprodotto: «External Aerodynamics» → 422. Il backend ha ragione; il preset è inapplicabile per costruzione.
* Fix: una sola fonte di verità per le patch (endpoint `GET /api/cases/{id}/patches` che legge la config);
  `BCPresets` disabilita i preset incompatibili e spiega perché; in `BCEditDialog` il campo «Patch» diventa
  una `<select>` con le patch disponibili (testo libero solo se la mesh non esiste ancora).

**P0-3 · I 422 diventano «[object Object]» nei toast.**
* `client.ts:38`: `detail` è accettato solo se stringa. FastAPI restituisce una **lista** di `{loc, msg}` per
  gli errori di validazione, quindi il messaggio utile diventa illeggibile.
* In più `MeshPage.tsx` e `RunsPage.tsx` leggono `err?.response?.data?.detail` su un `ApiError`, che ha
  `detail` e non `response`: il ramo non scatta mai.
* Fix: `formatApiError(err)` che gestisce stringa, lista (`mesh.domain_max: ...`) e corpo vuoto; usarlo in
  `client.ts`, `MeshPage`, `RunsPage`, `ProjectCard`, `FilesPage`.

### P1 — funzioni incomplete o incoerenti

1. **cfMesh non parte.** `worker/Dockerfile` non compila cfMesh e non aggiunge `cartesianMesh` al `PATH`;
   `run_step` lancia `subprocess.Popen` senza gestire `FileNotFoundError`, quindi il job si ferma con un
   traceback invece di «cfMesh non installato nell'immagine».
2. **Nessuna rinomina del progetto.** `cases.py` non ha `PATCH /cases/{id}`: nome, descrizione e solver sono
   immutabili dopo la creazione. Serve `CaseUpdate` + `ensure_case_free` + rinomina inline nel breadcrumb.
3. **Dashboard senza paginazione.** `Dashboard.tsx:46` chiama `projectsApi.list({q, solver, status})`; il
   backend espone `page`, `size`, `total` (`cases.py:97-163`) e la UI li ignora. Oltre il 20° progetto non è
   raggiungibile. Fix: stato pagina in query string, «20 di N», taglia 24/48.
4. **I template del progetto sono decorativi.** `CreateProjectModal.tsx` invia `template`, ma `CaseCreate`
   (`models.py`) non ha quel campo e Pydantic lo scarta: il template cambia **solo** il solver. Un utente che
   sceglie «Scambio Termico» non riceve né BC né mesh coerenti. Fix: salvare il template in `case.json` e
   generare una config iniziale per template, oppure togliere la scelta e lasciare il solo solver.
5. **k e omega sono costanti.** `configMapping.ts:174-177` scrive `k=0.1`, `omega=1.0` per ogni patch e ogni
   velocità. Con 30 m/s e 1 m/s la turbolenza iniziale è identica, contro quanto dicono le stime aero già
   presenti in `aeroEstimates.ts`. Fix: `k = 1.5 (I·U)²`, `omega = k^0.5/(C_μ^0.25·L)` con `I` scelto
   dall'utente (1–10%).
6. **Indicatore dei passi non veritiero.** `ProjectLayout.tsx:86` scrive `physics: 'done'` sempre, e lo step
   `files` resta `todo` per costruzione (non è un passo). Fix: `physics` è `done` solo se il solver è stato
   cambiato o le stime aero applicate; `files` è informativo, senza pallino.
7. **Nessun error boundary.** Un errore di render in una pagina svuota l'intera shell (`App.tsx`). Fix:
   `ErrorBoundary` attorno a `<Outlet/>` con messaggio e «Ricarica».
8. **`config.json` si può salvare invalido.** `files.py::save_text_file` non valida il contenuto: l'editor
   può scrivere un `config.json` che il worker interpreterà male. Fix: se `rel_path == config.json`, parse
   con `CaseConfig` e rispondere 422 con gli errori.
9. **Tipi di BC offerti ma impossibili.** `cyclic` è bloccato con un messaggio onesto; `empty`, `wedge`,
   `symmetry` restano selezionabili ma nessuna patch della mesh può accettarli (§C-4). O si generano le patch
   per faccia, o si nascondono i tipi non utilizzabili.
10. **API non documentata.** `docs/en/API.md` e `docs/it/API.md`: **0** occorrenze di `/api/auth`. Mancano
    `mode`, `login`, `logout`, `session`, `PATCH /cases/{id}` e va segnalato che `/jobs/case/{id}/stream`
    (SSE) è di compatibilità.
11. **Nessuna soglia di copertura in CI.** `grep --cov-fail-under` → 0. La copertura può scendere senza che
    nessuno se ne accorga. Playwright esiste (`frontend/e2e/smoke.spec.ts`) ma **non è in CI**.
12. **Accessibilità non verificata e contrasto sospetto.** `text-ok` (`#ccffdd`) su sfondo chiaro resta usato
    per testo (es. `GeometryAnalysis`, `RunMonitoring`); il contrasto non è stato rimisurato oggi. Serve un
    token scuro `--ok-strong` per il testo e un controllo con axe sulle pagine principali.

## E. Cosa è inefficiente

| # | Dove | Problema | Rimedio |
|---|---|---|---|
| E1 | `routers/jobs.py:328` | `list_runs` crea un `AsyncResult` per run a ogni polling: con 50 run sono 50 round trip Redis per richiesta | leggere `result.meta` in un `pipeline()` o persistire lo stato terminale in `case.json` |
| E2 | `worker/tasks.py:362` | `parse_residuals` legge **interi** log con `read_text` (possono essere GB) | leggere solo la coda, o scrivere `residuals.json` in modo incrementale |
| E3 | `worker/tasks.py:362` + `app/case_series.py:90` | due parser di residui quasi identici | uno solo, richiamato da entrambi (o test che ne verifica l'uguaglianza) |
| E4 | `routers/files.py:40` | `list_files` scandisce tutto il caso con `rglob`; `FilesPage` scarta `VTK/` e `processor*` **dopo** il trasferimento | filtro lato server (parametro `exclude`) e paginazione dell'elenco |
| E5 | `routers/files.py:220` | `download-all` costruisce lo zip completo in `/tmp` e poi lo serve | streaming zip, ed escludere `VTK/`, `processor*`, `postProcessing/thumb_*` |
| E6 | `results_service.py:74` | cache a **una** mesh e nessuna cache della superficie: ogni slice ricalcola `extract_surface()` | cache 2 voci con tetto di memoria + superficie per `(file, mtime)` |
| E7 | `routers/jobs.py:540` | endpoint SSE `/case/{id}/stream`: nessun client lo usa (la UI usa la WebSocket) | rimuovere, o marcarlo deprecato e testarlo |
| E8 | `docker-compose.yml` worker | `--concurrency=1`: due casi indipendenti si accodano anche con CPU libere | alzare a 2 con lock per caso (già presente) e un tetto CPU per job |
| E9 | `components/layout/Sidebar.tsx:33` | `workspaceNavigation` duplica i `STEPS` di `ProjectLayout` | una sola lista condivisa |
| E10 | `tailwind.config.js:85-86` | dichiara `Inter`/`JetBrains Mono` che nessun file carica: si usa il fallback di sistema | caricare i font in locale, o togliere i nomi dichiarati |

## F. Piano di lavoro, in ordine di esecuzione

Regola: A e B prima di C; C prima di D. Ogni voce è chiusa solo con i test indicati.

### Fase A — Sblocco primo giro (1,5 giorni) → atteso 84%

| # | Task | File | Test di accettazione |
|---|---|---|---|
| A1 | `availablePatches(mesh, stl)` e `defaultBoundaryConditions` | `frontend/src/lib/availablePatches.ts` (nuovo) | vitest: blockMesh → 3 patch; snappy/cfMesh → + stem STL |
| A2 | Default applicati all'idratazione di un progetto nuovo | `wizardStore.ts:94`, `useProjectPersistence.ts` | vitest: `hydrate(null)` produce `inlet`/`outlet`/`walls` |
| A3 | Errore esplicito su lista BC vuota + banner in pagina | `configMapping.ts`, `BoundaryConditionsPage.tsx` | vitest: `buildCaseConfig` con `[]` lancia; pytest: `0/U` contiene `inlet` |
| A4 | Preset filtrati dalle patch reali, con motivo | `BCPresets.tsx` | vitest: ogni preset applicato passa `buildCaseConfig` per blockMesh e snappy |
| A5 | Campo «Patch» come select quando la mesh esiste | `BCEditDialog.tsx` | vitest: nessun testo libero con mesh pronta |
| A6 | `formatApiError` per stringa, lista e corpo vuoto | `api/client.ts`, `MeshPage.tsx`, `RunsPage.tsx` | vitest: 3 casi, incluso `[{loc,msg}]` |
| A7 | Endpoint patch disponibili (fonte unica) | `cases.py` | pytest: 200 con `inlet,outlet,walls`; 404 caso assente |

**Definition of Done:** progetto nuovo → Mesh → Simulazione senza aprire la pagina BC; un preset applicato
salva senza 422; un 422 si legge in italiano.

### Fase B — Flusso, robustezza e coerenza (3 giorni) → atteso 87%

| # | Task | File | Test |
|---|---|---|---|
| B1 | `PATCH /api/cases/{id}` (`name`, `description`) + rinomina inline | `cases.py`, `models.py`, `ProjectLayout.tsx` | pytest 200/409/404; vitest sul breadcrumb |
| B2 | Paginazione Dashboard + «N di M» | `Dashboard.tsx`, `api/projects.ts` | vitest: cambio pagina conservato nel reload |
| B3 | Stato passi reale; `files` informativo | `ProjectLayout.tsx:82-90` | vitest: solver di default → `physics: todo` |
| B4 | `ErrorBoundary` con «Ricarica» | `App.tsx` (nuovo componente) | vitest: figlio che lancia → messaggio, shell viva |
| B5 | Validazione di `config.json` al salvataggio | `files.py` | pytest: config invalida → 422, file non scritto |
| B6 | Token `--ok-strong` per testo su fondo chiaro | `globals.css`, `GeometryAnalysis.tsx`, `RunMonitoring.tsx` | controllo contrasto ≥ 4,5:1 |
| B7 | Template progetto: config iniziale reale, o rimozione della scelta | `CreateProjectModal.tsx`, `cases.py` | pytest: template salvato e applicato |
| B8 | Rimozione SSE morto | `jobs.py:540`, `docs/*/API.md` | grep: nessun riferimento |

### Fase C — Output CFD utilizzabili (4 giorni) → atteso 90%

| # | Task | File | Test |
|---|---|---|---|
| C1 | Pannello «Function objects»: forces (patch, CofR, rho) e probes | nuova `FunctionObjectsCard.tsx`, `configMapping.ts` | vitest: il dict contiene le patch scelte |
| C2 | Endpoint forze + grafico Cd/Cl/Cm nel tempo | `results.py`, `case_series.py`, `ResultsPage.tsx` | pytest su `forces.dat` di esempio; vitest sul grafico |
| C3 | k/omega derivati da U, I e L | `configMapping.ts`, `PhysicsPage.tsx`, `aeroEstimates.ts` | vitest: U 10→30 m/s cambia k e omega |
| C4 | Log viewer: scelta file, ricerca, download | `LogConsole.tsx`, `jobs.py` (endpoint già presente) | vitest: selezione e filtro |

### Fase D — Geometria e meshing (2 settimane) → atteso 94%

| # | Task | File | Test |
|---|---|---|---|
| D1 | cfMesh nell'immagine (clone + `Allwmake`, `PATH`) e `FileNotFoundError` leggibile | `worker/Dockerfile`, `worker/tasks.py` | build Docker; job cfMesh su STL demo → `checkMesh` > 0 celle |
| D2 | Patch per faccia (`inlet`, `outlet`, `walls`, `front`, `back`) | `foam_templates/dicts.py`, `models.py` | pytest: dict con 5 patch; caso 2D con `empty` completo |
| D3 | Named selections dalla vista 3D → `regions{}` snappy | viewport, `dicts.py`, `models.py` | pytest sul dict; test UI di selezione |
| D4 | Allineare UI e mesh: nascondere o abilitare `empty`/`wedge`/`symmetry` | `BCEditDialog.tsx` | vitest: opzioni coerenti con le patch |

### Fase E — Prestazioni (2–3 giorni) → atteso 96%

E1–E10 della §E, con misure prima/dopo: round trip Redis per `list_runs`, tempo di `list_files` su un caso
con 5.000 file, RAM della cache risultati, dimensione dello zip.

### Fase F — Verifica reale (1 settimana + hardware) → atteso 97–98%

1. Job `openfoam-integration` verde su `main` con link al run.
2. `docker compose build worker` verde e job cfMesh reale.
3. Playwright in CI sui tre flussi (crea progetto, carica STL, avvia mesh).
4. Benchmark GPU con numeri misurati, non la stima «500–800%».
5. Aggiornamento di `docs/*/API.md` e di questa roadmap con i numeri.

## G. Copertura dei test — dove manca davvero

* **Frontend 25,6%**: `src/api/` 0%, `src/features/` 0%, `authStore.ts` 0%. Zero test su `BCPresets`,
  `BCEditDialog`, `MeshPage`, `SettingsPage`, `ProjectLayout`. I tre P0 non sarebbero emersi dalla suite.
* **Backend 89%**: nessun test asserisce il **contenuto** di `0/U` rispetto alle BC attese (si verifica che il
  file si parsi, non che contenga `inlet`). `main.py` 76%.
* **Nessuna soglia** di copertura in CI; **nessun** test end-to-end eseguito in CI.

## H. Documentazione da allineare

1. `docs/*/API.md`: aggiungere `/api/auth/{mode,login,logout,session}`, `PATCH /cases/{id}`; segnalare SSE
   come compatibilità e la WebSocket come percorso supportato.
2. `docs/*/README.md`: dire che i template del progetto oggi cambiano solo il solver (finché B7 non è chiuso).
3. `README.md`: il limite cfMesh è descritto; aggiungere che senza il binario il job si ferma al passo
   `cartesianMesh` con un errore non ancora tradotto in messaggio chiaro.

## I. Cosa non ho potuto verificare

* Resa in browser di login, selettore cfMesh, stime aero, contrasto e tastiera.
* Build delle immagini Docker (Docker non disponibile) e job cfMesh reale.
* Run OpenFOAM vera qui: nessun `blockMesh`/`simpleFoam` installato; i test di integrazione sono saltati.
* Speed-up GPU: nessun host con GPU.

## J. Traiettoria delle percentuali

| Dopo | Complessivo | Prodotto (utente nuovo) |
|---|---|---|
| oggi | **79%** | ~66% |
| A | **84%** | ~78% |
| B | **87%** | ~83% |
| C | **90%** | ~87% |
| D | **94%** | ~91% |
| E | **96%** | ~93% |
| F | **97–98%** | ~95% |

Le percentuali sono una stima pesata, non un conteggio. Il numero che conta è che i tre P0 sono
riproducibili con uno script e che oggi **nessun test** li copre.

## Stato dopo il 3° ciclo (2026-12-13)

### Chiuso in questo ciclo

| Voce | Cosa c'è ora | File |
|---|---|---|
| C1/C2 forze | Endpoint `GET /jobs/case/{id}/forces` con Cd/Cl/Cm nel tempo, centro di pressione `(F × M)/\|F\|²` e momento residuo (bilanciamento). Pannello «Forze e coefficienti» nelle pagine Simulazione **e Risultati**, con V, A, ρ e corda modificabili. | `backend/app/case_series.py`, `backend/app/routers/jobs.py`, `frontend/src/features/simulation/ForcesCard.tsx`, `frontend/src/components/charts/ForcesChart.tsx` |
| C4 log | Viewer dei log: scelta del file, ultime N righe, ricerca nel testo (fatta dal server sulla coda) e download del file intero. | `frontend/src/components/panels/LogViewer.tsx`, `backend/app/routers/jobs.py` |
| D2/D4 patch | Caso 2D: `blockMeshDict` genera i patch `front`/`back` di tipo `empty`, le BC mancanti vengono aggiunte in automatico, i tipi `empty`/`wedge` ora arrivano a **tutti** i campi (U, p, T, k, omega, nut, alphat). | `backend/app/foam_templates/dicts.py`, `backend/app/foam_templates/fields.py`, `frontend/src/lib/configMapping.ts`, `frontend/src/lib/availablePatches.ts` |
| D3 selezioni | Selezioni con nome nel viewport 3D: rinomina, eliminazione e invio diretto alle sonde. | `frontend/src/stores/viewportStore.ts`, `frontend/src/features/geometry/NamedSelectionsCard.tsx` |
| E1/E2 velocità | `list_runs` legge gli stati Celery con una sola pipeline Redis (prima fino a 50 round trip); i residui si parsano dalla coda del log (limite 2 MB backend, 4 MB worker) e non più dal file intero. | `backend/app/routers/jobs.py`, `backend/app/logs.py`, `backend/app/residuals.py`, `worker/tasks.py` |
| Soglie | Copertura sotto soglia = CI rossa: backend 80% (misurato 86%), worker 85% (misurato 90%), frontend statements 89 / branches 80 / functions 88 / lines 91 (misurati 91,3 / 82,3 / 89,7 / 92,8). | `.github/workflows/ci.yml`, `Makefile`, `frontend/vite.config.ts` |
| Test frontend | `src/api/` dal 0% al 99%; tutti i file che erano a 0% ora hanno test (mesh, fisica, BC, geometria, file, login, simulazione, risultati, creazione progetto, layout, viewport 3D, router `App` e bootstrap `main`). Copertura totale dal 26,5% al 91,3% di istruzioni (40 file, 279 test). `src/types/` è fuori dal report: solo tipi, nessun codice da eseguire. | `frontend/src/__tests__/` |
| 2D coerente | `dimension = "2d"` accettata solo con `blockMesh`: con snappyHexMesh e cfMesh la config viene rifiutata (422) con un messaggio chiaro, invece di far fallire il solver. Il wizard riporta la dimensione a 3D quando si cambia mesher. | `backend/app/models.py`, `frontend/src/lib/configMapping.ts`, `frontend/src/features/mesh/MeshSettingsForm.tsx` |
| Verifica reale | `scripts/real_machine_check.py` + `make check-real`: 14 controlli via HTTP su stack vero (login, caso, config, upload STL, meshing, checkMesh, solver, residui, Cd/Cl/Cm, log con ricerca, download archivio) e rapporto in `reports/` con i log dei container quando qualcosa fallisce. | `scripts/real_machine_check.py` |

### Resta aperto

* Mesh a cuneo vera per il tipo `wedge`: il tipo arriva ai dict, ma la mesh assialsimmetrica non è generata.
* Benchmark GPU con numeri misurati; resa in browser di login, selettore mesher, forze e selezioni mai vista.
* ~~Copertura frontend al 41,7%~~ **Chiuso il 2026-12-14:** 94,8% di istruzioni, 42 file, 320 test (vedi «4° ciclo» in fondo).

### Percentuali aggiornate (stima)

| Dopo | Complessivo | Prodotto (utente nuovo) |
|---|---|---|
| questo ciclo | **94%** | ~90% |
| 3° ciclo, rifiniture (2D solo blockMesh, forze in Risultati) | **95%** | ~91% |

Il 6% che manca non è codice di prodotto: è la verifica su macchina vera (Docker, OpenFOAM, GPU) e la
resa della UI, che solo l'utente può fare. `make check-real` esiste per rendere quel giro ripetibile.

---

# Audit completo — 2026-12-14 (4° ciclo, su `main` @ `7c23afb`)

Quarto audit: codice, architettura, UI e UX. Questo è lo stato reale oggi; le sezioni sopra restano
come registro delle decisioni. Le percentuali scendono da 95% a 90% non perché sia stato rotto
qualcosa, ma perché questo ciclo conta come «fatto» solo ciò che è verificato, non ciò che è scritto.

## A. Misure eseguite oggi (non stime)

| Controllo | Comando | Esito |
|---|---|---|
| Typecheck frontend | `npx tsc --noEmit` | ✅ 0 errori |
| Lint frontend | `npx eslint . --ext ts,tsx` | ✅ **0 errori, 0 warning** (il warning `exhaustive-deps` di `LogViewer.tsx:34` è chiuso) |
| Test frontend | `npx vitest run` | ✅ **42 file, 320 test** |
| Copertura frontend | `npx vitest run --coverage` | ✅ **94,75 / 85,81 / 93,36 / 95,52** (statements/branches/functions/lines), soglie 93/84/92/94 |
| Build frontend | `npx vite build` | ✅ 2,39 s; chunk `index` 414,77 kB (gzip 135), `charts` 541,94 (183), `react-three` 946,29 (252), `three` 49,18 (15) |
| Test backend | `pytest backend` | ⚠️ **non eseguito**: in questa VM non c'è `python` |
| Test worker | `pytest worker` | ⚠️ **non eseguito**: mancano `python` e `xvfb-run` |
| UI in browser | browser sulla porta 3003 | ✅ viste Dashboard e Impostazioni, tema chiaro e scuro; backend assente (`/api/auth/session` e `/api/cases/` → 502) |

File frontend portati a copertura piena in questo ciclo:

| File | Prima | Dopo |
|---|---|---|
| `ProjectCard.tsx` | 34,3% stmt / 18,8% fn | **100 / 100** |
| `useToast.tsx` | 61,9% stmt | **100 / 100 / 100 / 100** |
| `useCaseEvents.ts` | 67,3% stmt / 33,3% branch | **98,2 / 84,8 / 91,7 / 100** |
| `configMapping.ts` | 75,4% stmt / 69,2% fn | **100 / 92,8 / 100 / 100** |

## B. Percentuale di completamento (pesata sul valore per l'utente)

| Area | Peso | 2026-12-12 | **Oggi** | Perché |
|---|---|---|---|---|
| Motore dizionari + validazione | 15% | 95% | **96%** | Tipizzato, riletto con foamlib, finali di campo completi (2D `empty`), `config.json` validato anche dall'editor. Manca solo la migrazione totale a foamlib (§1.1), bloccata dalla libreria. |
| Pipeline meshing | 15% | 78% | **90%** | cfMesh ora è compilato nel `worker/Dockerfile` (prima no); 2D con `front`/`back`; raffinamento per box. Mancano: raffinamento per regione da selezione 3D, mesh `wedge` vera, e **nessuna build Docker/run reale eseguita qui**. |
| Esecuzione solver | 10% | 87% | **88%** | Lock Redis, cancel cooperativo, timeout per passo, MPI. Un solo job per worker (`--concurrency=1`); GPU generata ma mai misurata. |
| Risultati / post-processing | 10% | 82% | **90%** | Forze Cd/Cl/Cm con centro di pressione, sonde, log con ricerca, export CSV, selezioni nominate. Mancano confronto tra run e report esportabile. |
| API e sicurezza | 10% | 92% | **93%** | `PATCH /cases/{id}`, `/cases/{id}/patches`, validazione di `config.json`, lock per caso. Un solo account; `API_KEY` finisce nel bundle build-time. |
| UI (componenti, coerenza) | 10% | 68% | **85%** | Tutte le pagine hanno test; error boundary, impostazioni, contrasto migliorato. Restano difetti reali elencati in §D (stato di errore assente, nomi accessibili mancanti, `window.confirm`). |
| UX / flusso utente | 15% | 58% | **86%** | P0 chiusi (BC predefinite, preset filtrati, errori 422 leggibili). Restano: template decorativi, nessun confronto run, errori di rete ambigui. |
| Design system / palette §0 | 5% | 72% | **90%** | Palette applicata, font ora `ui-sans-serif`/`ui-monospace` (nessun font mai caricato). Contrasto non rimisurato con axe in questo ciclo. |
| Test e CI | 5% | 80% | **94%** | Frontend 94,8% con soglie in CI; backend/worker con soglie. Playwright esiste ma **non è in CI**. |
| Documentazione | 3% | 81% | **88%** | `docs/*/API.md` cita auth, PATCH, `/patches`, WebSocket e forze; README descrive cfMesh. Le sezioni 1–5 di questo file erano rimaste indietro (corrette oggi in due punti). |
| Operazioni / deploy | 2% | 82% | **86%** | Compose, healthcheck, limiti di memoria, guardia sulla coda Celery. Mancano: pulizia automatica dei casi e più di un job in parallelo. |

**Stato complessivo: 90%** (media pesata 8996/100).

Tre letture, tutte vere:

* **Motore** (dizionari, meshing, solver, API): **~95%**.
* **Piattaforma usabile da un utente esperto**: **~94%**.
* **Prodotto pronto per un utente nuovo**: **~85%**, perché il primo errore di rete non viene spiegato
  e le scelte «template» non fanno quello che promettono.

Il calo da 95% a 90% è di metodo: prima contavano come fatti anche le voci «codice scritto, mai
eseguito». Oggi cfMesh nel Dockerfile, forze, log e patch 2D sono davvero nel codice, ma Docker,
OpenFOAM e GPU restano non verificati in questa VM.

## C. Cosa manca (funzioni non presenti)

1. **I template del progetto sono decorativi.** `CreateProjectModal.tsx` manda `template`, il backend lo
   salva in `case.json` (`cases.py:63`), ma `backend/app/foam_templates/` non lo legge mai: cambiare da
   «Scambio Termico» a «Aerodinamica Esterna» cambia **solo il solver**. Un utente che sceglie «Scambio
   Termico» non riceve né BC né mesh coerenti.
2. **Nessun confronto tra run.** Lo storico c'è, ma non si sovrappongono residui o forze di due run.
3. **Nessun report esportabile.** Esistono CSV di forze/residui e lo ZIP del caso; manca un PDF/immagine
   con mesh, BC e risultati.
4. **Nessuna pulizia automatica dei casi.** `MAX_CASES` blocca la creazione (`cases.py:57`), ma nessun job
   cancella i casi vecchi: a 100 casi l'utente non crea più nulla.
5. **Multiutente e ruoli.** Un solo account (`AUTH_USERNAME`/`AUTH_PASSWORD`); nessun caso per utente,
   nessuna condivisione. `API_KEY` resta build-time nel bundle JS.
6. **Interfaccia solo in italiano.** La documentazione è bilingue, la UI no.
7. **Raffinamento per regione dalla vista 3D.** Le selezioni nominate rinominano, eliminano e alimentano
   le sonde, ma non generano `refinementRegions`/`refinement_boxes` da sole.
8. **Modelli LES/DES** bloccati con un messaggio onesto; **mesh `wedge`** non generata (il tipo arriva ai
   campi, la mesh assialsimmetrica no).
9. **GPU non misurata.** `GKOCG` è generato, ma nessuno speed-up è stato misurato.
10. **Verifica su macchina vera.** Build Docker, job cfMesh reale, run OpenFOAM e GPU: tutto ancora da fare.

## D. Cosa è incompleto (difetti verificati leggendo il codice o guardando la UI)

### P1 — l'utente riceve un'informazione sbagliata

* **D1 · La Dashboard dice «Nessun progetto» quando il server è spento.** Con `/api/cases/` a 502 la
  schermata mostra l'EmptyState «Crea il tuo primo progetto»: sembra che i progetti siano spariti.
  `Dashboard.tsx` usa solo `isLoading` e `projects.length === 0`, non `isError`. Verificato in browser.
  Fix: ramo `isError` con messaggio e pulsante «Riprova» (`refetch`).
* **D2 · La rinomina del progetto può fallire in silenzio.** `ProjectLayout.tsx:113` fa
  `catch { /* ignore */ }`: se `PATCH /cases/{id}` risponde 409 (job in corso) o 500, il nome torna
  vecchio al reload senza spiegazione. Fix: toast d'errore con `formatApiError`.
* **D3 · La pagina File scarica l'elenco intero e filtra nel browser.** `FilesPage.tsx:31` chiama
  `filesApi.list(projectId)` senza `exclude`/`prefix`, mentre `files.py:44` li supporta. Su un caso con
  migliaia di file VTK il browser riceve tutto e scarta dopo.
* **D4 · Impostazioni con errori lenti e senza «Riprova».** Il ramo d'errore esiste, ma arriva dopo i
  retry di default; in browser si vede «Lettura dello stato…» a lungo. Fix: `retry: 1` e pulsante.

### P2 — accessibilità e coerenza

* **D5 · Pulsanti con sola icona senza nome accessibile.** In Dashboard i due bottoni griglia/lista
  (`Dashboard.tsx:110-125`) e il collapse della sidebar (`Sidebar.tsx`) non hanno `aria-label`/`title`:
  lo snapshot di accessibilità li legge come «button» senza nome. Verificato in browser.
* **D6 · I toast non vengono annunciati.** `useToast.tsx` disegna il contenitore senza `role="status"`
  né `aria-live="polite"`: chi usa uno screen reader non sente «Progetto duplicato».
* **D7 · `window.confirm` nativo** in `ProjectCard.tsx` (elimina) e `FilesPage.tsx` (modifiche non
  salvate): non è stilizzato, non è coerente con i Dialog del progetto e non è controllabile.
* **D8 · Layout non reattivo al resize.** `ProjectLayout.tsx` legge `window.innerWidth` nel render per la
  larghezza del pannello proprietà, senza listener: dopo un resize la larghezza resta quella di prima.

### P3 — copertura e verifiche

* **D9 · File ancora sotto il 90%** (misurati): `BoundaryConditionsPage.tsx` 70,6% stmt / 42,9% fn,
  `PhysicsWizard.tsx` 77,8%, `MeshSettingsForm.tsx` 85,3%, `Dashboard.tsx` 81,4%,
  `availablePatches.ts` 86,2%, `GLTFModel.tsx` (58,3% branch), `RunsPage.tsx` 88%,
  `BCEditDialog.tsx` 92,1%.
* **D10 · Playwright non è in CI.** `frontend/e2e/smoke.spec.ts` esiste e non gira su nessun job.
* **D11 · Contrasto non rimisurato.** Il token `text-ok` chiaro su fondo chiaro era un problema noto;
  oggi i punti visti (LogViewer su `bg-viewport`, sidebar scura) sono a posto, ma manca una verifica axe.

## E. Cosa è inefficiente (misurato o evidente)

| # | Dove | Problema | Rimedio |
|---|---|---|---|
| E1 | build frontend | `react-three` **946 kB** (gzip 252) e `charts` **542 kB** (gzip 183) restano sopra i 500 kB | valutare `three-stdlib`/import mirati di drei, oppure alzare `chunkSizeWarningLimit` con una nota; misure prima/dopo |
| E2 | `FilesPage.tsx:31` | elenco file intero trasferito e filtrato nel browser (§D3) | passare `exclude=VTK,processor0,...` e `prefix` alle chiamate reali |
| E3 | `files.py:239` | `download-all` costruisce lo ZIP completo in `/tmp` e poi lo serve | `StreamingResponse` con `zipfile` in streaming; oggi almeno le cartelle pesanti sono escluse |
| E4 | `docker-compose.yml` worker | `--concurrency=1`: due casi indipendenti si accodano con CPU libere | alzare a 2 con il lock per caso già presente e un tetto CPU per job |
| E5 | `ProjectLayout.tsx:60` | polling delle run ogni 3 s fisso, anche a scheda nascosta | fermare il polling con `document.hidden` o portarlo a 10 s quando nessuna run è attiva |
| E6 | `SettingsPage.tsx:23` | `/api/health` ogni 30 s per sempre, anche su una pagina che l'utente guarda una volta | `refetchInterval` solo se la scheda è visibile |
| E7 | `backend/app/routers/cases.py:100` | `list_cases` legge ogni `case.json` a ogni pagina (nessun indice) | accettabile fino a `MAX_CASES=100`; se il limite sale, serve un indice |

## F. Piano di lavoro, in ordine di esecuzione

Ogni voce è chiusa solo con il test indicato. Le fasi 1–2 sono brevi e chiudono i difetti visti in
browser; la 3 misura le prestazioni; la 4 aggiunge le funzioni mancanti; la 5 richiede hardware.

### Fase 1 — Errori veri in UI (0,5 giorni) → atteso 91%

| # | Task | File | Test di accettazione |
|---|---|---|---|
| 1.1 | Ramo `isError` con «Riprova» su Dashboard | `Dashboard.tsx` | vitest: query in errore → messaggio, non «Nessun progetto» |
| 1.2 | Rinomina con toast d'errore | `ProjectLayout.tsx` | vitest: `update` che rifiuta → toast visibile, nome invariato |
| 1.3 | Impostazioni: `retry: 1` + «Riprova» | `SettingsPage.tsx` | vitest: errore → messaggio e pulsante che richiama `refetch` |
| 1.4 | Errore esplicito anche su Progetti/Risultati/File | `RunsPage.tsx`, `ResultsPage.tsx`, `FilesPage.tsx` | vitest: 500 → messaggio d'errore |

### Fase 2 — Accessibilità e coerenza (1 giorno) → atteso 92%

| # | Task | File | Test |
|---|---|---|---|
| 2.1 | `aria-label` sui bottoni icona (griglia/lista, collapse) | `Dashboard.tsx`, `Sidebar.tsx` | snapshot di accessibilità: ogni button ha un nome |
| 2.2 | Toast annunciati: `role="status"`, `aria-live="polite"` | `useToast.tsx` | vitest: il contenitore ha il ruolo |
| 2.3 | Sostituire `window.confirm` con il `Dialog` del progetto per elimina/scarta modifiche | `ProjectCard.tsx`, `FilesPage.tsx` | vitest: conferma e annulla dal Dialog |
| 2.4 | Larghezza pannello reattiva al resize | `ProjectLayout.tsx` | vitest: `resize` aggiorna il valore |
| 2.5 | Controllo contrasto con axe sulle pagine principali | — | nessun errore `color-contrast` |

### Fase 3 — Prestazioni misurate (1–2 giorni) → atteso 93%

| # | Task | File | Test |
|---|---|---|---|
| 3.1 | `exclude`/`prefix` reali nella pagina File e paginazione dell'elenco | `FilesPage.tsx`, `api/files.ts` | pytest: `exclude=VTK` non restituisce VTK; vitest: la richiesta contiene il parametro |
| 3.2 | `download-all` in streaming | `files.py` | pytest: lo ZIP è valido e nessun file temporaneo resta |
| 3.3 | Bundle sotto 500 kB per chunk (o soglia motivata) | `vite.config.ts`, import di `three`/`drei` | misura prima/dopo nel CHANGELOG |
| 3.4 | Polling che si ferma a scheda nascosta | `ProjectLayout.tsx`, `SettingsPage.tsx` | vitest con `document.hidden` |
| 3.5 | Worker a 2 job con lock per caso | `docker-compose.yml` | nessun test automatico: prova su macchina vera |

### Fase 4 — Funzioni mancanti (1–2 settimane) → atteso 96%

| # | Task | File | Test |
|---|---|---|---|
| 4.1 | Template reali: config iniziale per template (BC, mesh, run) o rimozione della scelta | `CreateProjectModal.tsx`, `cases.py`, `foam_templates/` | pytest: caso creato con `heat_transfer` ha solver e BC termiche |
| 4.2 | Confronto tra due run (residui e forze sovrapposti) | `resultsStore.ts`, `ResultsPage.tsx`, `jobs.py` | vitest sul grafico; pytest sul payload |
| 4.3 | Report esportabile (immagine/PDF con mesh, BC, Cd/Cl) | `ResultsExport.tsx`, backend | test sul file prodotto |
| 4.4 | Pulizia automatica dei casi vecchi (job programmato o all'avvio) | `cases.py`, worker | pytest: caso oltre TTL rimosso, caso in uso no |
| 4.5 | Raffinamento per regione da selezione 3D | viewport, `dicts.py`, `models.py` | pytest sul dict; test UI di selezione |
| 4.6 | i18n della UI (IT/EN) | `src/i18n/`, tutte le pagine | test che nessuna stringa resti fuori |

### Fase 5 — Verifica reale (1 settimana + hardware) → atteso 98–99%

1. `docker compose build` verde su `main` e **job cfMesh reale** su STL demo con `checkMesh` > 0 celle.
2. `make check-real` eseguito su una macchina con OpenFOAM: 14 controlli verdi, report in `reports/`.
3. Benchmark GPU con numeri misurati (non la stima «500–800%»).
4. Playwright in CI sui tre flussi: crea progetto, carica STL, avvia mesh.
5. Aggiornare `docs/*/API.md` e questo file con i numeri ottenuti.

## G. Cosa non ho potuto verificare in questo ciclo

* Test backend e worker: in questa VM non c'è `python` (né `xvfb-run`), quindi i numeri restano quelli
  dell'ultimo ciclo verde (`backend 249 passati, 5 saltati`; `worker 102 passati, 1 saltato`).
* Build Docker, cfMesh compilato, run OpenFOAM e speed-up GPU: nessun Docker né GPU qui.
* Pagine dentro un progetto (geometria, mesh, fisica, BC, run, risultati): servono dati del backend, che
  qui non è avviato (`/api/auth/session` e `/api/cases/` rispondono 502).
* Contrasto e navigazione da tastiera: non rimisurati con axe.

## H. Traiettoria delle percentuali

| Dopo | Complessivo | Prodotto (utente nuovo) |
|---|---|---|
| oggi | **90%** | ~85% |
| Fase 1 | **91%** | ~87% |
| Fase 2 | **92%** | ~89% |
| Fase 3 | **93%** | ~90% |
| Fase 4 | **96%** | ~94% |
| Fase 5 | **98–99%** | ~96% |

Le percentuali sono una stima pesata, non un conteggio. Il numero che conta oggi è: **0 errori di
lint, 320 test frontend verdi, copertura 94,8%**, e tre difetti visti in browser che l'utente nota al
primo minuto (D1, D4, D5).

# Correzioni — 2026-12-15 (5° ciclo: Fasi 1 e 2 chiuse)

Questo ciclo chiude **Fase 1 (errori veri in UI)** e **Fase 2 (accessibilità e coerenza)** del 4° audit
e aggiunge quello che mancava nei punti visti in browser. Nessuna funzione nuova del §C: quelle sono
ancora aperte.

## A. Misure eseguite oggi

| Controllo | Comando | Esito |
|---|---|---|
| Typecheck frontend | `npx tsc --noEmit` | ✅ 0 errori |
| Lint frontend | `npx eslint . --ext ts,tsx` | ✅ 0 errori, 0 warning |
| Test frontend | `npx vitest run` | ✅ **42 file, 330 test** (erano 320) |
| Copertura frontend | `npx vitest run --coverage` | ✅ **94,65 / 85,57 / 93,11 / 95,43**, soglie 93/84/92/94 |
| Build frontend | `npx vite build` | ✅ 2,69 s, chunk invariati |
| UI in browser | porta 3003 | ✅ Dashboard e Impostazioni mostrate in tema scuro; il 502 del backend ora produce un messaggio italiano con «Riprova» |
| Test backend/worker | `pytest` | ⚠️ non eseguiti: manca `python` in questa VM |

La copertura scende di 0,1 punti (94,75 → 94,65) perché sono aumentati i rami, non perché sia stato
tolto un test: i test passano da 320 a 330.

## B. Cosa è stato chiuso

| Difetto | Fix | Test |
|---|---|---|
| D1 Dashboard «Nessun progetto» con 502 | ramo `isError` → «Impossibile caricare i progetti», motivo e «Riprova» (`refetch`) | `Dashboard.test.tsx`: errore distinto dal vuoto + Riprova ricarica; **visto in browser** |
| D2 rinomina silenziosa | toast «Rinomina non riuscita» con `formatApiError`, e invalidazione di `project`/`projects` quando riesce | `Layout.test.tsx`: `update` rifiutata → toast con il motivo |
| D3 pagina File scaricava tutto | `filesApi.list(id, '', 'VTK,processor')`: le cartelle pesanti le scarta il backend (`exclude` già supportato in `files.py`) | `FilesPage.test.tsx`: la chiamata contiene `VTK,processor` |
| D4 Impostazioni senza «Riprova» | `retry: 1`, messaggio con motivo e pulsante «Riprova»; `refetchInterval` spento a scheda nascosta | `SettingsPage.test.tsx`: errore (con timeout 3 s) e Riprova che ricarica |
| D5 pulsanti icona senza nome | `aria-label`, `aria-pressed` e `title` su griglia/elenco in Dashboard; `aria-label`, `aria-expanded` e `title` sul collapse della sidebar | snapshot di accessibilità in browser: i bottoni hanno un nome |
| D6 toast non annunciati | contenitore `role="status"` + `aria-live="polite"`, X con `aria-label` | `useToast.test.tsx`: ruolo, `aria-live`, nome della X |
| D7 `window.confirm` | nuovo `ConfirmDialog` (`role="alertdialog"`, Esc, Annulla) al posto di `window.confirm` in `ProjectCard`, `FilesPage` e anche `RunsTable` | `ProjectCard`, `FilesPage`, `RunsTable`: conferma e annulla dal dialogo |
| D8 pannello non reattivo al resize | stato `viewportWidth` con listener `resize` al posto di `window.innerWidth` nel render | `Layout.test.tsx`: dopo `resize` la larghezza cambia |
| (nuovo) errori axios in inglese | `formatApiError` traduce lo status: «Errore del server (502)» | `apiClient.test.ts`: 502 → messaggio italiano |

## C. Cosa manca ancora (nessuna novità: resta il §C del 4° audit)

1. Template del progetto decorativi (cambiano solo il solver).
2. Nessun confronto tra due run.
3. Nessun report esportabile (PDF/immagine).
4. Nessuna pulizia automatica dei casi vecchi.
5. Un solo account, nessun ruolo, `API_KEY` build-time nel bundle.
6. Interfaccia solo in italiano.
7. Raffinamento per regione dalla vista 3D.
8. LES/DES bloccati con un messaggio onesto; mesh `wedge` non generata.
9. GPU non misurata.
10. Build Docker, cfMesh reale, OpenFOAM e GPU mai eseguiti qui.

## D. Cosa è ancora incompleto

* **P3 · D9**: file sotto il 90% — `BoundaryConditionsPage.tsx` 70,6% stmt, `PhysicsWizard.tsx` 77,8%,
  `MeshSettingsForm.tsx` 85,3%, `Dashboard.tsx` (nuovo ramo d'errore coperto, il resto no),
  `availablePatches.ts` 86,2%, `GLTFModel.tsx` (rami), `RunsPage.tsx` 88%, `BCEditDialog.tsx` 92,1%.
* **P3 · D10**: Playwright esiste in `frontend/e2e/` e non gira in CI.
* **P3 · D11**: contrasto non rimisurato con axe; i punti visti oggi a schermo (testo d'errore in
  Dashboard e Impostazioni, toast) sono leggibili in tema scuro, ma non è una misura.
* Il `ConfirmDialog` non sposta il focus nel dialogo alla chiusura (torna al body): da verificare da
  tastiera su una pagina vera, non in jsdom.

## E. Cosa è ancora inefficiente (invariato dal 4° audit)

E1 chunk `react-three` 946 kB e `charts` 542 kB · E2 chiuso per la pagina File (vedi D3), resta la
paginazione dell'elenco · E3 `download-all` costruisce lo ZIP in `/tmp` · E4 worker
`--concurrency=1` · E5 polling run ogni 3 s senza guardare `document.hidden` · E6 chiuso a metà
(`refetchInterval` spento a scheda nascosta, manca la sospensione del polling run) · E7
`list_cases` legge ogni `case.json`.

## F. Percentuale aggiornata

| Area | Peso | 4° ciclo | **Oggi** | Perché |
|---|---|---|---|---|
| Motore dizionari + validazione | 15% | 96% | **96%** | invariato |
| Pipeline meshing | 15% | 90% | **90%** | invariato (cfMesh mai eseguito qui) |
| Esecuzione solver | 10% | 88% | **88%** | invariato |
| Risultati / post-processing | 10% | 90% | **90%** | invariato |
| API e sicurezza | 10% | 93% | **93%** | invariato |
| UI (componenti, coerenza) | 10% | 85% | **93%** | D1–D8 chiusi e verificati: errori veri, nomi accessibili, toast annunciati, conferme coerenti |
| UX / flusso utente | 15% | 86% | **89%** | il primo errore di rete ora si spiega e si ritenta; restano template decorativi e confronto run |
| Design system / palette §0 | 5% | 90% | **92%** | errori e conferme usano gli stessi token e lo stesso Dialog |
| Test e CI | 5% | 94% | **94%** | 330 test, copertura 94,7%, soglie invariate |
| Documentazione | 3% | 88% | **89%** | questo ciclo documentato in `CHANGELOG.md` |
| Operazioni / deploy | 2% | 86% | **86%** | invariato |

**Stato complessivo: 92%** (era 90%). Letture: **motore ~95%**, **utente esperto ~95%**,
**utente nuovo ~89%**.

Le fasi che restano, in ordine: **Fase 3** (prestazioni misurate: `exclude` + paginazione, ZIP in
streaming, chunk sotto 500 kB, polling a scheda nascosta), **Fase 4** (template reali, confronto run,
report, pulizia casi, raffinamento 3D, i18n), **Fase 5** (Docker, cfMesh, OpenFOAM e GPU su una
macchina vera). Il prossimo ciclo misura i bundle prima e dopo, non solo la copertura.

# Correzioni — 2026-12-15 (6° ciclo: Fase 3 chiusa)

Questo ciclo chiude **Fase 3 (prestazioni misurate)** del 4° audit. Le funzioni del §C (Fase 4)
restano aperte come prima.

## A. Misure eseguite oggi

| Controllo | Comando | Esito |
|---|---|---|
| Typecheck frontend | `npx tsc --noEmit` | ✅ 0 errori |
| Lint frontend | `npx eslint . --ext ts,tsx` | ✅ 0 errori, 0 warning |
| Test frontend | `npx vitest run` | ✅ **43 file, 334 test** (erano 42 e 330) |
| Copertura frontend | `npx vitest run --coverage` | ✅ **94,67 / 85,68 / 93,14 / 95,45**, soglie 93/84/92/94 |
| Build frontend | `npx vite build` | ✅ nessun avviso di chunk oltre 500 kB; prima/dopo in §B |
| Test backend | `pytest` (venv locale) | ✅ **257 passati, 5 saltati** (erano 249 e 5), 23,3 s |
| Test worker | `pytest worker/tests` | ⚠️ non eseguiti: dipendenze worker non installate qui |
| Docker / worker a 2 job | — | ⚠️ non provato su macchina vera (nessun Docker qui) |
| UI in browser | — | ⚠️ pagina File non raggiungibile: backend assente (502 su `/api/auth/session`) |

La copertura sale di poco (94,65 → 94,67 statements, 85,57 → 85,68 branches): i rami nuovi sono
coperti, ma il totale è trascinato dai file già sotto il 90% (D9).

## B. Cosa è stato chiuso (Fase 3)

| # | Task | Fix | Test |
|---|---|---|---|
| 3.1 | `exclude`/`prefix` + paginazione elenco File | `list_files` usa `os.walk` e pota le cartelle escluse senza leggerle; `FilesPage` mostra 50 file per pagina con «Mostra altri» e riparte dalla prima pagina quando cambia il filtro | pytest: `exclude=VTK,processor` toglie VTK/processor0/processor1 e tiene `postProcessing`; vitest: la richiesta contiene `VTK,processor`, 120 file → 50, poi 100, poi 120 |
| 3.2 | `download-all` in streaming | `_stream_zip` genera lo ZIP in pezzi su un buffer non seekable (`_ZipOutput`), `StreamingResponse` con `Content-Disposition`; `tempfile` e `BackgroundTask` rimossi; cartelle pesanti escluse durante la camminata | pytest: ZIP valido dal generatore (più di un pezzo) e dall'endpoint, `VTK/` escluso, header `application/zip` e filename; nessun file temporaneo creato |
| 3.3 | Bundle sotto 500 kB per chunk | `vite.config.ts`: `rolldownOptions.output.codeSplitting` con gruppi `three` (maxSize 450 kB), `react-three`, `charts` (maxSize 480 kB) al posto di `manualChunks` | build: `react-three` **946,29 → 211,13 kB**, `three` 791 kB in un chunk → **383,11 + 365,02 + 49,21 kB**, `charts` **541,94 → 2,56…160,31 kB** in più pezzi, `index` 415,64 kB; avviso «larger than 500 kB» sparito |
| 3.4 | Polling solo a scheda visibile | `pollWhileVisible()` in `src/lib/polling.ts`; usato da `ProjectLayout` (3 s / 10 s), `SettingsPage` (30 s), `RunsPage` (3 s / 8 s) e `RunMonitoring` (3 s). Con `document.hidden` vero nessuna richiesta parte | vitest: 3 casi in `polling.test.ts` (visibile → numero, nascosta → `false`, funzione non chiamata da nascosta) |
| 3.5 | Worker a 2 job con lock per caso | `--concurrency=2 --prefetch-multiplier=1` in `worker/Dockerfile` e `worker/Dockerfile.gpu`; il lock Redis `lock:case:<id>` esisteva già | nessun test automatico qui: va provato su una macchina con Docker |

Nota su 3.5: la concurrency stava nel `CMD` del Dockerfile, non in `docker-compose.yml`; il compose
resta quello di prima. `--prefetch-multiplier=1` evita che il worker prenda in anticipo job destinati
a un caso occupato. I due job condividono 8 CPU: due run con molti `processors` possono contendersi
la macchina (documentato in `docs/it/README.md` e `docs/en/README.md`).

## C. Cosa manca ancora (nessuna novità: resta il §C del 4° audit)

1. Template del progetto decorativi (cambiano solo il solver).
2. Nessun confronto tra due run.
3. Nessun report esportabile (PDF/immagine).
4. Nessuna pulizia automatica dei casi vecchi.
5. Un solo account, nessun ruolo, `API_KEY` build-time nel bundle.
6. Interfaccia solo in italiano.
7. Raffinamento per regione dalla vista 3D.
8. LES/DES bloccati con un messaggio onesto; mesh `wedge` non generata.
9. GPU non misurata.
10. Build Docker, cfMesh reale, OpenFOAM e GPU mai eseguiti qui.

## D. Cosa è ancora incompleto

* **P3 · D9**: file sotto il 90% — `BoundaryConditionsPage.tsx` 70,6% stmt, `PhysicsWizard.tsx` 77,8%,
  `MeshSettingsForm.tsx` 85,3%, `Dashboard.tsx` 81,8%, `availablePatches.ts` 86,2%,
  `GLTFModel.tsx` (rami), `RunsPage.tsx` 88%, `BCEditDialog.tsx` 92,1%.
* **P3 · D10**: Playwright esiste in `frontend/e2e/` e non gira in CI.
* **P3 · D11**: contrasto non rimisurato con axe.
* **Fase 3.5**: il worker a 2 job non è stato provato con un container vero; il caso «due job sullo
  stesso caso» è coperto dal lock Redis (test in `worker/tests/test_case_lock.py`), ma qui il worker
  non gira.
* **Charts diviso in più chunk**: sono più richieste quando si apre un grafico; la somma in byte è la
  stessa (534 kB in più pezzi). Nessun test di browser con dati veri: senza backend i grafici non si
  possono disegnare qui.

## E. Cosa è ancora inefficiente

* **E7** `list_cases` legge ogni `case.json`: invariato.
* **Fase 4** (template, confronto run, report, pulizia casi, refine 3D, i18n): invariata.
* **E4/3.5** worker a 2 job: resta il rischio di due job MPI con troppi `processors` sulle stesse
  8 CPU (manca un tetto CPU per job).
* Il bundle `three` è spezzato in 2 chunk da ~370–383 kB solo per stare sotto la soglia; in gzip
  three resta ~205 kB (88,9 + 101,7 + 14,6) più react-three 66,9 kB: in linea con i 252 + 15 kB di
  prima, ma sotto i 500 kB per singolo file.

## F. Percentuale aggiornata

| Area | Peso | 5° ciclo | **Oggi** | Perché |
|---|---|---|---|---|
| Motore dizionari + validazione | 15% | 96% | **96%** | invariato |
| Pipeline meshing | 15% | 90% | **90%** | invariato (cfMesh mai eseguito qui) |
| Esecuzione solver | 10% | 88% | **90%** | worker a 2 job con lock per caso; non provato con Docker |
| Risultati / post-processing | 10% | 90% | **91%** | ZIP in streaming, elenco file potenziato |
| API e sicurezza | 10% | 93% | **95%** | niente più ZIP in `/tmp`, `exclude` applicato durante la camminata |
| UI (componenti, coerenza) | 10% | 93% | **95%** | elenco File a pagine, polling a scheda nascosta |
| UX / flusso utente | 15% | 89% | **91%** | lista File più corta e riapertura più rapida; bundle iniziale fuori i chunk pesanti |
| Design system / palette §0 | 5% | 92% | **92%** | invariato |
| Test e CI | 5% | 94% | **96%** | 334 test frontend; backend eseguito qui (257 passati, 5 saltati) |
| Documentazione | 3% | 89% | **90%** | questo ciclo in `CHANGELOG.md` e README bilingue aggiornato |
| Operazioni / deploy | 2% | 86% | **87%** | worker a 2 job e `prefetch-multiplier=1` nel Dockerfile |

**Stato complessivo: 93%** (calcolo pesato 92,5; era 92%). Letture: **motore ~95%**,
**utente esperto ~95%**, **utente nuovo ~90%**.

Resta **Fase 4** (template reali, confronto run, report, pulizia casi, raffinamento 3D, i18n) e
**Fase 5** (Docker, cfMesh, OpenFOAM e GPU su una macchina vera). Il prossimo ciclo misura con
Docker e con dati veri quello che qui si è potuto solo compilare e testare in unità.

# Correzioni — 2026-12-15 (7° ciclo: Fase 4 chiusa, i18n parziale)

Questo ciclo chiude **Fase 4 (funzioni mancanti)** del 4° audit: template reali, confronto tra due
run, report PDF, pulizia dei casi vecchi e raffinamento da selezione 3D. L'i18n IT/EN è
infrastrutturata e applicata a shell e pagine principali, ma non a tutti i pannelli di dettaglio.

## A. Misure eseguite oggi

| Controllo | Comando | Esito |
|---|---|---|
| Typecheck frontend | `npx tsc --noEmit` | ✅ 0 errori |
| Lint frontend | `npx eslint . --ext ts,tsx` | ✅ 0 errori, 0 warning |
| Test frontend | `npx vitest run` | ✅ **46 file, 345 test** (erano 43 e 334) |
| Copertura frontend | `npx vitest run --coverage` | ✅ **94,17 / 84,65 / 92,24 / 94,93**, soglie 93/84/92/94 |
| Build frontend | `npx vite build` | ✅ 2,59 s, nessun chunk oltre 500 kB (`index` 424,25 kB) |
| Lint backend | `ruff check app tests` | ✅ 0 errori |
| Test backend | `pytest` (venv locale) | ✅ **265 passati, 5 saltati** (erano 257 e 5) |
| Worker | `py_compile worker/tasks.py` | ✅ sintassi ok; test worker non eseguiti (dipendenze non installate qui) |
| UI in browser / Docker | — | ⚠️ non verificati: backend non avviato qui, nessun Docker |

La copertura frontend scende di mezzo punto perché i file nuovi hanno rami nuovi (dizionario,
RunCompare, NamedSelectionsCard); i test salgono da 334 a 345.

## B. Cosa è stato chiuso (Fase 4)

| # | Task | Fix | Test |
|---|---|---|---|
| 4.1 | Template reali | `foam_templates/templates.py`: `apply_template` in `create_case`; `heat_transfer` → `buoyantSimpleFoam`, aria, parete `walls` con `T_type=fixedValue` 350 K, inlet 300 K; `transient` → `pimpleFoam` + `delta_t=0.01`; `external_aero` → snappyHexMesh con forces; `pipe_flow`, `internal_flow`, `empty`; template ignoto → 422 | `test_phase4.py`: caso `heat_transfer` ha solver buoyant, BC termiche, `0/T`; transient; 422 su template ignoto |
| 4.2 | Confronto tra due run | worker: `archive_run_results` salva `postProcessing/runs/<job_id>.json` (residui + testo `forces.dat`) a fine run; `GET /api/jobs/case/{id}/compare?run_a=&run_b=`; `Parse_forces_text` in `case_series.py`; frontend `RunCompare` + `CompareChart` (residui log, A continua / B tratteggiata, forze come modulo) | pytest: payload con residui e forze di due run archiviate, 404 se manca l'archivio; vitest `RunCompare.test.tsx` (3 test) |
| 4.3 | Report esportabile | `report_pdf.py` scrive un PDF 1.4 multipagina senza dipendenze (fisica, mesh, BC, residui, Cd/Cl/Cm); `GET /api/jobs/case/{id}/report/export`; bottone in `ResultsExport` | pytest: `%PDF-1.4`, contenuto con nome caso, solver, BC, celle mesh; vitest: il bottone chiama `downloadReport` |
| 4.4 | Pulizia casi vecchi | `CASE_TTL_DAYS` (default 30, 0 disattiva); `cleanup_old_cases()` rimuove i casi oltre TTL saltando quelli con lock Redis; chiamata all'avvio (`main.py`) e `POST /api/cases/cleanup` | pytest: caso vecchio rimosso, fresco e con lock restano; TTL 0 non rimuove nulla |
| 4.5 | Raffinamento da selezione 3D | bottone «Regione di raffinamento» in `NamedSelectionsCard` (bbox delle selezioni + margine 10%, minimo 0,05 m, nomi univoci, livello = surfaceRefinement); box disegnati in arancione in `ProjectViewport` | pytest esistente su `searchableBox` in `snappyHexMeshDict` e `box` in `meshDict` cfMesh; vitest `RefinementSelection.test.tsx` (3 test) |
| 4.6 | i18n IT/EN | `src/i18n/index.ts`: dizionario IT→EN, `useI18n()`, fallback all'italiano; lingua in `uiStore` (localStorage + `<html lang>`), toggle in Topbar e Impostazioni. Tradotti shell, Dashboard, creazione progetto, workspace, File, Simulazione, Risultati (controlli, export, confronto), Impostazioni, login, pagina Fisica | vitest `i18n.test.ts`: ogni `t('...')` del codice ha la voce EN, nessuna traduzione vuota, interpolazione, cambio lingua |

## C. Cosa manca ancora

* **i18n parziale (4.6)**: i pannelli di dettaglio non sono ancora tradotti — wizard Fisica
  (`PhysicsWizard`, `MaterialSelector`, `SolverRecommendation`), `MeshSettingsForm`,
  `BoundaryConditionsPage`/`BCEditDialog`, pannelli Geometria, `RunsTable`, `LogViewer`,
  `FilesPage` note interne e `CommandPalette`. Il dizionario e il test ci sono: manca solo il
  passaggio `t('...')` su quei file.
* Resta il §C del 4° audit per il resto: un solo account, `API_KEY` build-time nel bundle, LES/DES
  bloccati, mesh `wedge` non generata, GPU non misurata.
* **Fase 5**: build Docker, cfMesh reale, OpenFOAM e GPU mai eseguiti qui; Playwright non gira in CI.
* **D9/D11**: file sotto il 90% (`BoundaryConditionsPage.tsx` 70,6%, `PhysicsWizard.tsx` 77,8%,
  `MeshSettingsForm.tsx` 85,3%, `Dashboard.tsx` 82,2%, `SettingsPage.tsx` 81,8%, `RunsPage.tsx`
  88,5%); contrasto non rimisurato con axe.
* **Worker**: `archive_run_results` è coperto solo dalla compilazione qui; i test worker non sono
  stati eseguiti. Il confronto richiede run archiviate dopo questo aggiornamento (le run vecchie
  non hanno `postProcessing/runs/*.json` e rispondono 404 con un messaggio chiaro).
* **UI non guardata in browser**: confronto run, report PDF, raffinamento 3D e toggle lingua sono
  verificati con test jsdom, non a schermo.

## D. Cosa è ancora inefficiente

* **E7** `list_cases` legge ogni `case.json`: invariato.
* Il PDF è testo senza immagine della mesh: chi vuole lo screenshot usa il bottone PNG già presente.
* `RunCompare` carica l'elenco run con la stessa chiave `['runs', caseId]` della pagina Simulazione:
  nessuna richiesta in più, ma la lista non si aggiorna se si resta in Risultati.
* `CASE_TTL_DAYS` gira solo all'avvio (e su richiesta): non c'è un job periodico nel worker.

## E. Percentuale aggiornata

| Area | Peso | 6° ciclo | **Oggi** | Perché |
|---|---|---|---|---|
| Motore dizionari + validazione | 15% | 96% | **96%** | invariato |
| Pipeline meshing | 15% | 90% | **90%** | invariato (cfMesh mai eseguito qui) |
| Esecuzione solver | 10% | 90% | **91%** | archivio per run a fine run |
| Risultati / post-processing | 10% | 91% | **94%** | confronto due run + report PDF |
| API e sicurezza | 10% | 95% | **96%** | confronto, export PDF, pulizia con controllo lock |
| UI (componenti, coerenza) | 10% | 95% | **96%** | confronto run, toggle lingua |
| UX / flusso utente | 15% | 91% | **95%** | template reali, confronto, report, refinement da selezione |
| Design system / palette §0 | 5% | 92% | **93%** | grafici di confronto con gli stessi colori/token |
| Test e CI | 5% | 96% | **97%** | 345 test frontend, 265 backend |
| Documentazione | 3% | 90% | **91%** | questo ciclo in `CHANGELOG.md` |
| Operazioni / deploy | 2% | 87% | **90%** | pulizia automatica all'avvio con TTL configurabile |

**Stato complessivo: 94%** (calcolo pesato 93,9; era 93%). Letture: **motore ~96%**,
**utente esperto ~96%**, **utente nuovo ~93%**.

L'i18n IT/EN è ora completo anche sui pannelli di dettaglio (PhysicsWizard, MaterialSelector,
SolverRecommendation, MeshSettingsForm, BoundaryConditionsPage/BCEditDialog/BCSelector/BCPresets,
pannelli Geometria, RunsTable, LogViewer, NamedSelectionsCard, CommandPalette): 235 nuove voci
nel dizionario, `i18n.test.ts` verde. Restano i punti D9/D10/D11 e **Fase 5** (Docker, cfMesh,
OpenFOAM e GPU su una macchina vera).


# Correzioni — 2026-12-15 (8° ciclo: i18n completo)

Questo ciclo chiude la voce **4.6 i18n IT/EN** del 4° audit: il passaggio `t('...')` è stato
esteso a tutti i pannelli di dettaglio che restavano in italiano.

## A. Misure eseguite oggi

| Controllo | Comando | Esito |
|---|---|---|
| Typecheck frontend | `npx tsc --noEmit` | ✅ 0 errori |
| Lint frontend | `npx eslint . --ext ts,tsx` | ✅ 0 errori, 0 warning |
| Test frontend | `npx vitest run` | ✅ **46 file, 345 test** |
| Copertura frontend | `npx vitest run --coverage` | ✅ **94,22 / 84,65 / 92,24 / 94,98**, soglie 93/84/92/94 |
| Build frontend | `npx vite build` | ✅ 2,63 s, nessun chunk oltre 500 kB |
| Test i18n | `npx vitest run src/__tests__/i18n.test.ts` | ✅ 4 test passati (235 chiavi mancanti → 0) |

## B. Cosa è stato chiuso

| # | Task | Fix | Test |
|---|---|---|---|
| 4.6b | i18n pannelli di dettaglio | passaggio `t('...')` in `PhysicsWizard`, `MaterialSelector`, `SolverRecommendation`, `MeshSettingsForm`, `BoundaryConditionsPage`/`BCEditDialog`/`BCSelector`/`BCPresets`, pannelli Geometria (`GeometryPage`, `GeometryStats`, `GeometryValidation`, `GeometryUpload`, `GeometryAnalysis`), `NamedSelectionsCard`, `RunsTable`, `LogViewer`, `CommandPalette`; 235 nuove voci IT→EN in `src/i18n/index.ts`; correzione escape `\\'` → `\'` nelle stringhe con apostrofo | `i18n.test.ts` verde: ogni `t('...')` del codice ha la voce EN; suite completa verde (345 test) |

Il default lingua resta l'italiano: il testo renderizzato non cambia, quindi i test esistenti
restano verdi. I commenti del codice restano in italiano (non sono UI).

## C. Cosa manca ancora

* Resta il §C del 4° audit per il resto: un solo account, `API_KEY` build-time nel bundle, LES/DES
  bloccati, mesh `wedge` non generata, GPU non misurata.
* **Fase 5**: build Docker, cfMesh reale, OpenFOAM e GPU mai eseguiti qui; Playwright non gira in CI.
* **D9/D11**: file sotto il 90% (`BoundaryConditionsPage.tsx` 70,6%, `PhysicsWizard.tsx` 77,8%,
  `MeshSettingsForm.tsx` 85,3%, `Dashboard.tsx` 82,2%, `SettingsPage.tsx` 81,8%, `RunsPage.tsx`
  88,5%); contrasto non rimisurato con axe.
* **UI non guardata in browser**: toggle lingua e nuove traduzioni verificati con test jsdom, non a schermo.

## D. Percentuale aggiornata

L'i18n (4.6) passa da parziale a completo. Le altre aree restano invariate.

| Area | Peso | 7° ciclo | **Oggi** | Perché |
|---|---|---|---|---|
| UI (componenti, coerenza) | 10% | 96% | **97%** | i18n completo su tutti i pannelli |
| UX / flusso utente | 15% | 95% | **96%** | UI multilingua completa |
| Documentazione | 3% | 91% | **92%** | CHANGELOG/ROADMAP aggiornati |

**Stato complessivo: 94%** (invariato: l'i18n era già pesato nel 7° ciclo; il completamento non
sposta la media pesata oltre il punto decimale). Letture: **motore ~96%**, **utente esperto ~96%**,
**utente nuovo ~93%**.

# Correzioni — 2026-12-16 (9° ciclo: D9, D10, D11 e UI in browser)

Questo ciclo chiude **D9** (file sotto il 90%), **D10** (Playwright in CI) e **D11** (contrasto
rimisurato con axe) e guarda la UI in un browser vero. Della **Fase 5** resta eseguibile solo il job
Playwright in CI: Docker, cfMesh reale, OpenFOAM e GPU non sono disponibili in questa VM.

## A. Misure eseguite oggi

| Controllo | Comando | Esito |
|---|---|---|
| Typecheck frontend | `npx tsc --noEmit` | ✅ 0 errori |
| Lint frontend | `npx eslint . --ext ts,tsx` | ✅ 0 errori, 0 warning |
| Test frontend | `npx vitest run --coverage` | ✅ **48 file, 372 test** |
| Copertura frontend | `npx vitest run --coverage` | ✅ **97,52 / 88,52 / 97,49 / 98,34**, soglie 96/87/96/97 |
| File sotto il 90% (statements) | lettura `coverage/lcov.info` | ✅ nessuno |
| Build frontend | `npx vite build` | ✅ 3,95 s, nessun chunk oltre 500 kB |
| E2E + axe locale | `npx playwright test` | ✅ **5/5 passati** in 19,1 s |
| Axe su stati extra | script Playwright locale | ✅ 0 violazioni (dialogo BC, palette comandi, Fisica espansa, Mesh snappy) |
| UI a schermo | screenshot Playwright | ✅ Dashboard, Geometria, Mesh, Fisica, BC, File, Risultati, Impostazioni, scuro, EN |

## B. Cosa è stato chiuso

| # | Task | Fix | Test |
|---|---|---|---|
| D9 | File sotto il 90% | test aggiunti nei file esistenti per `BoundaryConditionsPage`, `PhysicsWizard`, `MeshSettingsForm`, `Dashboard`, `SettingsPage`, `RunsPage`, `availablePatches`, `GLTFModel`, `api/runs`, `ErrorBoundary`, `useProjectPersistence`; nuovi test per `CompareChart` e `uiPrimitives`; `GLTFModel` legge `VITE_API_KEY` dentro il loader | suite 48 file/372 test; tutti i file ≥ 90% statements; soglie alzate a 96/87/96/97 |
| D10 | Playwright in CI | job `e2e` in `.github/workflows/ci.yml`; `smoke.spec.ts` crea il progetto via API; `a11y.spec.ts` con axe su 9 viste, scuro, chiaro, EN | `npx playwright test` 5/5 in locale; job pronto per la CI |
| D11 | Contrasto con axe | token `--bad-strong`/`--ok-strong`, `--destructive` più scuro, variabili semantiche chiare/scure; sostituzioni `text-bad`→`text-bad-strong`, `text-ok`→`text-ok-strong`, `text-amber-600`→`text-amber-800` | axe 0 violazioni su tutte le viste; contrasto calcolato ≥ 4,87:1 |
| UI | Difetti visti in browser | colori `card`/`popover` mancanti in Tailwind (dialoghi e palette trasparenti); label e nomi accessibili in BC dialog, Fisica, Mesh, Geometria, tabella BC, bottone lingua; layout BC a una colonna e mesh a 2 colonne; stato vuoto viewport leggibile; badge verdi leggibili | screenshot + axe; e2e verde |

## C. Cosa manca ancora

* **Fase 5**: build Docker, cfMesh reale, OpenFOAM e GPU non eseguibili in questa VM (niente
  `docker`, `simpleFoam`/`blockMesh`, `nvidia-smi`). Il job e2e in CI copre Playwright e axe.
* **GPU non misurata**: `scripts/gpu_benchmark.py` è pronto, ma il confronto GAMG vs OGL
  (`none`/`omp`/`cuda`) richiede una macchina con GPU e va eseguito là.
* Il job `e2e` è stato provato in locale ma non ancora su GitHub Actions.

## 10° ciclo — chiusura del §C del 4° audit (16/12/2026)

| # | Task | Esito | Verifica |
|---|---|---|---|
| 1 | Account locali e ruoli | `backend/app/users.py`, `/api/users`, UI Utenti (admin/user, ultimo admin protetto) | `test_users_roles.py`; backend 282/5; UI `UsersCard.test.tsx` |
| 2 | Casi per utente e condivisione | `owner`/`shared_with`, filtro elenco, accessi su job/WS/terminal/file, `PUT /cases/{id}/share`, dialogo Condividi | `test_users_roles.py`; `ShareDialog.test.tsx` |
| 3 | API_KEY fuori dal bundle | rimossa da frontend, Dockerfile, compose, setup e `.env.example`; cookie di sessione per il browser; `API_KEY` solo per script/CI | `Viewport.test.tsx`, `useCaseEvents.test.ts`, `tsc`, build |
| 4 | LES/DES | WALE, Smagorinsky, kOmegaSSTDES, SpalartAllmarasDES; `simulationType LES`, campi `nut`/`k`/`omega`/`nuTilda`; pulsanti Fisica | `test_les_wedge.py`; frontend `configMapping`/`Physics` |
| 5 | Mesh wedge | `dimension: wedge` solo blockMesh, 5° attorno a x, `front`/`back` wedge; UI e BC | `test_les_wedge.py`; frontend `availablePatches`/`BoundaryConditions` |
| 6 | GPU benchmark | `scripts/gpu_benchmark.py` (`none`/`omp`/`cuda`, tempi e speedup) | script compilato; **non eseguito** (VM senza GPU/Docker) |
| 7 | Documentazione | README IT/EN, API IT/EN, DEPLOY IT/EN, SECURITY, CHANGELOG | lettura e coerenza con il codice |

**Stato**: backend 282 passati/5 saltati, worker 102/1, frontend 50 file/384 test con copertura
97,21/88,97/96,87/97,88 (soglie 96/87/96/97), `tsc`, ESLint e `vite build` verdi. Restano non
verificabili in VM: build Docker, OpenFOAM/cfMesh reali e misura GPU.

## D. Percentuale aggiornata

| Area | Peso | 8° ciclo | **Oggi** | Perché |
|---|---|---|---|---|
| UI (componenti, coerenza) | 10% | 97% | **98%** | dialoghi e palette opachi, layout BC/mesh sistemato, nomi accessibili |
| UX / flusso utente | 15% | 96% | **96%** | contrasto e schermate verificate in browser, nessun flusso nuovo |
| Design system | 5% | 93% | **94%** | token `card`/`popover` e semantici completi |
| Test / affidabilità | 5% | 97% | **98%** | 372 test, copertura 97,5/88,5/97,5/98,3, Playwright+axe in CI |
| Documentazione | 3% | 92% | **92%** | CHANGELOG/ROADMAP aggiornati |

**Stato complessivo: 94%** (la media pesata sale di ~0,2 punti: 94,36% → resta 94% arrotondato).
Letture: **motore ~96%**, **utente esperto ~96%**, **utente nuovo ~93%**. Il salto a 95–96% richiede
la Fase 5 su una macchina con Docker, OpenFOAM e GPU.



---

