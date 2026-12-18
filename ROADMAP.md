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

## 11° ciclo — Audit completo di codice, architettura, UI e UX (16/12/2026)

> Le percentuali dei cicli precedenti (9° ciclo: 94%) misuravano soprattutto la copertura
> funzionale. Questo audit usa criteri più severi: sicurezza, robustezza, UX, accessibilità,
> manutenibilità, prestazioni e verificabilità. **Il valore corrente è 80% complessivo.**

### 11.1 Sintesi e percentuali

**Verdetto breve:** il flusso CFD principale è completo e ben protetto (validazione Pydantic
+ foamlib, lock Redis, annullamento cooperativo, WebSocket, risultati server-side, test
numerosi). I problemi che impediscono di considerarlo pronto per produzione multiutente sono
concentrati in **tre bug critici** (bypass dei permessi via `case.json` dal file API, blocco
dell'ultimo amministratore, upload non atomico), nella **configurazione Celery divisa tra API
e worker**, in **inefficienze per-richiesta** (Redis e `users.json` riletti a ogni chiamata),
in **problemi di accessibilità dei dialoghi/menu** e in **alcune incoerenze tra UI, backend e
documentazione**.

| Area | Peso | % attuale | Cosa manca per arrivare al 90%+ |
|---|---:|---:|---|
| Funzionalità / copertura CFD | 15% | 84% | flusso principale maturo; interFoam non esposto dalla UI, STEP pubblicizzato ma non supportato, GPU sperimentale non verificata |
| Backend / API / sicurezza | 15% | 80% | protezione `case.json`, ultimo admin, upload atomico, lock su coda, header di sicurezza, hardening auth |
| Worker / pipeline OpenFOAM | 10% | 78% | configurazione Celery unica, stato run persistente dopo la scadenza dei result, test reali su più solver/mesher |
| Architettura / modello dati | 10% | 72% | duplicazione solver/comandi/fsutil tra API, worker e UI; persistenza JSON su filesystem; nessuna indicizzazione; nessuna migrazione di schema |
| Frontend / qualità del codice | 10% | 84% | 32 `any`, niente tipi generati dall'OpenAPI, gestione errori di salvataggio/caricamento da irrobustire |
| UI / UX | 15% | 80% | login focus/language, conferme e gestione utenti incomplete, errori progetto silenziosi, autosave fragile, dialoghi/menu non accessibili da tastiera |
| Accessibilità | 5% | 76% | Dialog custom senza focus trap/Escape/ARIA, menu progetto e resizer non da tastiera, etichette icon-only, token `--bad-strong` duplicato |
| Test / CI | 10% | 88% | e2e solo in modalità aperta, nessun test reale per LES/DES/wedge/cfMesh/interFoam/GPU, manca typecheck Python, soglie da alzare |
| Prestazioni / scalabilità | 5% | 65% | Redis e `users.json` a ogni richiesta, scansione di tutti i casi, cache risultati a una sola mesh, ricerca Dashboard senza debounce |
| Documentazione | 5% | 78% | ARCHITECTURE e README non allineati a Dockerfile/requirements; contraddizioni su cfMesh; ROADMAP molto lunga e storica |
| **Totale ponderato** | **100%** | **80%** | (`~80%`; lettura demo: ~89%, robustezza produzione: ~74%, scala/concorrenza: ~66%) |

Verifiche eseguite in questo audit:
- backend: **282 passed, 5 skipped**, copertura **88%** (soglia CI 80%);
- worker: **102 passed, 1 skipped** (nessuna modifica al worker in questo ciclo);
- frontend: **50 file / 384 test**, copertura **97,21 / 88,97 / 96,87 / 97,88** (soglie 96/87/96/97);
- riproduzione manuale del bug «ultimo admin disattivato» (script con `TestClient`: PATCH 200,
  poi login 409 perché `has_credentials()` diventa falso);
- tentativo di apertura UI corrente con Chromium fallito nella VM (`libcups.so.2` assente):
  la UI è stata rivista da codice e screenshot esistenti, non da un nuovo giro visivo.

---

### 11.2 Cosa è solido (non va rifatto)

- **Generazione dizionari tipizzata e verificata**: whitelist in `backend/app/models.py`,
  rilettura con foamlib, nessun f-string libero nei campi (eccezione documentata per
  `blockMeshDict`/`snappyHexMeshDict`, verificata con `assert_parses`).
- **Isolamento comandi**: `worker/tasks.py` usa argv list e whitelist, `foam_command` esegue
  `exec` senza `shell=True`, `case_id` validato due volte, path confinati con `safe_join`.
- **Concorrenza base**: lock Redis per caso con token e Lua compare-and-delete, TTL rinnovato
  durante gli step, `case_write_lock` per le scritture API, `write_text_atomic` per i JSON di
  stato, `ui_state.json` escluso dal lock perché OpenFOAM non lo legge.
- **Osservabilità del run**: eventi Redis Pub/Sub, WebSocket con snapshot/backoff, fallback
  polling, residui iniziali, log tailer incrementale, annullamento cooperativo del process group.
- **Risultati**: formato binario OFB1 compatto, decimazione a 400k triangoli, cache con lock,
  nessun container viewer separato.
- **Sicurezza di base**: password scrypt, cookie HttpOnly/SameSite=Lax, sessione Redis con
  fallback in memoria, rate limit login, API key non più nel bundle, CORS senza `*` in produzione,
  controllo configurazione produzione all'avvio.
- **Qualità test**: copertura frontend alta, CI con lint/typecheck/test/coverage/e2e+axe,
  job OpenFOAM reale, build Docker API su PR, audit dipendenze schedulato, dipendenze Python
  quasi tutte pinnate.
- **UI**: layout a 3 pannelli, route lazy, temi chiaro/scuro, token contrastati, empty/error
  state in Dashboard, i18n con 1.139 chiamate `t()`, command palette, scorciatoie; base solida.

---

### 11.3 Problemi trovati, per gravità

#### P0 — Bloccanti (sicurezza, accesso, perdita dati)

**P0-1. Bypass del controllo accessi tramite il file API (`case.json`)**
- File: `backend/app/routers/files.py` — `save_text_file` (riga 219), `delete_file` (176),
  `upload_file` (96). Solo `ui_state.json` e `config.json` hanno un ramo speciale; `case.json`
  segue il ramo generico.
- Un utente standard con cui il caso è condiviso ha accesso in scrittura ai file del caso
  (`check_case_access` consente `shared_with` su tutte le operazioni non owner-only). Può
  fare `PUT /api/files/{id}/text/case.json` con `{"owner":"proprio_username"}` (o caricare
  `case.json` via upload) e diventare proprietario, ottenendo rinomina/eliminazione/condivisione;
  oppure cancellare `case.json` e rompere il caso. Con `upload` può anche scrivere un
  `config.json` non validato da Pydantic (il worker controlla solo solver/processors in parte).
- Fix: elenco centrale di file di metadati protetti (`case.json`, `config.json`, forse
  `postProcessing/report.json`/`residuals.json` solo se generati dal worker); vietare
  scrittura/upload/delete di `case.json` dal file API; per `config.json` ammettere solo il
  percorso validato o rifiutare upload; validare estensioni e contenuto; test dedicati con
  utente condiviso.
- Criterio di accettazione: shared user riceve 403/400 su PUT/DELETE/upload di `case.json`;
  `GET /cases/{id}` continua a funzionare; nessun test di regressione rotto.

**P0-2. Protezione dell'ultimo amministratore non funziona**
- File: `backend/app/users.py` — `update_user` (129–165), controllo alle righe 155–160.
- `target` viene modificato in memoria, ma `count_enabled_admins()` (85) rilegge il file dal
  disco **prima** di `_save(users)`: vede ancora il vecchio stato. Inoltre il controllo scatta
  solo se `disabled=True` e `count == 0`, non se l'ultimo admin viene declassato a `user`.
- Riproduzione verificata: unico admin locale `admin` (nessun `AUTH_PASSWORD` di bootstrap):
  `PATCH /api/users/admin {"disabled": true}` → **200**; `users.json` resta con un admin
  disattivato; al login successivo `has_credentials()` è falso → **409** «Autenticazione non
  configurata». Stesso problema declassando `admin` a `user`; il test esistente non lo copre
  perché usa l'admin bootstrap `root`.
- Fix: contare gli admin attivi sulla lista mutata (o dopo `_save` in transazione), bloccare
  sia `disabled=True` sia `role != admin` quando il conteggio scende a 0, considerare
  l'eventuale admin bootstrap `AUTH_USERNAME/AUTH_PASSWORD` come fallback; aggiungere test
  con e senza bootstrap e con due admin locali.
- Criterio: 422 sull'ultimo admin; 200 se esiste un altro admin attivo o il bootstrap;
  test `test_last_admin_disable_demote_delete` verdi.

**P0-3. Upload non atomico: un upload fallito distrugge il file esistente**
- File: `backend/app/routers/files.py:132`: `target.open("wb")` tronca subito il file di
  destinazione; in caso di `HTTPException` (413) o altro errore il blocco `except` esegue
  `target.unlink(missing_ok=True)` cancellando anche la versione precedente.
- Impatto: un upload interrotto di un STL/dizionario esistente causa perdita di dati; nessuna
  scrittura «tutto o niente».
- Fix: scrivere su file temporaneo nella stessa cartella (`.part`), `fsync`, `os.replace` solo
  a successo, unlink solo del temporaneo; limite di dimensione e quota; per `config.json`
  validare il JSON prima di sostituire.
- Criterio: test che simula 413/errore a metà upload e verifica che il file originale resti
  intatto e che non restino `.part`.

**P0-4. Finestra senza lock tra accodamento e inizio del job**
- File: `backend/app/routers/jobs.py:353–365` (`_dispatch`), `delete_case`/`cleanup_old_cases`
  in `cases.py:239–297`, lock acquisito solo dal worker in `worker/tasks.py` (`_run_locked`).
- `case_write_lock` viene rilasciato subito dopo `send_task` + `record_run`; il lock Redis del
  caso esiste solo quando il worker parte. Con worker occupato (`--concurrency=2`) o coda
  piena, un job in stato `queued` non blocca: si può accodare un secondo job (il secondo
  fallirà in avvio ma intanto è registrato), modificare config/upload, o cancellare il caso;
  `cleanup_old_cases` può rimuovere un caso con job ancora in coda perché `case_is_busy` vede
  il lock libero.
- Fix: prenotazione atomica alla dispatch (lock/lease con token del job, oppure campo
  `pending_job_id` + controllo in `ensure_case_free`, delete e cleanup), rilascio su cancel/
  errore di dispatch; introdurre `job_id` in `ensure_case_free` per non confondere job proprio.
- Criterio: test che accoda un job con worker fermo, tenta secondo run/delete/cleanup e
  ottiene 409; dopo l'avvio del worker il caso torna occupato fino a fine job.

**P0-5. `POST /api/cases/cleanup` accessibile a qualunque utente autenticato**
- File: `backend/app/routers/cases.py:284`. La rotta non ha `case_id` nel path, quindi la
  dipendenza `require_case_access` non fa nulla e `require_auth` accetta anche `role=user`.
  `cleanup_old_cases` itera **tutti** i casi in `settings.cases_root` senza filtro proprietario:
  un utente standard può far cancellare casi vecchi di altri utenti.
- Fix: richiedere `role == admin` (o `require_owner` per singolo caso) e restringere la pulizia
  ai casi posseduti se si vuole esporla anche agli utenti; test con utente standard → 403.

#### P1 — Alti (robustezza, sicurezza, UX, manutenzione)

**P1-1. Configurazione Celery divisa e storico run che scade in 24 h**
- `backend/app/celery_app.py` imposta `task_acks_late=True`, `task_time_limit` ecc., ma il
  worker usa un'app Celery separata: `worker/tasks.py:49` (`Celery("tasks", ...)` con soli
  broker/backend). Quindi nel worker non sono attive quelle impostazioni: ack anticipato,
  nessun time limit Celery, comportamento diverso dall'API.
