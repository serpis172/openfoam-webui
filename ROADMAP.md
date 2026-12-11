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
| 3.2 cfMesh | ❌ | Non incluso nei pacchetti `.deb` ESI: serve compilarlo dai sorgenti; inoltre per flussi esterni richiede la generazione di una superficie di dominio con patch. Senza OpenFOAM per verificare, implementarlo avrebbe prodotto codice non testabile. |
| 3.2 interFoam | ✅ | Flussi incomprimibili a superficie libera: `alpha.water`, `transportProperties` bifase, `setFieldsDict`, `g`, `p_rgh`, `nut`; il worker lancia `setFields` prima del solver. Verificato su OpenFOAM 2412 (damBreak-like). I solver multifase comprimibili restano fuori. |
| 3.2 Named selections | ❌ | Richiede il parsing dei solid/regioni dell'STL, picking 3D e mappatura su `regions{}` di snappy + BC. Non implementato. (Il raffinamento per box nominato è già disponibile via `refinement_boxes`.) |
| 4.1 Rimozione trame | ✅ | Container `viz/` eliminato. |
| 4.2 Viewer vtk.js | ✅ | **Deviazione motivata:** vtk.js non ha un reader per `vtkUnstructuredGrid` (formato di `internal.vtu`). Slice/clip/streamline/iso sono calcolati con PyVista lato server e disegnati con three.js. Verificato su output reale di `foamToVTK` (test di integrazione). |
| 5.1 GPU/Ginkgo | 🟡 | I nomi `GinkgoPCG` del piano non esistono in OGL: il solver è `GKOCG` con `libs ("libOGL.so")` e `executor`. Generazione coperta da test; build `Dockerfile.gpu` e speed-up mai misurati. La stima «500–800%» del piano non è verificata. |
| 5.2 Miniature | ✅ | `worker/thumbnails.py` (sotto `xvfb-run`), mostrate nelle card. |

Il resto del file sopra è il piano originale, conservato come registro delle decisioni.

---

# Audit completo — 2026-12-11 (su `main`, versione 5.0.0)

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
| Pipeline meshing | 15% | **75%** | `blockMesh`/`snappyHexMesh` solidi e con controlli pre-flight; mancano cfMesh, feature snapping, named selections, patch di dominio configurabili (le 3 patch sono hard-coded). |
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