- `result_expires` non è configurato (default 24 h). Lo storico in `case.json` conserva solo
  `job_id`; `jobs.py:397` interroga il result backend e, dopo la scadenza, `_task_state`
  ricade su `PENDING` → la UI mostra «queued» per run concluse ore prima. Peggio:
  `delete_run` (`jobs.py:461`) rifiuta con 409 le run in stato `PENDING`, quindi le voci
  scadute non si possono più eliminare.
- Fix: unificare la configurazione Celery (package condiviso o configurazione esplicita anche
  nel worker); persistire in `case.json`/archivio lo stato terminale, errore e `finished_at`
  quando il worker conclude; riconciliare all'avvio i job senza esito; rendere `delete_run`
  possibile per run non attive; test con meta Redis assente/scaduta.

**P1-2. Costo per-richiesta: Redis e `users.json` a ogni chiamata, scansioni O(n)**
- `backend/app/sessions.py:55` `_redis_or_none()` crea un nuovo client Redis ed esegue `PING`
  **a ogni** `get_session`/`create_session`/rate limit/`store_kind`. `require_auth` chiama
  `get_session`, poi `security._session_identity` chiama `users.get_user` → `_load()` legge e
  ri-analizza `users.json` dal disco a ogni richiesta autenticata.
- `backend/app/security.py:151` `find_case_for_job` scorre tutte le cartelle dei casi e
  ri-analizza ogni `case.json` per le rotte con `{job_id}` di un utente non admin.
- `list_cases`/`count_cases` scorrono tutte le cartelle e rileggono tutti i JSON a ogni
  richiesta; `max_cases=100` limita ma resta O(n) e senza indice.
- Fix: client Redis modulo-level con pool (chiamate `ping` solo all'avvio o con cache breve),
  cache utenti in memoria invalidata su scrittura/mtime, indice `job_id -> case_id` (hash
  Redis scritto in `record_run`), indice metadati (SQLite o manifest JSON rigenerabile) per
  elenco/filtri/paginazione; test di regressione su invalidazione utenti e job.
- Misura: aggiungere un micro-benchmark (es. 100 richieste autenticate) prima/dopo; non
  dichiarare speedup senza numero.

**P1-3. Hardening autenticazione e produzione**
- Nessun header di sicurezza HTTP/CSP/HSTS/X-Content-Type-Options/X-Frame-Options/Referrer-Policy
  (`backend/app/main.py` ha solo CORS). Aggiungere middleware; in produzione disabilitare o
  proteggere `/docs`/`/openapi.json`; cache-control esplicito su `index.html` (no-store) e
  asset hashati (immutable).
- `users._load` (`users.py:34`) restituisce `[]` su JSON corrotto/illeggibile: con
  `AUTH_MODE=auto` e nessuna password env, `auth_enabled()` diventa falso e `require_auth`
  tratta la richiesta come anonima admin (fail-open in sviluppo; in produzione con `API_KEY`
  il browser resta invece bloccato perché non ha credenziali → 409). Va gestito come errore
  esplicito (fail-closed con log/backup), non come «nessun utente».
- `/api/auth/session` (`routers/auth.py`) restituisce `authenticated=True` anche per un utente
  disabilitato/eliminato finché il cookie esiste; `role_for` può restituire un ruolo vecchio.
  Riusare `_session_identity` per allineare sessione e `require_auth`.
- Il cambio password (`PATCH /users/{username}`) non revoca le sessioni esistenti; disabilitare
  un utente invalida al primo uso ma le chiavi Redis restano fino a scadenza. Aggiungere
  `auth_version`/epoch per utente o indice sessioni per utente e revoca al cambio password.
- Rate limit login per `request.client.host`: dietro reverse proxy tutti i client hanno l'IP
  del proxy → 10 tentativi falliti bloccano **tutti** gli utenti per 5 minuti (DoS). Aggiungere
  configurazione proxy fidato (`TRUSTED_PROXIES`/`FORWARDED_ALLOW_IPS`) e rate limit combinato
  per-IP + per-username con backoff; documentare il limite.
- `check_production_settings` verifica solo `API_KEY` e CORS: in produzione con `API_KEY` ma
  senza account/`AUTH_PASSWORD`, la UI non può fare login (409). Richiedere almeno una
  credenziale, consigliare/forzare `SESSION_COOKIE_SECURE=true` dietro HTTPS e loggare un
  warning chiaro se manca.
- Cookie SameSite=Lax senza controllo Origin/CSRF esplicito sulle mutazioni: aggiungere
  verifica `Origin`/`Sec-Fetch-Site` o token CSRF per deploy su domini/sottodomini condivisi.
- `API_KEY` dà identità `admin` completa; per CI/script valutare chiavi con scope limitato e
  audit delle operazioni admin.

**P1-4. Autosave e idratazione progetto fragili**
- File: `frontend/src/hooks/useProjectPersistence.ts`. Il caricamento (`catch` riga 78)
  tratta **qualunque** errore (500, rete, JSON invalido) come «nessun stato» e idrata i
  default: un errore temporaneo seguito da una modifica sovrascrive `ui_state.json` valido.
  Non c'è stato di errore di caricamento né pulsante di retry; il salvataggio fallito (riga
  54) resta in errore finché non si fa un'altra modifica (nessun retry automatico/backoff).
- `mounted.current=false` + `void persist(...)` allo smontaggio non garantisce l'invio se la
  pagina si chiude: manca flush su `pagehide`/`visibilitychange` con `keepalive`; finestra di
  perdita di 1,2 s (debounce) e su cambio progetto il singolo ref `lastSaved` può essere
  sovrascritto da una PUT in volo del progetto precedente.
- `hydrate` ignora `state.version` (`wizardStore.ts`), quindi non c'è migrazione versionata.
- Fix: distinguere 404 (nuovo progetto) da errori reali; schermata di errore con retry;
  salvataggio con retry/backoff e pulsante manuale; flush su `pagehide` e al cambio progetto
  con coda per progetto; versionamento/migrazione di `ui_state.json`; test di errore/rete/
  cambio rapido progetto.

**P1-5. Errori progetto silenziosi e stato dei passi fuorviante**
- `frontend/src/components/layout/ProjectLayout.tsx:104`: qualsiasi `isError` o dato mancante
  fa `<Navigate to="/projects">` senza messaggio. Un 403 (accesso revocato/non condiviso),
  404 o rete assente riporta alla Dashboard senza spiegazione; l'utente non capisce perché il
  progetto è sparito.
- Stato passi (righe 106–115): `physics` è `done` solo se `solver !== 'simpleFoam'`, quindi un
  caso simpleFoam configurato resta «da fare»; `files` è sempre `todo`; `geometry` è `done` se
  c'è un nome in `ui_state`, anche se il file è stato cancellato. `mesh` dipende solo dalla
  query `meshReport`.
- Fix: schermata errore dedicata con codice (403/404/offline), pulsante Riprova e link
  Progetti; calcolare i passi da config/files/meshReport/run reali; test unitari.

**P1-6. Accessibilità di dialoghi, menu, resizer e login**
- `frontend/src/components/ui/Dialog.tsx`: overlay custom senza `role="dialog"`,
  `aria-modal`, `aria-labelledby`, focus trap, focus restore, chiusura con Escape (solo
  `ConfirmDialog` ha `onKeyDown` interno e `autoFocus` su Annulla), nessun portal e nessun
  limite di altezza/scroll. `ShareDialog`, `BCEditDialog`, `CommandPalette`, modale creazione
  progetto e dialoghi di modifica ne sono colpiti: Tab esce sul contenuto sottostante, Esc non
  chiude, il click sullo sfondo chiude anche durante un'operazione in corso.
- `ProjectCard.tsx`: `<Link>` contiene `<CardMenu>` con pulsanti/menu (righe 93/107): HTML
  interattivo annidato; menu con `role="menu"` senza navigazione frecce, niente Escape/click
  fuori (chiude solo `onMouseLeave`), e «Elimina» visibile anche a utenti condivisi non
  proprietari (fallisce con 403); testi hardcoded in italiano.
- Resizer `ProjectLayout.tsx:205`: `role="separator"` senza `tabIndex`, `aria-valuenow` e
  gestione tastiera; vari pulsanti icona in `Topbar.tsx` hanno solo `title` (tema, aiuto,
  impostazioni, logout) senza `aria-label`.
- Login: `LoginPage.tsx:21` mette il focus su `#login-password` mentre il campo username è
  vuoto (con multiutente si digita la password e si fallisce); nessun selettore lingua/tema
  nella schermata di login (l'utente inglese non può cambiare lingua prima di entrare); errore
  senza `role="alert"`/`aria-live`; etichetta «Password» hardcoded.
- CSS: `globals.css:69–70` definisce `--bad-strong` due volte in `.dark` (la seconda
  sovrascrive con il valore scuro 0 72% 38%): i testi che usano solo `text-bad-strong` senza
  variante `dark:` possono perdere contrasto. Rimuovere il duplicato e verificare axe su tutti
  gli stati.
- Fix: componente Dialog accessibile (portal, focus trap/restore, Esc, ARIA) oppure
  `@radix-ui/react-dialog`; CardMenu fuori dal link con tastiera e azioni per ruolo; resizer
  accessibile; `aria-label` sulle icone; login con focus username, alert live, selettori
  tema/lingua; axe e Playwright su dialogo, palette, login, mobile.

**P1-7. Gestione utenti e condivisione incomplete lato UI**
- `UsersCard.tsx`: manca modifica ruolo e reset password (l'API `PATCH /users/{username}` li
  supporta), l'eliminazione avviene al primo click senza `ConfirmDialog`, non impedisce di
  disabilitare/eliminare il proprio account (sessione invalidata subito dopo), non mostra
  conferma/ultimo accesso; dopo un errore non c'è feedback inline sul campo.
- `ShareDialog.tsx:59` filtra solo il proprietario: mostra e permette di selezionare anche
  utenti disabilitati. La lista utenti viene caricata con una fetch senza indicatore di
  caricamento (solo errore); manca chiusura con Escape (dipende da Dialog).
- `SettingsPage.tsx:112` mostra «API key richiesta / nessuna API key» per `auth_required`, ma
  ora il requisito riguarda account/sessione: testo fuorviante. Mostrare anche store sessioni,
  ruolo utente, scadenza sessione (`/auth/mode` restituisce `session_ttl_hours`, `store`).
- Fix: UI completa per ruolo/password/conferma disattivazione/eliminazione e autoprotezione;
  escludere/etichettare utenti disabilitati; testi corretti e test.

**P1-8. Internazionalizzazione incompleta (inglese parziale, errori sempre in italiano)**
- 48 righe visibili in 65 file TSX non usano `t()` (esempi: `AuthGate.tsx` «Verifica della
  sessione…», `ErrorBoundary.tsx`, `MeshPage.tsx`, `MeshQuality.tsx`,
  `BoundaryConditionsTable.tsx`, `FunctionObjectsCard.tsx`, `RunSettingsCard.tsx`,
  `RunMonitoring.tsx`, `LogConsole.tsx`, `ResultsScene.tsx`, `LoginPage.tsx` «Password», testi
  di `ProjectCard`/`CardMenu`, toasts, `title` e `aria-label` in `Topbar.tsx` e varie).
- Il backend restituisce ~70 messaggi `HTTPException` in italiano; `api/client.ts` costruisce
  messaggi d'errore in italiano; `formatApiError` e gli eventi WebSocket (`useCaseEvents.ts`)
  non sono localizzati: in modalità EN gli errori arrivano in italiano. Il link «Aiuto» in
  `Topbar.tsx` punta sempre a `docs/it/README.md`.
- Fix: codici errore strutturati dal backend + mappatura i18n nel client; estrarre tutte le
  stringhe JSX restanti; test i18n che fallisce su testo letterale nei componenti (o regola
  eslint); rilevamento lingua da `navigator.language` (default IT) e docs URL per lingua.

**P1-9. Accoppiamento e duplicazione delle regole**
- Whitelist solver in tre punti: `backend/app/models.py:19`, `worker/tasks.py:43`,
  `frontend/src/features/projects/Dashboard.tsx:15` + `configMapping.ts`; comandi terminale in
  `backend/app/routers/terminal.py` e `worker/tasks.py:844`; `fsutil.py` duplicato tra backend
  e worker; regole di validazione Pydantic vs `configMapping.ts` manutenute a mano.
- `Dashboard.tsx` non elenca `interFoam` (9 solver nel backend/worker, 8 nella UI; il
  consiglio solver ne cita 6); aggiungere una fonte unica (endpoint `/api/meta`, generazione
  tipi da OpenAPI, package Python condiviso `common/` montato in entrambe le immagini) e test
  di parità tra liste.
- `worker/tasks.py` (906 righe) mescola mesh, run, terminale, export e bitmap: dividere in
  moduli (`mesh_pipeline.py`, `run_pipeline.py`, `postprocessing.py`, `terminal.py`) con test
  unitari mirati.

**P1-10. Prestazioni e limiti di scala**
- `results_service.py:74` `CACHE_MAXSIZE = 1`: una sola mesh in cache globale; due utenti su
  casi diversi si alternano caricando ogni volta centinaia di MB; ogni richiesta 3D (slice,
  clip, streamlines, isosurface) ricalcola senza cache HTTP (`no-store`) e senza timeout.
  Passare a cache LRU per caso con budget di memoria configurabile, lock per chiave e
  coalescing delle richieste concorrenti; test di concorrenza/memoria.
- Layout salva `runsQ` con polling ogni 10 s anche da fermo e 3 s in run, mentre la
  WebSocket esiste solo in `RunMonitoring`; `Dashboard` lancia una query a ogni tasto (nessun
  debounce); `GeometryPage`/altri usano `useViewportStore()` senza selettore; STL grande
  parsato sul thread principale (`STLLoader`); miniatura scaricata come blob per ogni card.
  Aggiungere debounce ricerca, selettori Zustand, cache/worker per STL, timing misurato.
- Upload: massimo 2 GB per file ma nessuna quota per caso/totale disco; `save_text_file`
  accetta payload arbitrario senza limite; `list_files` cammina ricorsivamente l'intero caso;
  ZIP esclude VTK/processor ma non log giganti. Aggiungere quota per caso e disco, limite body
  middleware, cleanup TTL schedulato (non solo all'avvio) e rispetto dei job in coda (P0-4).
- `count_cases`/`list_cases`/`find_case_for_job` O(n) cartelle/JSON: vedi P1-2.

#### P2 — Medi (completezza, verificabilità, documentazione, polish)

**P2-1. Funzionalità dichiarate ma incomplete/timide**
- `interFoam` è in `ALLOWED_SOLVERS`/template backend ma non è selezionabile dalla UI (lista
  solver Dashboard e consigli non lo includono; nessuna UI per frazioni/alpha/`setFields`).
  Decidere: esporlo con campi dedicati + test, oppure rimuoverlo dalla whitelist finché non è
  completo.
- `GeometryUpload.tsx:110` dichiara «STL, OBJ, STEP, VTK», ma l'analisi/riparazione backend
  gestisce solo STL (`allowed_geometry_extensions` default `.stl,.obj,.vtk,.vtp`; nessun
  parser STEP). Correggere il testo o implementare una conversione STEP (richiede una
  dipendenza CAD, oggi assente).
- GPU: `Dockerfile.gpu` esiste ma è dichiarato sperimentale («non costruita né eseguita»),
  fisso a Ubuntu 22.04/CUDA 13.5 mentre il worker normale è Ubuntu 26.04/Python 3.15; non
  compila cfMesh; `Dockerfile.gpu` e `Dockerfile` costruiscono OGL/OpenFOAM con script remoti
  non pinnati; `scripts/gpu_benchmark.py` non è mai stato eseguito. Aggiungere test/benchmark
  su macchina GPU, allineare base image, pinnare commit/dipendenze, documentare che senza
  immagine GPU il solver con `cuda` non parte.
- `RunsTable` non ha percentuale di avanzamento (backend restituisce solo step); mostrare
  iterazione/tempo dai residui o stimare la percentuale, evitare `progress: 0` fisso in
  `api/runs.ts`.
- Manca cambio password self-service, recupero admin se tutti gli account sono disabilitati
  (oggi serve editare `users.json` a mano), audit log di login/creazioni/cancellazioni/
  condivisioni, stato worker/queue/disk nella pagina Impostazioni.

**P2-2. Documentazione non allineata al codice**
- `docs/it/ARCHITECTURE.md` e `docs/en/ARCHITECTURE.md` dicono `python:3.12-slim`, worker
  `Ubuntu 22.04`, pin `vtk==9.3.1`/`pyvista==0.43.2`, ma i file reali sono
  `backend/Dockerfile` (`python:3.15-slim`, `node:26-slim`), `worker/Dockerfile`
  (`ubuntu:26.04`), requirements `vtk==9.7.2`/`pyvista==0.49.3`; la mappa security parla solo
  di API key, non di sessioni/ruoli; manca la configurazione Celery divisa e il nuovo flusso
  upload/file API. Aggiornare entrambe le lingue e aggiungere un test/check di coerenza
  minimo (versione Python/immagini/pin letti dai file reali o revisione obbligatoria in PR).
- `README.md:68` dice cfMesh «not in the worker image yet», `docs/it/README.md:34` dice che
  l'immagine non compila cfMesh, ma `worker/Dockerfile` lo compila e `docs/it/README.md:293`
  dice «cfMesh è supportato end-to-end»; allineare una sola verità. Verificare anche
  `TUTORIAL.md`, screenshot in `docs/images` e le voci su GPU/interFoam.
- `ROADMAP.md` è arrivato a ~100 KB con sezioni storiche e percentuali superate: mantenere in
  cima un indice e lo stato corrente (questo §11), spostare i cicli chiusi in un archivio
  (`docs/archive/ROADMAP-*.md`) o compattarli in una tabella.
- `docs/it/DEPLOY.md`/`docs/en/DEPLOY.md`: aggiungere procedura di backup/ripristino di
  `users.json`, rotazione `API_KEY`, revoca sessioni, limiti del rate limit dietro proxy.

**P2-3. Test e CI da rafforzare**
- Backend: copertura 88% con soglia 80%; `sessions.py` 70% e `security.py` 76% sono i file
  più scoperti. Alzare la soglia a 86% e aggiungere test per P0/P1 (file API, ultimo admin,
  upload atomico, coda, cleanup 403, header di sicurezza, sessione disabilitata/revoca,
  Celery scaduto, `find_case_for_job`).
- Integrazione OpenFOAM: oggi copre blockMesh/snappy + simpleFoam + VTK reale; mancano
  cfMesh, wedge, 2D, LES/DES (WALE/kOmegaSSTDES/SpalartAllmarasDES), interFoam, buoyant,
  rho*, pimple/MPI decompose/reconstruct. Aggiungere una matrice smoke (casi piccoli, timeout
  brevi) e fallire se i test vengono saltati in CI.
- E2E: 5 test con `AUTH_MODE=off`; aggiungere login/logout, creazione utente, ruoli,
  condivisione, ultimo admin, upload, dialogo con Escape/focus trap, mobile 390 px; axe su
  login, dialoghi, palette, menu progetto, tema scuro e inglese.
- Frontend: i 384 test sono un punto forte; aggiungere test per i bug P1 (persistence error,
  dialog accessibile, UsersCard/ShareDialog, LoginPage focus) mantenendo le soglie.
- Qualità Python: manca typecheck (mypy/pyright) e `ruff format --check`; dipendenze con
  range (`numpy>=2,<2.3` backend vs `>=2.5.5,<2.6` worker) senza lock unico; valutare
  `pip-compile`/hash lock e audit anche sulle PR (oggi `audit` solo schedule/manual).
- CI Docker: l'immagine worker (OpenFOAM + cfMesh) è costruita solo su push `main`; un errore
  di build cfMesh arriva su main prima di essere visto. Aggiungere build notturna/PR con cache
  o almeno smoke sul Dockerfile worker; testare `docker-compose.gpu.yml` su runner GPU
  dedicato o marcarlo chiaramente non verificato.

**P2-4. UX e polish minori**
- `CommandPalette.tsx:53`: «Nuovo Progetto» naviga solo a `/projects` invece di aprire il
  modale; «Avvia Simulazione» naviga a `/runs` senza avviare; implementare azioni reali o
  rinominare le voci.
- Dashboard: input di ricerca senza `aria-label`/`label`, vista griglia/lista non persistita,
  nessun ordinamento; ProjectCard: azioni non filtrate per proprietà; `ConfirmDialog` titolo
  hardcoded con nome progetto non tradotto.
- `ErrorBoundary` è montato solo attorno all'`<Outlet>` del progetto: un errore in Dashboard,
  Settings, Login o CommandPalette non è catturato; aggiungere boundary globale e pagina 404.
- Caricamenti/errori: `AuthGate` cattura qualsiasi errore di `/auth/session` come anonimo e
  lascia `required=false` (offline apre l'app invece di mostrare «server non raggiungibile»);
  mostrare stato offline con retry; timeout/abort per richieste lunghe; gestione 403/404
  uniforme con empty state contestuali.
- `files.py` accetta upload di estensioni arbitrarie in qualunque sottocartella (solo
  `.stl/.obj` sono filtrati); decidere policy per estensione/cartella e validare `config.json`
  anche via upload.
- Risultati: `validate`/`results` e analisi geometria sono sync in threadpool; con file grandi
  servono timeout e messaggi di errore; aggiungere indicatore di caricamento per campo/time.
- Nota positiva da mantenere: non introdurre nuove dipendenze senza necessità; il bundle
  iniziale è già lazy (~443 kB JS / 146 kB gzip) e le route pesanti sono separate.

---

### 11.4 Piano di lavoro consigliato (ordine, file, criteri di done)

#### Onda 0 — P0, da fare subito (stima 1–2 giorni)
| ID | Intervento | File principali | Test / Done |
|---|---|---|---|
| 0.1 | Proteggere metadati nel file API | `backend/app/routers/files.py`, `backend/app/security.py` | shared user 403 su PUT/DELETE/upload `case.json`; `config.json` non sovrascrivibile via upload; test esistenti verdi |
| 0.2 | Fix ultimo admin | `backend/app/users.py`, `backend/app/routers/users.py` | 422 su disable/demote/delete ultimo admin; 200 con bootstrap o secondo admin; test con e senza `AUTH_PASSWORD` |
| 0.3 | Upload atomico | `backend/app/routers/files.py` | upload interrotto/413 conserva il file vecchio; nessun `.part` residuo; test dimensione |
| 0.4 | Prenotazione job in coda | `backend/app/routers/jobs.py`, `backend/app/routers/cases.py`, `worker/tasks.py`, `worker/case_lock.py` | secondo job/delete/edit/cleanup durante coda → 409; il worker riprende il lease; test con worker simulato |
| 0.5 | Cleanup solo admin | `backend/app/routers/cases.py` | utente standard → 403; admin → 200; test |

#### Onda 1 — P1 sicurezza, robustezza, UX (stima 4–7 giorni)
| ID | Intervento | File principali | Test / Done |
|---|---|---|---|
| 1.1 | Celery unico + persistenza stato run | `backend/app/celery_app.py`, `worker/tasks.py`, `backend/app/routers/jobs.py`, `backend/app/case_series.py` | `acks_late` attivo nel worker; run oltre 24 h mostrano stato reale; delete di run scaduta funziona; riconciliazione all'avvio; test meta mancante |
| 1.2 | Cache Redis/utenti + indice job/casi | `backend/app/sessions.py`, `backend/app/users.py`, `backend/app/security.py`, `backend/app/routers/cases.py` | nessun `PING`/lettura `users.json` per richiesta; `find_case_for_job` O(1); invalidazione su scrittura; benchmark prima/dopo registrato |
| 1.3 | Hardening auth/prod | `backend/app/main.py`, `sessions.py`, `security.py`, `users.py`, `routers/auth.py`, `config.py` | header di sicurezza presenti; `users.json` corrotto non apre l'app; sessione utente disabilitato non autenticata; cambio password revoca sessioni; test rate limit proxy; check produzione completo |
| 1.4 | Autosave/idratazione robusti | `frontend/src/hooks/useProjectPersistence.ts`, `stores/wizardStore.ts` | errore caricamento mostra retry e non sovrascrive; salvataggio ha retry/indicatore; flush su pagehide; cambio progetto rapido non perde dati; test |
| 1.5 | Errori progetto + passi reali | `frontend/src/components/layout/ProjectLayout.tsx`, `features/projects/*` | 403/404/rete mostrano errore e retry; stato passi derivato da config/mesh/file/run; test |
| 1.6 | Dialoghi/menu/resizer accessibili | `components/ui/Dialog.tsx`, `ConfirmDialog.tsx`, `ProjectCard.tsx`, `ProjectLayout.tsx`, `Topbar.tsx`, `GeometryUpload.tsx`, `LoginPage.tsx` | focus trap/restore, Escape, `role=dialog`/`aria-modal`, menu con frecce, resizer con tastiera, label su icone; test axe su dialoghi/login/mobile |
| 1.7 | UI utenti e condivisione completa | `features/settings/UsersCard.tsx`, `SettingsPage.tsx`, `components/layout/ShareDialog.tsx`, `api/users.ts` | modifica ruolo/reset password; conferma eliminazione/disattivazione; autoprotezione; escludere disabilitati; testi auth corretti; test |
| 1.8 | i18n completo + errori strutturati | `frontend/src/i18n/index.ts`, componenti elencati in P1-8, `api/client.ts`, backend routers | nessun testo italiano hardcoded nei componenti; errori backend con codice traducibili; test i18n anti-regressione; docs URL per lingua |
| 1.9 | Contratto unico e split worker | `backend/app/models.py`, `worker/tasks.py`, `frontend/src/lib/configMapping.ts`, `Dashboard.tsx`, `terminal.py` | `/api/meta` o package condiviso; parità whitelist testata; worker diviso in moduli; test |
| 1.10 | Prestazioni risultati e limiti | `backend/app/results_service.py`, `backend/app/config.py`, `files.py`, `Dashboard.tsx` | cache LRU per caso con budget; quota upload/caso; debounce ricerca; test concorrenza/memoria; tempi misurati |

#### Onda 2 — P2 completezza, verifica, documentazione (stima 4–8 giorni)
| ID | Intervento | File principali | Test / Done |
|---|---|---|---|
| 2.1 | Matrice OpenFOAM reale | `backend/tests/integration/*`, `.github/workflows/ci.yml` | test smoke per blockMesh/2D/wedge/snappy/cfMesh/LES/DES/interFoam/buoyant/rho/pimple+MPI; nessuno skip ingiustificato |
| 2.2 | E2E autenticazione e accessibilità | `frontend/e2e/*`, `playwright.config.ts` | login/logout, ruoli, condivisione, upload, dialoghi, mobile; axe su login/dialoghi/palette |
| 2.3 | Documentazione allineata | `docs/it|en/ARCHITECTURE.md`, `README.md`, `docs/it|en/README.md`, `DEPLOY.md`, `TUTORIAL.md` | versioni immagini/requisiti coerenti con i file reali; cfMesh senza contraddizioni; backup/ripristino utenti |
| 2.4 | GPU verificata o declassata | `worker/Dockerfile.gpu`, `docker-compose.gpu.yml`, `scripts/gpu_benchmark.py`, `docs` | build su runner GPU; benchmark `none` vs `omp` vs `cuda` riportato nel roadmap; altrimenti etichettare chiaramente come non supportata e non mostrarla di default |
| 2.5 | Completezza funzioni dichiarate | `backend/app/models.py`, `frontend/src/features/...`, `GeometryUpload.tsx` | decisione esplicita su interFoam e STEP; UI coerente; test |
| 2.6 | Osservabilità e manutenzione | `main.py`, `celery_app.py`, `worker/tasks.py`, docs | `/health` con worker/queue/disk; log strutturato con request id; audit log admin; pulizia TTL schedulata; migrazioni schema `case.json` |
| 2.7 | Qualità Python e dipendenze | requirements, CI | mypy/pyright, ruff format check, lock dipendenze, audit anche su PR |

### 11.5 Rischi e decisioni aperte

1. **Persistenza**: filesystem + JSON è semplice e trasparente, ma senza indice e migrazioni
   non regge >100 casi / multiutente intenso. Decisione consigliata: mantenere i file OpenFOAM
   su disco ma spostare metadati (casi, run, utenti, condivisioni) in SQLite con transazioni
   e indici; Redis resta per lock/eventi/sessioni. Se si resta su JSON, servono lock di
   processo, indice rigenerabile e schema version obbligatorio.
2. **Duplicazione voluta**: le whitelist duplicate sono una difesa in profondità utile, ma
   vanno generate da un'unica sorgente o testate per parità; non lasciare tre copie manuali.
3. **Priorità**: P0-1/P0-2/P0-4 sono bloccanti per un deploy multiutente; P1-1/P1-2 sono i
   prossimi per stabilità nel tempo e costo per richiesta. La GPU e interFoam non devono
   bloccare la chiusura dei P0.
4. **Verifica reale**: tutto ciò che riguarda Docker, OpenFOAM, cfMesh e GPU va verificato su
   macchina con Docker/GPU; questa VM non li esegue. Non dichiarare risolto un punto P2-1/P2-4
   senza build e run reali.

### 11.6 Stato aggiornato

- **Complessivo: 80%** (da 94% «funzionale» dei cicli precedenti; il calo è dovuto ai criteri
  più severi, non a regressioni di feature).
- **Demo single-user / flusso CFD**: ~89% — usabile end-to-end con OpenFOAM reale su macchina
  Docker; restano i P0/P1 di robustezza.
- **Pronto per produzione multiutente**: ~74% — dopo Onda 0 + 1.3 + 1.6 + 1.8 si sale
  ragionevolmente a ~88–90%; dopo Onda 2 a ~94–95%.
- **Scala / affidabilità su macchina condivisa**: ~66% — servono Onda 1.2/1.10 e 2.6.

Prossimo ciclo consigliato: **Onda 0 completa** + **1.1 (Celery/stato run)** + **1.4/1.5/1.6**
(autosave, errori progetto, dialoghi accessibili), con test di regressione per ogni P0/P1.

---

## 12° ciclo — Chiusura dei cinque P0 dell'audit (16/12/2026)

I cinque problemi bloccanti della sezione 11.3 (P0-1 … P0-5) sono stati corretti nel codice:

- **P0-1** `files.py`: `case.json` non è più scrivibile/caricabile/cancellabile dal file API (403);
  `config.json` non è più caricabile via upload (400); resta solo `PUT .../text/config.json` con
  validazione `CaseConfig`.
- **P0-2** `users.py`: controllo dell'ultimo admin sullo stato in memoria, copre disable e declassazione,
  conta il bootstrap quando non oscurato; 422 se resterebbe zero admin attivi.
- **P0-3** `files.py`: upload su file temporaneo con `fsync`, permessi preservati e `os.replace` atomico;
  un upload fallito non distrugge il file precedente e non lascia file temporanei.
- **P0-4** `jobs.py` + `terminal.py` + `worker/case_lock.py`: marcatore `queued` su `lock:case:<id>` per
  tutti i job accodati (run, mesh, terminale), sostituito dal token del worker all'avvio; il caso resta
  occupato finché il job non parte. Cancel ed errore di dispatch rilasciano il marcatore; TTL di sicurezza
  di un'ora.
- **P0-5** `cases.py`: `POST /api/cases/cleanup` richiede ruolo `admin`.

Test di regressione aggiunti in `test_files.py`, `test_jobs.py`, `test_users_roles.py`. Suite backend:
294 passati, 5 saltati.

---

## 13° ciclo — P1-1 e P1-2 senza VM di laboratorio (17/12/2026)

Sono stati chiusi i due P1 che non richiedono OpenFOAM/Docker/GPU:

- **P1-1 — configurazione Celery unica e storico run persistente**
  - `worker/tasks.py` allinea esplicitamente la configurazione Celery a `backend/app/celery_app.py`:
    `task_acks_late=True`, `task_time_limit`/`task_soft_time_limit`, `worker_prefetch_multiplier=1`,
    serializzatore JSON, `task_track_started=True` e `result_expires` configurabile (default 7 giorni,
    `RESULT_EXPIRES_SECONDS` nel worker e `result_expires_seconds` in `Settings`).
  - il worker scrive in `case.json` della run `status`, `finished_at` e `error` alla conclusione
    (`completed`/`failed`/`cancelled`, compreso il cancel cooperativo); anche il cancel di un job in coda
    aggiorna subito lo storico.
  - `GET /api/jobs/case/{id}/runs` usa lo stato terminale persistito quando il result backend Redis è
    scaduto o assente. All'avvio `reconcile_run_history()` copia i meta Celery terminali in `case.json`
    e segna `failed` le run perse (senza meta e senza lock), senza toccare job in coda o in corso.
  - `DELETE /api/jobs/case/{id}/runs/{run_id}` elimina anche run scadute con meta Redis `PENDING`
    stantio, ma rifiuta ancora run attive o in coda.
- **P1-2 — meno lavoro Redis e utenti per richiesta**
  - `sessions.py`: client Redis modulo-level con pool e PING con cache di 5 s; `jobs.py` riusa un client
    per URL; `/api/health` usa lo stesso client.
  - `users.py`: cache di `users.json` invalidata da mtime/size/inode e aggiornata a ogni scrittura;
    sessione e controllo ruoli non rileggono più il file a ogni richiesta.
  - indice Redis hash `job:case-index` scritto da `record_run`, letto in O(1) da
    `security.find_case_for_job` e rimosso con `delete_run`; se manca, fallback alla scansione dei
    `case.json` con ripopolamento dell'indice.
- **Test**: nuovi test in `backend/tests/test_jobs.py`, `test_auth.py`, `test_users_roles.py`,
  `worker/tests/test_tasks.py`.
- **Misure**: micro-benchmark locale (100 richieste `GET /api/cases/` autenticate, utenti reali e
  fakeredis): prima 100 PING Redis e 100 riletture di `users.json` (~0,32 s); dopo 0 PING e 0 letture
  disco di `users.json` (~0,26–0,29 s). Il tempo include l'overhead di TestClient: il dato utile è il
  numero di operazioni evitate.
- **Suite**: backend 305 passati / 5 saltati; worker 106 passati / 1 saltato; ruff pulito sui file
  modificati.
- **Non verificato qui**: worker reale con Redis/Celery, build Docker, OpenFOAM/GPU. Gli altri P1
  (hardening auth/prod, autosave UI, accessibilità, i18n) restano aperti.

---

## 14° ciclo — Race case.json e indice metadati per list_cases (17/12/2026)

- Lock su file (`case_json_lock`) attorno a ogni read-modify-write di `case.json`
  (API e worker), rientrante nello stesso thread.
- Cache dei metadati per caso con invalidazione per stat in `routers/cases.py`.
- Indice Redis `case:metadata-index` con ricostruzione di fallback.
- Test: `test_list_cases_cache_avoids_repeated_disk_reads`,
  `test_list_cases_cache_reloads_when_case_changes`.
- Suite: backend 307 passati/5 saltati; worker 106 passati/1 saltato; ruff pulito.

---

## 15° ciclo — Audit completo di codice, architettura, UI e UX (18/12/2026)

Terzo audit con criteri severi (dopo 11°, 12°-14° ciclo). Legge il codice su `main` @ `92a7987`,
misura le suite eseguibili in questa VM e aggiorna lo stato reale. Le sezioni 11.x restano il
riferimento per il metodo; questo ciclo **verifica che cosa è ancora aperto** dopo i P0 chiusi
(12° ciclo), P1-1/P1-2 (13° ciclo) e race/indice su `case.json` (14° ciclo).

### 15.1 Percentuali

| Area | Peso | 11° ciclo | **Oggi** | Perché |
|---|---:|---:|---:|---|
| Funzionalità / copertura CFD | 15% | 84% | **85%** | Storico run affidabile; restano interFoam non esposto, STEP non supportato, GPU non misurata. |
| Backend / API / sicurezza | 15% | 80% | **86%** | Chiusi P0-1…P0-5 e P1-2 (metadati, upload atomico, coda, cleanup admin, cache/indici). Resta P1-3 (hardening auth/prod) quasi tutto aperto. |
| Worker / pipeline OpenFOAM | 10% | 78% | **84%** | Celery allineato, stato run persistito e riconciliato, lease in coda, lock Redis. Test reali solo blockMesh/snappy/simpleFoam; worker monolitico 994 righe. |
| Architettura / modello dati | 10% | 72% | **78%** | Lock file `case.json`, cache e indice metadati, indice job Redis. Ancora JSON su disco, nessuna migrazione di schema, whitelist e `fsutil` duplicati. |
| Frontend / qualità del codice | 10% | 84% | **84%** | Invariato: 32 `any`, niente tipi da OpenAPI, autosave fragile, gestione errori parziale. |
| UI / UX | 15% | 80% | **81%** | Nessuna modifica UI in 13°/14° ciclo; restano P1-4/P1-5/P1-6/P1-7 aperti. |
| Accessibilità | 5% | 76% | **76%** | Dialog custom senza ruolo/focus trap/Escape, menu progetto e resizer non da tastiera, login con focus e alert mancanti. |
| Test / CI | 10% | 88% | **89%** | +13 test backend, +4 worker; niente test reali per cfMesh/LES/wedge/interFoam/GPU, nessun typecheck Python, e2e solo `AUTH_MODE=off`. |
| Prestazioni / scalabilità | 5% | 65% | **75%** | Redis/PING cachati, utenti cachati, indice job O(1), indice+cache casi. Restano cache risultati a 1 mesh, ricerca senza debounce, upload senza quota. |
| Documentazione | 5% | 78% | **78%** | Ancora divergenze: API senza `/api/auth`, ARCHITECTURE con versioni vecchie, cfMesh contraddittorio, ROADMAP molto lunga. |
| **Totale ponderato** | **100%** | **80%** | **83%** | Media pesata 82,75. |

Tre letture, tutte vere:

* **Motore / flusso CFD**: **~92%** — un utente esperto completa il giro con OpenFOAM reale.
* **Pronto per produzione multiutente**: **~82%** — i P0 sono chiusi, ma mancano hardening auth, autosave robusto, errori progetto e dialoghi accessibili.
* **Scala / concorrenza**: **~76%** — indici e cache tolgono il lavoro per-richiesta, ma restano lock/cache risultati e limiti di disco.

Il +3% rispetto all'80% dell'11° ciclo viene dai P0 chiusi, da Celery/storico run e dalle
prestazioni per-richiesta; **non** da P1-3…P1-10, che restano aperti.

### 15.2 Misure eseguite oggi

| Controllo | Comando | Esito |
|---|---|---|
| Test backend | `/tmp/ofw-venv/bin/python -m pytest backend/tests -q` | ✅ **307 passati, 5 saltati** (13,1 s) |
| Test worker | `cd worker && /tmp/ofw-venv/bin/python -m pytest tests -q` | ✅ **106 passati, 1 saltato** (5,8 s) |
| Lint Python | `/tmp/ofw-venv/bin/ruff check backend worker` | ✅ 0 errori |
| Test/typecheck/lint frontend | — | ⚠️ non rieseguiti: `frontend/node_modules` non installato qui. Ultimo dato: 50 file / 384 test, copertura 97,21 / 88,97 / 96,87 / 97,88 (16/12) |
| Build Docker, OpenFOAM reale, cfMesh, GPU, browser | — | ⚠️ non eseguibili in questa VM (niente Docker/OpenFOAM/GPU/Chromium) |
| Lettura codice | file mirati in `backend/app`, `worker`, `frontend/src`, `.github`, `docs` | ✅ usata per le evidenze sotto |

### 15.3 Cosa è solido (confermato, non va rifatto)

* **P0 chiusi e testati**: `case.json` protetto dal file API (403), ultimo admin protetto su
  disable/demote/delete, upload atomico con tmp + `fsync` + `os.replace`, lease `queued` su
  `lock:case:<id>`, cleanup solo admin.
* **Stato run persistente**: `worker/tasks.py::record_run_outcome`, `_run_with_outcome`,
  `reconcile_run_history()`, `archive_run_results`; `list_runs` usa lo stato terminale se Redis
  è scaduto; `delete_run` rifiuta solo run attive/in coda.
* **Lavoro per-richiesta ridotto**: client Redis modulo-level con pool e PING cachato 5 s
  (`sessions.py`), cache `users.json` su `(inode, mtime_ns, size)` (`users.py`), indice Redis
  `job:case-index` (`security.find_case_for_job`), indice `case:metadata-index` + cache per caso
  (`routers/cases.py`), lock `case_json_lock` su ogni read-modify-write.
* **Sicurezza di base**: comandi/worker con argv e whitelist, `safe_join`, scrypt, cookie
  HttpOnly/SameSite=Lax, login rate-limited, API key fuori dal bundle.
* **Qualità frontend**: route lazy, tema chiaro/scuro, error boundary nel workspace, i18n con
  1.139 chiamate `t()`, 384 test (ultimo dato), Playwright+axe in CI.

### 15.4 Cosa manca (funzioni non presenti)

1. **Interfaccia per interFoam**: `interFoam` è in `ALLOWED_SOLVERS` (backend/worker) ma non
   nella lista solver della Dashboard (`SOLVERS`, 8 voci) e non esistono UI per `alpha.water`,
   `setFields`, frazioni. Decidere: esporlo con campi dedicati + test o togliere il solver dalla
   whitelist.
2. **STEP/STP**: `GeometryUpload.tsx:110` dichiara «STL, OBJ, STEP, VTK», ma
   `allowed_geometry_extensions` è `.stl,.obj,.vtk,.vtp` e non esiste parser STEP. Correggere il
   testo o aggiungere conversione (dipendenza CAD assente).
3. **GPU verificata**: `worker/Dockerfile.gpu` è sperimentale (Ubuntu 22.04/CUDA 13.5, non
   compila cfMesh, script remoti non pinnati) e `scripts/gpu_benchmark.py` non è mai stato
   eseguito con numeri reali.
4. **cfMesh verificato**: compilato in `worker/Dockerfile`, ma nessun run reale su STL demo con
   `checkMesh` > 0 celle; nessun test di integrazione.
5. **Osservabilità**: `/api/health` risponde solo `status/version/redis/auth_required`; mancano
   stato worker/coda/spazio disco, log strutturato con request id, audit log admin.
6. **Cambio password self-service e recupero admin** se tutti gli account sono disabilitati
   (oggi serve editare `users.json`).
7. **Pulizia TTL schedulata**: `CASE_TTL_DAYS` gira solo all'avvio e via `POST /api/cases/cleanup`
   admin; nessun job periodico.
8. **Quota per caso e per disco**: `max_upload_mb=2048` per file, nessun tetto totale né
   controllo dello spazio libero.
9. **Matrice OpenFOAM reale**: integrazione copre blockMesh/snappyHexMesh/simpleFoam/VTK; mancano
   cfMesh, wedge, 2D, LES/DES (WALE/Smagorinsky/kOmegaSSTDES/SpalartAllmarasDES), interFoam,
   buoyant, rho*, pimple + MPI decompose/reconstruct.
10. **E2E autenticato**: il job e2e avvia il backend con `AUTH_MODE=off` e senza Redis; login,
    ruoli, condivisione, upload, dialoghi con Escape/focus trap e mobile non sono in CI.
11. **Qualità Python**: mancano typecheck (mypy/pyright) e `ruff format --check`; `numpy` ha range
    diversi tra backend (`>=2,<2.3`) e worker (`>=2.5.5,<2.6`); audit dipendenze solo programmato,
    non sulle PR.
12. **Build Docker del worker su PR**: il job di build completo gira solo su `main`; un errore di
    build cfMesh non viene visto prima del merge.

### 15.5 Cosa è incompleto (verificato leggendo il codice)

#### P1-A · Hardening autenticazione e produzione (P1-3, aperto)

* `backend/app/main.py`: nessun middleware di header di sicurezza (X-Content-Type-Options,
  X-Frame-Options, Referrer-Policy, CSP/HSTS); `/docs` e `/openapi.json` restano esposti anche in
  produzione; nessun `Cache-Control` esplicito su `index.html`/asset.
* `check_production_settings()` richiede `API_KEY` ma **non** richiede almeno un account o
  `AUTH_PASSWORD`; non impone `SESSION_COOKIE_SECURE` dietro HTTPS. Con `API_KEY` ma senza
  credenziali la UI non può fare login.
* `backend/app/users.py::_load`: JSON corrotto/illeggibile → `[]`. Con `AUTH_MODE=auto` e nessuna
  password env, `auth_enabled()` diventa falso e l'app si apre (fail-open). Serve fail-closed con
  errore/log e backup.
* `backend/app/routers/auth.py::current_session`: usa `get_session` + `role_for` senza
  `_session_identity`; un utente disattivato/eliminato con cookie ancora valido vede
  `authenticated=true` e il ruolo vecchio (le API poi rispondono 401/403). Allineare a
  `_session_identity`.
* Cambio password (`users.update_user`) non revoca le sessioni esistenti: manca un epoch/versione
  di autenticazione o un indice sessioni per utente; il logout di un dispositivo non è coordinato.
* Rate limit login per IP (`auth.py::_client_key`): dietro reverse proxy tutti i client hanno
  l'IP del proxy → 10 tentativi falliti bloccano tutti per 5 minuti. Serve configurazione proxy
  fidato + limite combinato IP/username con backoff.
* CSRF: cookie `SameSite=Lax` senza verifica `Origin`/`Sec-Fetch-Site` o token CSRF sulle
  mutazioni; `API_KEY` dà sempre identità admin piena, senza scope né audit.

#### P1-B · Autosave, idratazione e stato progetto (P1-4, P1-5, aperti)

* `frontend/src/hooks/useProjectPersistence.ts`: il `catch` del caricamento tratta **qualsiasi**
  errore (500, rete, JSON invalido) come «nessun stato» e idrata i default; un errore temporaneo
  seguito da una modifica sovrascrive `ui_state.json` valido. Nessuno stato di errore/retry; il
  salvataggio fallito resta in errore finché non c'è un'altra modifica (nessun retry/backoff né
  pulsante); manca il flush su `pagehide`/`visibilitychange` con `keepalive` (debounce 1200 ms);
  su cambio progetto rapido il singolo ref `lastSaved`/`dirtyFor` può essere sovrascritto.
* `frontend/src/stores/wizardStore.ts::hydrate` ignora `state.version`: nessuna migrazione
  versionata di `ui_state.json`.
* `frontend/src/components/layout/ProjectLayout.tsx`: `isError || !data?.meta` → `<Navigate
  to="/projects" replace />` senza spiegazione (403, 404 e rete si presentano come «progetto
  sparito»). Stato passi ancora fuorviante: `physics` è `done` se `solver !== 'simpleFoam'`
  (un simpleFoam configurato resta «da fare»), `files: 'todo'` per costruzione e disegnato come
  passo; `geometry` è `done` solo se c'è un nome in `ui_state`, non se il file esiste; `mesh`
  dipende solo dalla query `meshReport`.
* `frontend/src/components/layout/CommandPalette.tsx`: «Nuovo Progetto» naviga a `/projects`
  invece di aprire il modale; «Avvia Simulazione» naviga alla pagina Runs senza avviare.

#### P1-C · Accessibilità di dialoghi, menu, resizer e login (P1-6, aperto)

* `frontend/src/components/ui/Dialog.tsx`: componenti custom senza `role="dialog"`,
  `aria-modal`, `aria-labelledby`, focus trap, focus restore, chiusura con Escape, portal né limite
  di altezza/scroll; solo il click sull'overlay chiude (anche durante un'operazione). Colpisce
  `ShareDialog`, `BCEditDialog`, `CommandPalette`, creazione progetto e dialoghi di modifica.
* `frontend/src/features/projects/ProjectCard.tsx`: `<CardMenu>` (pulsanti/menu) è dentro `<Link>`
  → HTML interattivo annidato; menu `role="menu"` chiuso solo `onMouseLeave` (niente Escape, click
  fuori, frecce); «Elimina» visibile anche a utenti condivisi non proprietari (fallisce 403);
  testi e toast hardcoded in italiano (`Duplica`, `Elimina`, «Progetto duplicato», ecc.).
* `frontend/src/components/layout/ProjectLayout.tsx`: resizer `role="separator"` senza `tabIndex`,
  `aria-valuenow` né gestione tastiera; `frontend/src/components/layout/Topbar.tsx`: bottoni
  icona (tema, aiuto, impostazioni, logout) con solo `title`, senza `aria-label` esplicito.
* `frontend/src/features/auth/LoginPage.tsx`: focus su `#login-password` con username vuoto;
  errore senza `role="alert"`/`aria-live`; etichetta «Password» hardcoded; nessun selettore
  lingua/tema prima del login (un utente inglese non può cambiare lingua).
* `frontend/src/styles/globals.css:69-70`: `--bad-strong` definito **due volte** in `.dark` (la
  seconda sovrascrive); rimuovere il duplicato e verificare axe su tutti gli stati.
* `AuthGate.tsx`: «Verifica della sessione…» non tradotto; nessuno stato di errore/retry se
  `/api/auth/session` non risponde (offline apre l'app o resta anonimo).

#### P1-D · UI utenti e condivisione (P1-7, aperto)

* `frontend/src/features/settings/UsersCard.tsx`: manca modifica ruolo e reset password (l'API
  `PATCH /users/{username}` li supporta); eliminazione al primo click senza `ConfirmDialog`;
  nessuna autoprotezione (disabilitare/eliminare il proprio account invalida la sessione);
  nessuna conferma/ultimo accesso; errore solo globale, non inline sul campo.
* `frontend/src/components/layout/ShareDialog.tsx`: filtra solo il proprietario, mostra e
  seleziona anche utenti disabilitati; nessun indicatore di caricamento della lista utenti.
* `frontend/src/features/settings/SettingsPage.tsx:112`: mostra «API key richiesta / nessuna API
  key» per `auth_required`, ma ora il requisito riguarda account/sessione. Aggiungere store
  sessioni, ruolo utente, scadenza sessione (`/auth/mode` restituisce `session_ttl_hours`, `store`).

#### P1-E · Internazionalizzazione ed errori (P1-8, aperto)

* 31 file TSX non usano `useI18n`; alcuni sono primitive senza testo (`Button`, `Card`, `Badge`,
  `SkeletonLoader`, `EmptyState`, `StatusBadge`, `Dialog`, `SceneUtils`), ma diversi contengono
  testo visibile: `ProjectCard`, `MeshPage`, `MeshQuality`, `RunMonitoring`, `FunctionObjectsCard`,
  `RunSettingsCard`, `ForcesCard`, `AuthGate`, `ErrorBoundary`, `LogConsole`, `ResultsScene`,
  `CompareChart`, `ForcesChart`, `ResidualsChart`, `ProjectViewport`, `STLModel`, `GLTFModel`.
* Backend: ~70 messaggi `HTTPException` in italiano; `api/client.ts`, `formatApiError` e gli
  eventi WebSocket (`useCaseEvents.ts`) non sono localizzati: in inglese gli errori restano
  italiani. Serve codice errore strutturato + mappatura i18n, oppure messaggi bilingui.
* `Topbar.tsx`: `DOCS_URL` punta sempre a `docs/it/README.md` anche in inglese.
* Manca rilevamento lingua da `navigator.language` (default IT resta ok) e test anti-regressione
  su stringhe letterali nei componenti.

#### P1-F · Accoppiamento e duplicazione delle regole (P1-9, aperto)

* Whitelist solver in tre punti: `backend/app/models.py:18`, `worker/tasks.py:44`,
  `frontend/src/features/projects/Dashboard.tsx:14` (+ `configMapping.ts`); la Dashboard ha 8
  solver, backend/worker 9 (manca `interFoam`).
* Comandi terminale duplicati (`backend/app/routers/terminal.py:16`, `worker/tasks.py:928`);
  `fsutil.py` duplicato tra backend e worker; regole Pydantic vs `configMapping.ts` mantenute a mano.
* `worker/tasks.py` (994 righe) mescola mesh, run, terminale, export, bitmap; utile dividerlo in
  `mesh_pipeline.py`, `run_pipeline.py`, `postprocessing.py`, `terminal.py` con test mirati.

#### P1-G · Prestazioni e limiti di scala (P1-10, parzialmente aperto)

* `backend/app/results_service.py:74`: `CACHE_MAXSIZE = 1` — una sola mesh in cache globale;
  due utenti su casi diversi si alternano ricaricando centinaia di MB; ogni richiesta 3D
  ricalcola senza cache HTTP (`Cache-Control: no-store` in `routers/results.py`) e senza timeout.
* `Dashboard.tsx`: la ricerca aggiorna la query string a ogni tasto (nessun debounce) → una
  richiesta per carattere; STL grande parsato sul thread principale (`STLLoader`); miniatura
  scaricata come blob per ogni card.
* `files.py`: `list_files` cammina ricorsivamente il caso; upload senza quota per caso/disco;
  `save_text_file` accetta payload arbitrario (limite presente, ma nessuna quota).
* `cases.py::count_cases` scorre ancora la directory (triviale con `MAX_CASES=100`, ma O(n) se il
  limite sale); `list_cases` ora usa cache+indice con fallback (chiuso il punto E7 del 4° audit).

#### P2 — Verifiche, documentazione, polish

* **Documentazione non allineata**: `docs/*/API.md` → **0** occorrenze di `/api/auth` (mancano
  `mode`, `login`, `logout`, `session`); `docs/it/ARCHITECTURE.md:24-25` dice `python:3.12-slim`
  e `Ubuntu 22.04`, mentre i Dockerfile reali usano `python:3.15-slim` e `ubuntu:26.04`; righe
  85-86 citano `vtk==9.3.1`/`pyvista==0.43.2` contro `vtk==9.7.2`/`pyvista==0.49.3`; la mappa
  security parla solo di API key, non di sessioni/ruoli.
* **cfMesh contraddittorio**: `README.md:68` dice «not in the worker image yet»; `docs/it/README.md:34`
  dice che l'immagine non compila cfMesh, ma `:293` dice «supportato end-to-end» e
  `worker/Dockerfile` lo compila. Una sola verità (e la build reale ancora da verificare).
* **ROADMAP** ~145 KB: tenere in cima indice + stato corrente; spostare i cicli chiusi in
  `docs/archive/ROADMAP-*.md` o compattarli in tabella.
* **DEPLOY**: aggiungere backup/ripristino `users.json`, rotazione `API_KEY`, revoca sessioni,
  limiti del rate limit dietro proxy.
* **Test e CI**: backend copertura con soglia 80 (misurata ~88%), `sessions.py`/`security.py` i file
  più scoperti; frontend soglie 96/87/96/97; manca mypy/pyright, `ruff format --check`, lock
  dipendenze, audit su PR, build worker su PR.
* **Risultati**: `validate`/`results` e analisi geometria sono sync nel threadpool; con file
  grandi servono timeout e messaggi d'errore; caricamento per campo/time.
* **Pulizia postProcessing**: il cleanup TTL non tiene conto di `VTK/`/`processor*`/log giganti
  (lo ZIP li esclude già).

### 15.6 Cosa è inefficiente (misurato o evidente)

| # | Dove | Problema | Rimedio |
|---|---|---|---|
| E1 | `results_service.py:74`, `routers/results.py` | cache a **una** mesh + superficie ricalcolata a ogni slice/clip/streamline; `no-store` su tutto | cache LRU per caso con budget di memoria, lock per chiave, coalescing; superficie per (file, mtime); cache HTTP per gli asset immutabili |
| E2 | `Dashboard.tsx` | ricerca senza debounce: query a ogni tasto; 32 `any`; nessun tipo OpenAPI | `useDebouncedValue` ~250 ms; generare i tipi da `/openapi.json` o un contratto condiviso |
| E3 | `files.py` | `list_files` cammina tutto il caso; nessuna quota per caso/disco | parametro `prefix`/`depth`, quota caso+disco configurabile, errore 507 |
| E4 | `worker/tasks.py` | 994 righe in un modulo; whitelist duplicate a mano (solver, terminale); `fsutil` doppio | split in moduli + parità testata (o package `common/` montato in entrambe le immagini) |
| E5 | `cases.py::count_cases` | scansione directory per ogni create; `list_cases` con indice ma fallback scan | contatore/indice Redis o usare l'indice casi; ok con `MAX_CASES=100` finché resta basso |
| E6 | `main.py` | niente header di sicurezza né cache-control esplicito; `/docs` aperto in produzione | middleware header; disabilitare docs in prod (o proteggere); Cache-Control su index/asset |
| E7 | `worker/Dockerfile`, `Dockerfile.gpu` | script remoti non pinnati (repo OpenFOAM, clone OGL/cfMesh); GPU su base 22.04/CUDA 13.5 senza cfMesh | pinnare commit/tag, allineare base image GPU, build worker su PR |
| E8 | `users.py`, `sessions.py` | cambio password non revoca sessioni; rate limit per solo IP | epoch sessione per utente; proxy fidato + limite combinato IP/username |

### 15.7 Piano di lavoro, in ordine di esecuzione

Ordine: **A → B → C → D → E → F → (G/H)**. Ogni voce è chiusa solo con il test di
accettazione indicato. Fase G richiede macchina vera (Docker/OpenFOAM/GPU) e non è eseguibile
in questa VM.

#### Fase A — Sicurezza, sessioni e produzione (P1-3) · stima 2–3 giorni → 85%

**Stato: completata (18/12/2026).** Test di accettazione in `backend/tests/test_phase_a.py`
(e `test_settings.py` aggiornato): header, docs chiusi in prod, credenziali obbligatorie,
`users.json` fail-closed con backup `.corrupt`, `/auth/session` verificata, revoca sessioni con
`auth_version` (cambio password/ruolo/disattivazione), rate limit IP+username con proxy fidati
e backoff (`Retry-After`), CSRF con `Origin`/`Sec-Fetch-Site` + token doppio `ofweb_csrf` /
`X-CSRF-Token`.

| # | Task | File | Test di accettazione |
|---|---|---|---|
| A1 | Header di sicurezza (nosniff, X-Frame-Options, Referrer-Policy, CSP/HSTS in prod) + Cache-Control `no-store` su index e `immutable` su `/assets/*`; `/docs`/`openapi.json` chiusi in produzione | `backend/app/main.py` | pytest: header presenti su `/api/health` e `/`; prod senza `APP_ENV=production` docs 404 |
| A2 | `check_production_settings` richiede almeno una credenziale (account o `AUTH_PASSWORD`) oltre a `API_KEY`; warning/forza `SESSION_COOKIE_SECURE` dietro HTTPS | `main.py`, `config.py`, `.env.example` | pytest: prod senza credenziali → RuntimeError; con credenziali → avvio ok |
| A3 | `users._load` fail-closed su JSON corrotto: errore esplicito + backup `.corrupt` e log, mai `[]` silenzioso | `users.py` | pytest: file corrotto → `has_any_user`/`require_auth` non aprono l'app; backup creato |
| A4 | `/auth/session` usa `_session_identity`: utente disattivato/eliminato → `authenticated=false` | `routers/auth.py` | pytest: disabilita utente con cookie attivo → 200 con `authenticated=false`; API 401 |
| A5 | Revoca sessioni al cambio password/cambio ruolo: `auth_version` nel record utente e nella sessione, confronto in `_session_identity` | `users.py`, `sessions.py`, `security.py` | pytest: vecchio cookie → 401 dopo PATCH password; sessione di altro utente resta valida |
| A6 | Rate limit login: proxy fidati configurabili (`TRUSTED_PROXIES`) + limite combinato IP+username con backoff | `routers/auth.py`, `sessions.py`, `config.py` | pytest: IP diverso non bloccato; stesso username da IP diversi si somma; dietro proxy l'IP reale è usato se fidato |
| A7 | CSRF: verifica `Origin`/`Sec-Fetch-Site` sulle mutazioni + supporto token; `API_KEY` con scope/audit (o documentato come admin pieno) | `security.py`, `main.py` | pytest: POST cross-origin → 403; same-origin → ok; test esistenti verdi |

#### Fase B — Persistenza UI e flussi progetto (P1-4, P1-5) · stima 2–3 giorni → 87%

**Stato: completata (18/12/2026).** Test in `frontend/src/__tests__/phaseBCDE.test.tsx`
(e `Layout.test.tsx`/`Dashboard.test.tsx` aggiornati): 404 vs errore reale, retry/backoff +
Riprova, migrazione `version`, errore progetto con Riprova/link, passi da dati reali, palette.

| # | Task | File | Test di accettazione |
|---|---|---|---|
| B1 | Distinguere 404 (nuovo) da errore reale nel caricamento `ui_state.json`; stato errore con «Riprova»; mai idratare/sovrascrivere su errore | `useProjectPersistence.ts`, `ProjectLayout.tsx` | vitest: 500/rete → stato errore, `ui_state.json` non sovrascritto; 404 → default |
| B2 | Salvataggio con retry/backoff + indicatore/pulsante manuale; coda per progetto; flush su `pagehide`/`visibilitychange` con `keepalive` | `useProjectPersistence.ts` | vitest: errore poi successo → salvato; cambio progetto rapido non mischia i payload; `pagehide` invia |
| B3 | Versionamento e migrazione di `ui_state.json` (`hydrate` legge `version`) | `wizardStore.ts` | vitest: stato v0 → v1 senza perdere campi; versione ignota → default sicuri |
| B4 | Errore progetto dedicato (403/404/rete) con messaggio, «Riprova» e link Progetti | `ProjectLayout.tsx` | vitest: 403/404/rete mostrano errore, non redirect silenzioso |
| B5 | Stato passi derivato da dati reali: `physics` da config/physics (non `solver !== simpleFoam`), `geometry` solo se file esiste, `mesh` da report+valid, `files` informativo senza pallino | `ProjectLayout.tsx`, `api/cases` | vitest: simpleFoam configurato → done; file geometria cancellato → todo; files senza stato |
| B6 | Command palette: «Nuovo Progetto» apre il modale (store condiviso); «Avvia Simulazione» avvia davvero o si rinomina | `CommandPalette.tsx`, `Dashboard.tsx`, store | vitest: azione apre modale / chiama run |

#### Fase C — Accessibilità e UI utenti/condivisione (P1-6, P1-7) · stima 2–3 giorni → 89%

**Stato: completata (18/12/2026).** Dialog con portal/focus trap, card menu da tastiera,
resizer accessibile, login con alert e selettori lingua/tema, AuthGate offline, UsersCard
completa (ruolo/password/conferme/autoprotezione), ShareDialog, SettingsPage con sessione.
Test aggiornati in `Auth`, `UsersCard`, `SettingsPage`, `Layout`, `uiPrimitives`.

| # | Task | File | Test di accettazione |
|---|---|---|---|
| C1 | Dialog accessibile: portal, `role="dialog"`, `aria-modal`, `aria-labelledby`, focus trap/restore, Escape, click sfondo solo se non busy; altezza max con scroll | `components/ui/Dialog.tsx` (o `@radix-ui/react-dialog` se già nel progetto) | vitest: Tab non esce, Escape chiude, focus torna al trigger; axe 0 violazioni su Dialog/ShareDialog/BCEditDialog/palette |
| C2 | Card menu fuori dal `<Link>`, navigabile da tastiera (frecce/Escape/click fuori), azioni filtrate per proprietà, testi via `t()` | `ProjectCard.tsx` | vitest: menu da tastiera; utente condiviso non vede Elimina; axe ok |
| C3 | Resizer accessibile (`tabIndex`, `aria-valuenow/min/max`, frecce, Home/End); `aria-label` su tutti i bottoni icona della Topbar | `ProjectLayout.tsx`, `Topbar.tsx` | vitest: tastiera cambia larghezza; ogni button ha nome accessibile |
| C4 | Login: focus su username (o primo campo vuoto), errore `role="alert"`/`aria-live`, «Password» via `t()`, selettori lingua/tema anche da sloggati | `LoginPage.tsx` | vitest: focus username; alert annunciato; cambio lingua prima del login |
| C5 | Rimuovere `--bad-strong` duplicato in `.dark`, token scuro unico per testo su fondo chiaro | `styles/globals.css` | axe contrasto ≥ 4,5:1 su tutte le viste, tema chiaro/scuro |
| C6 | AuthGate: testo tradotto, stato offline con messaggio e retry (non aprire l'app se la sessione non è verificabile) | `AuthGate.tsx`, `authStore.ts` | vitest: `/auth/session` 502 → messaggio + Riprova; ok → app |
| C7 | UsersCard: modifica ruolo, reset password, `ConfirmDialog` per eliminazione/disattivazione, autoprotezione, conferma/feedback inline | `UsersCard.tsx`, `api/users.ts` | vitest: cambio ruolo/password; elimina passa da conferma; proprio account non eliminabile |
| C8 | ShareDialog: escludere/etichettare disabilitati, caricamento lista, Escape (da C1) | `ShareDialog.tsx` | vitest: disabilitato non selezionabile; spinner; lista vuota ok |
| C9 | SettingsPage: testi auth corretti (sessione/account, non «API key»), mostrare store sessioni, ruolo, scadenza | `SettingsPage.tsx` | vitest: `auth_required=true` → testo sessione/account; store e TTL visibili |

#### Fase D — i18n ed errori strutturati (P1-8) · stima 2 giorni → 90%

**Stato: completata (18/12/2026).** Stringhe visibili avvolte in `t()` con chiavi EN,
titolo/aria-label Topbar, `docsUrl(language)`, errori `{detail,message,code,params}` con
`ApiError`/`infer_code` e traduzione lato client (`lib/apiErrors.ts`), eventi WS localizzati.
Test: `i18n.test.ts`, `phaseBCDE.test.tsx`, `backend/tests/test_phase_b_e.py`.

| # | Task | File | Test di accettazione |
|---|---|---|---|
| D1 | Estrarre le stringhe visibili restanti (`ProjectCard`, `MeshPage`, `MeshQuality`, `RunMonitoring`, `FunctionObjectsCard`, `RunSettingsCard`, `ForcesCard`, `AuthGate`, `ErrorBoundary`, `LogConsole`, `ResultsScene`, chart, viewport) e il titolo/aria-label della Topbar | file elencati, `i18n/index.ts` | `i18n.test.ts` verde; test che nessun TSX con testo visibile resti fuori da `t()` (allowlist per primitive) |
| D2 | Errori strutturati: il backend restituisce `{code, message, params}` (o header codice) e il client mappa codici → messaggi IT/EN; `formatApiError` e WebSocket localizzati | `routers/*`, `api/client.ts`, `useCaseEvents.ts`, `i18n/index.ts` | pytest: errore ha codice stabile; vitest: stesso errore in IT/EN |
| D3 | `DOCS_URL` per lingua (`docs/it` vs `docs/en`), rilevamento opzionale da `navigator.language` (default IT) | `Topbar.tsx`, `i18n/index.ts` | vitest: lingua EN → link docs/en |

#### Fase E — Contratto unico, split worker, prestazioni (P1-9, P1-10) · stima 3–4 giorni → 92%

**Stato: completata (18/12/2026).** `backend/app/constants.py` + `/api/meta`, parità con
`worker/constants.py`; `worker/tasks.py` diviso in `mesh_pipeline.py`, `run_pipeline.py`,
`postprocessing.py`, `terminal.py` (106 test worker invariati); cache mesh LRU con budget,
cache superficie, cache blob miniature; debounce Dashboard 250 ms e vista persistita;
`signal` su `projectsApi.list`; quote upload 507 + `list_files` con `prefix`/`depth`/`exclude`;
health con `worker`/`queue`/`disk` e timer di pulizia TTL. Test: `test_phase_b_e.py`,
`test_results.py`, `phaseBCDE.test.tsx`.

| # | Task | File | Test di accettazione |
|---|---|---|---|
| E1 | Fonte unica whitelist solver e comandi terminale (es. `backend/app/constants.py` esposto da `/api/meta` alla UI, oppure package `common/` montato in API e worker); `Dashboard` include `interFoam`; test di parità | `models.py`, `worker/tasks.py`, `routers/terminal.py`, `Dashboard.tsx`, `configMapping.ts` | pytest/vitest: le liste coincidono (9 solver); Dashboard mostra interFoam |
| E2 | Split `worker/tasks.py` in `mesh_pipeline.py`, `run_pipeline.py`, `postprocessing.py`, `terminal.py` mantenendo gli import pubblici; `fsutil` in package condiviso o test di parità | `worker/` | test worker verdi (106/1) senza modifiche ai test; nessun file > ~400 righe |
| E3 | Cache risultati LRU per caso con budget di memoria configurabile + lock per chiave + coalescing; cache superficie per (file, mtime); cache HTTP per asset hash | `results_service.py`, `routers/results.py`, `config.py` | pytest: due casi non si sganciano a vicenda; tetto memoria rispettato; seconda slice non rilancia `pv.read` (misura) |
| E4 | Debounce ricerca Dashboard (~250 ms), persistenza vista griglia/lista, miniatura non-blob o cache; STL grande in worker se possibile | `Dashboard.tsx`, `ProjectCard.tsx` | vitest: una richiesta dopo N tasti; vista persistita |
| E5 | Tipi OpenAPI generati o riduzione dei 32 `any`; timeout/abort per richieste lunghe | `api/`, `types/` | `tsc --noEmit`; nessuna regressione test; `grep any` ridotto |
| E6 | Quota per caso e disco + limite body middleware; `list_files` con `prefix`/`depth` | `files.py`, `config.py`, `main.py` | pytest: quota superata → 413/507; elenco non percorre cartelle escluse |
| E7 | Pulizia TTL schedulata (beat/cron worker o timer API) oltre all'avvio; health con worker/coda/disco | `celery_app.py`, `worker/tasks.py`, `main.py` | pytest: job di pulizia periodico registrato; `/api/health` include worker/queue/disk |

#### Fase F — Documentazione allineata (P2-2) · stima 0,5–1 giorno → 94%

| # | Task | File | Test / Done |
|---|---|---|---|
| F1 | API: `/api/auth/{mode,login,logout,session}`, ruoli/condivisione, `PATCH /cases/{id}`, `/cases/{id}/patches`, forze, confronto, report, WebSocket vs SSE | `docs/it/API.md`, `docs/en/API.md` | grep `/api/auth` > 0; tutte le rotte di `routers/*` presenti |
| F2 | ARCHITECTURE: versioni reali `python:3.15-slim`, `ubuntu:26.04`, `vtk==9.7.2`, `pyvista==0.49.3`, `foamlib==1.10.7`; mappa security con sessioni/ruoli/condivisione; Celery config e lock coda | `docs/it|en/ARCHITECTURE.md` | test/check che confronta le versioni con Dockerfile/requirements |
| F3 | cfMesh: una sola verità in `README.md`, `docs/it|en/README.md` (compilato nell'immagine, non ancora verificato su run reale) | README, docs | grep: nessun «non compila» contraddittorio |
| F4 | ROADMAP: indice in cima + stato corrente; archiviare i cicli 1–10 in `docs/archive/ROADMAP-*.md` | `ROADMAP.md` | file < ~60 KB, link agli archivi |
| F5 | DEPLOY: backup/ripristino `users.json`, rotazione `API_KEY`, revoca sessioni, rate limit dietro proxy | `docs/it|en/DEPLOY.md` | lettura + comandi provati dove possibile |

#### Fase G — Verifica reale (P2-3, P2-1, P2-4) · 1 settimana + hardware → 97–98%

1. `docker compose build` verde su PR + **job cfMesh reale** su STL demo con `checkMesh` > 0 celle.
2. `make check-real` su macchina con OpenFOAM: controlli verdi, report in `reports/`.
3. Matrice integrazione: cfMesh, wedge, 2D, LES/DES, interFoam, buoyant, rho*, pimple + MPI.
4. E2E autenticato in CI: login/logout, ruoli, condivisione, upload, dialoghi (Escape/focus),
   mobile 390 px; axe su login/dialoghi/palette/menu.
5. Benchmark GPU `none` vs `omp` vs `cuda` con numeri misurati; base image GPU allineata e cfMesh
   incluso (o GPU dichiarata non supportata e tolta dalla UI di default).
6. Qualità Python: mypy/pyright + `ruff format --check`, dipendenze allineate/lock, audit su PR.

### 15.8 Traiettoria delle percentuali

| Dopo | Complessivo | Pronto multiutente | Motivo |
|---|---:|---:|---|
| **oggi** | **83%** | ~82% | P0 e P1-1/P1-2 chiusi; P1-3…P1-10 aperti |
| Fase A | 85% | ~87% | hardening auth, sessioni revocabili, header, CSRF |
| Fase B | 87% | ~89% | autosave affidabile, errori progetto, passi reali |
| Fase C | 89% | ~92% | dialoghi/menu accessibili, UI utenti completa |
| Fase D | 90% | ~93% | i18n completo, errori strutturati |
| Fase E | 92% | ~95% | contratto unico, worker diviso, cache/quota |
| Fase F | 94% | ~96% | documentazione coerente |
| Fase G | 97–98% | ~97% | Docker/cfMesh/OpenFOAM/GPU/e2e verificati |

### 15.9 Cosa non è stato verificato in questo ciclo

* Test, typecheck, lint e copertura frontend: `frontend/node_modules` non installato in questa VM;
  valgono gli ultimi numeri verdi (50 file / 384 test, copertura 97,21/88,97/96,87/97,88).
* Docker, build cfMesh, OpenFOAM reale, GPU e browser: non disponibili in questa VM.
* Le percentuali sono una stima pesata, non un conteggio: variano con il peso dato a «prodotto»
  rispetto a «motore». Il numero che conta oggi è che **P1-3…P1-10 sono ancora aperti** e sono
  elencati sopra con file, causa e test di accettazione.

