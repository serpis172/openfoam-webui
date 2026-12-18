# Prompt di remediation — OpenFOAM Web UI

Questo file contiene un prompt per ogni blocco di lavoro emerso dall'audit.
Ogni prompt è autonomo: puoi copiarlo e darlo a un agente o a uno sviluppatore
senza altro contesto.

## Stato di esecuzione — 2026-12-10

| # | Blocco | Stato | Note |
|---|---|---|---|
| 1 | Release 5.1.0 | ✅ | versione in 4 file, CHANGELOG chiuso, ROADMAP aggiornata |
| 2 | Documentazione | ✅ | cache a 1 volume corretta in IT/EN, API aggiornata |
| 3 | CI OpenFOAM | ⚠️ | job irrigidito (fallisce se salta test, artifact dei log); run verde non eseguibile qui |
| 4 | Copertura worker/backend | ✅ | worker 82%→92%, tasks 55%→77%, thumbnails 38%→98%, backend 90% |
| 5 | Test frontend/e2e | ⚠️ | 26→52 test, copertura 15%→~21%; Playwright non aggiunto |
| 6 | Impostazioni/Profilo/Aiuto | ✅ | pagina reale, Aiuto link docs, Profilo rimosso |
| 7 | Filtri/eliminazione run | ✅ | filtri in query string, DELETE run con 409/404 |
| 8 | Tema all'avvio | ✅ | localStorage + script inline, verificato nel browser |
| 9 | Nome prodotto | ✅ | "OpenFOAM Web UI" ovunque |
| 10 | cfMesh | ⛔ | bloccato: nessun OpenFOAM nella VM |
| 11 | Named selections | ⛔ | non iniziato: richiede picking 3D; il raffinamento per box nominato e' gia' disponibile via `refinement_boxes` |
| 12 | interFoam | ✅ | implementato e verificato su OpenFOAM 2412 (damBreak-like, RAS e laminare) |
| 13 | Viewer su dati reali | ✅ | test di integrazione su output reale di foamToVTK (filtri + encode/decode) |
| 14 | Speed-up GPU | ⛔ | bloccato: nessun host con GPU |
| 15 | Code splitting | ✅ | entry 435→134 kB; chunk lazy three 667 kB, charts 518 kB |
| 16 | Build Docker | ⛔ | bloccato: Docker non installato; CI ora costruisce l'immagine API su ogni PR |
| 17 | Sicurezza/deploy | ✅ | guardia produzione, CORS chiuso, rate limit job, guida TLS/backup |

## Come usarli

1. Segui l'ordine dei blocchi. I blocchi 1–4 sbloccano la release.
2. Un blocco = un branch = una pull request.
3. Esegui sempre i comandi di verifica indicati prima di chiudere il blocco.
4. Non fare `git push`, tag o deploy senza conferma esplicita.

## Ordine e priorità

| # | Blocco | Priorità | Stima |
|---|---|---|---|
| 1 | Release 5.1.0: versione e CHANGELOG | Bloccante | 0,5 gg |
| 2 | Documentazione allineata al codice | Bloccante | 0,5 gg |
| 3 | Job CI OpenFOAM realmente verde | Bloccante | 1–2 gg |
| 4 | Copertura test worker e backend | Alta | 2–4 gg |
| 5 | Test frontend ed end-to-end | Alta | 2–3 gg |
| 6 | Impostazioni, Profilo, Aiuto | Media | 1–2 gg |
| 7 | Filtri Dashboard ed eliminazione run | Media | 1–2 gg |
| 8 | Tema scuro al primo avvio | Bassa | 0,5 gg |
| 9 | Nome prodotto coerente | Bassa | 0,5 gg |
| 10 | cfMesh | Alta | 3–5 gg |
| 11 | Named selections e raffinamento per regione | Alta | 3–5 gg |
| 12 | interFoam (multifase) | Media | 2–3 gg |
| 13 | Viewer risultati verificato su dati reali | Alta | 1–2 gg |
| 14 | GPU/Ginkgo con speed-up misurato | Media | 3–5 gg |
| 15 | Code splitting del bundle frontend | Bassa | 1 gg |
| 16 | Build Docker e stack compose verificati | Alta | 1–2 gg |
| 17 | Sicurezza e deploy | Alta | 2–3 gg |

---

## Blocco 1 — Release 5.1.0: versione e CHANGELOG

```text
Ruolo: sei un manutentore del repository OpenFOAM Web UI (FastAPI + Celery + React).

OBIETTIVO
Chiudere la release 5.1.0. La versione è ancora 5.0.0 in quattro punti e il
CHANGELOG ha una sezione [Unreleased] aperta con molte voci non rilasciate.

PERCHÉ
La release non è identificabile: /api/health, package.json e il CHANGELOG
dicono cose diverse. Senza questo passaggio non si può creare un tag né
pubblicare un artifact coerente.

DOVE (file esatti)
- backend/app/version.py: __version__ = "5.0.0"
- frontend/package.json: "version": "5.0.0"
- frontend/package-lock.json: riga 3 e riga 9 ("version": "5.0.0")
- backend/tests/test_jobs.py:226: assert r["version"] == "5.0.0"
- CHANGELOG.md: sezione "## [Unreleased]"
- frontend/vite.config.ts: legge pkg.version, non va toccato

QUANDO
Prima di ogni altro blocco. È il primo commit della release.

PASSI
1. Porta la versione a 5.1.0 nei quattro file elencati. Non usare
   `npm version`: riscriverebbe il lock e aggiungerebbe un commit git.
2. In CHANGELOG.md rinomina "## [Unreleased]" in "## [5.1.0] — YYYY-MM-DD"
   con la data reale del rilascio. Lascia una nuova sezione "## [Unreleased]"
   vuota in cima, con le sole intestazioni Added/Changed/Fixed.
3. Controlla che ogni voce della sezione chiusa descriva un cambiamento
   davvero presente nel codice. Se una voce è vecchia o errata, correggila
   o rimuovila.
4. Aggiorna il footer dei link di versione in fondo al CHANGELOG, se presente.
5. Aggiorna ROADMAP.md: il titolo "Stato di implementazione (release 5.0.0,
   2026-12-04)" deve citare 5.1.0 e la nuova data.
6. Crea il tag solo dopo conferma dell'utente: `git tag -a v5.1.0 -m "5.1.0"`.

VINCOLI
- Non cambiare il numero di versione in altri file senza prima cercare
  "5.0.0" in tutto il repository.
- Non toccare le dipendenze.
- Non fare push né tag senza conferma esplicita.

CRITERI DI ACCETTAZIONE
- `grep -rn "5\.0\.0" --include="*.py" --include="*.json" --include="*.md" .`
  non trova più occorrenze di versione del prodotto.
- `GET /api/health` restituisce "version": "5.1.0".
- Il CHANGELOG ha una sezione 5.1.0 datata e una [Unreleased] vuota.

VERIFICA
cd backend && python -m pytest tests/test_jobs.py -q
cd frontend && npm run typecheck
```

---

## Blocco 2 — Documentazione allineata al codice

```text
Ruolo: sei un technical writer con accesso al codice del repository.

OBIETTIVO
Eliminare le affermazioni della documentazione che non corrispondono al
codice. Oggi la documentazione descrive una cache LRU a tre volumi che non
esiste più.

PERCHÉ
Un utente che dimensiona la RAM in base alla documentazione sbaglia la stima
di un fattore tre. La documentazione bilingue deve dire la stessa cosa in
inglese e in italiano.

DOVE (file e righe esatti)
- docs/it/README.md:280 — "tiene in memoria fino a tre volumi (cache LRU)"
- docs/en/README.md:289 — "holds up to three volumes in memory (LRU cache)"
- backend/app/results_service.py:74 — CACHE_MAXSIZE = 1 (fonte di verità)
- docs/it/ARCHITECTURE.md:46 e docs/en/ARCHITECTURE.md:47 — già corretti,
  usali come modello di formulazione

QUANDO
Nello stesso commit del blocco 1. La documentazione fa parte della release.

PASSI
1. Correggi le due righe "Limiti noti" / "Known limitations": la cache tiene
   UNA sola mesh di volume, senza array di cella dopo la conversione
   cella→punto. Spiega in una frase perché: una mesh grande occupa centinaia
   di MB e più voci possono esaurire la memoria dell'API.
2. Cerca altre affermazioni non verificate nei quattro documenti
   (README, API, ARCHITECTURE, TUTORIAL) in entrambe le lingue. Confronta
   ogni limite dichiarato con il codice.
3. Controlla che gli endpoint citati in docs/*/API.md esistano davvero in
   backend/app/routers/. Correggi percorso, metodo e codice di risposta.
4. Controlla che i comandi citati in docs/*/TUTORIAL.md funzionino ancora
   (make, docker compose, script in scripts/).
5. Se trovi una divergenza tra italiano e inglese, allinea la versione
   inglese al codice e traduci la stessa frase in italiano.

VINCOLI
- Non riscrivere i documenti. Correggi solo ciò che è falso o mancante.
- Mantieni lo stile esistente e la struttura bilingue con i link incrociati.

CRITERI DI ACCETTAZIONE
- Nessuna occorrenza di "tre volumi", "three volumes", "LRU" riferita alla
  cache dei risultati.
- Ogni endpoint in API.md esiste nel codice.
- Le due lingue dicono la stessa cosa.

VERIFICA
grep -rn "tre volumi\|three volumes\|LRU" docs/
grep -rn "CACHE_MAXSIZE" backend/app/results_service.py
```

---

## Blocco 3 — Job CI OpenFOAM realmente verde

```text
Ruolo: sei un ingegnere CI con esperienza su OpenFOAM e GitHub Actions.

OBIETTIVO
Dimostrare che il job `openfoam-integration` passa davvero su GitHub, non
solo in locale. Oggi i quattro test di integrazione vengono saltati in locale
perché OpenFOAM non è installato, e non c'è prova che il job sia mai stato
verde.

PERCHÉ
È il test che copre il cuore del prodotto: generazione dei dizionari,
blockMesh, snappyHexMesh, simpleFoam. Se è rosso o instabile, la release
5.1.0 non ha nessuna prova sul motore.

DOVE
- .github/workflows/ci.yml: job `openfoam-integration`
- backend/tests/integration/ — i test marcati come integrazione
- backend/pytest.ini o pyproject.toml — marker e skip
- logs del workflow sull'ultima esecuzione su main

QUANDO
Prima di chiudere la release. Serve un run verde registrato.

PASSI
1. Apri l'ultima esecuzione del job su GitHub e leggi il log. Classifica:
   rosso, instabile o mai eseguito.
2. Se il job non parte, correggi la condizione `if` o il filtro dei path.
3. Se fallisce all'installazione di OpenFOAM, fissa la versione dell'immagine
   o del repository APT. Non usare "latest".
4. Se fallisce nei test, riproduci in locale con un container OpenFOAM 2406
   e correggi il test o il codice. Non allargare gli skip.
5. Rendi esplicito il marker: i test di integrazione devono essere saltati
   solo se OpenFOAM non è disponibile, con un messaggio chiaro nel log.
6. Aggiungi al job il salvataggio dei log di OpenFOAM come artifact quando
   il test fallisce.
7. Riesegui il job su un branch e allega il link al run verde.

VINCOLI
- Non eliminare test e non trasformare un fallimento in skip.
- Non rendere il job obbligatorio per il merge finché non è stabile per
  almeno tre run consecutivi.

CRITERI DI ACCETTAZIONE
- Il job `openfoam-integration` è verde su un branch con questa modifica.
- I quattro test girano, nessuno viene saltato.
- In locale, senza OpenFOAM, gli stessi test vengono saltati con un motivo
  leggibile.

VERIFICA
cd backend && python -m pytest tests -q -m integration
# poi: guarda il run su GitHub e copia il link nel messaggio di commit
```

---

## Blocco 4 — Copertura test worker e backend

```text
Ruolo: sei uno sviluppatore di test Python.

OBIETTIVO
Alzare la copertura dei punti scoperti del worker e chiudere i buchi del
backend. Oggi il worker è all'82% ma worker/tasks.py è al 55% e
worker/thumbnails.py al 38%. Il backend è al 90%.

PERCHÉ
tasks.py contiene l'orchestrazione dei job: è il codice che può perdere dati
o lasciare un caso bloccato. thumbnails.py è al 38% e richiede un display X,
quindi non è mai stato provato davvero.

DOVE
- worker/tasks.py — righe non coperte nel report
- worker/thumbnails.py — righe non coperte
- worker/tests/ — test esistenti
- backend/tests/ — test esistenti
- .github/workflows/ci.yml — soglie di copertura

QUANDO
Dopo il blocco 3, così sai quali percorsi sono già coperti dai test reali.

PASSI
1. Genera il report: `cd worker && python -m pytest tests --cov=. --cov-report=term-missing`.
2. Elenca le funzioni non coperte di tasks.py e thumbnails.py. Per ognuna
   scrivi: cosa fa, quale errore può produrre, come si testa.
3. Scrivi test per i percorsi di errore prima dei percorsi felici:
   - job annullato durante l'esecuzione;
   - processo OpenFOAM che esce con codice diverso da zero;
   - lock Redis perso o scaduto;
   - file di output mancante o troncato;
   - thumbnail senza display disponibile.
4. Per thumbnails.py usa un mock del plotter. Non richiedere Xvfb nei test
   unitari: un test che dipende dal display resta instabile.
5. Imposta una soglia minima in CI solo dopo averla raggiunta:
   worker ≥ 85%, backend ≥ 90%. Non abbassare quella esistente.
6. Aggiungi un test che verifichi il contenuto dei file scritti con
   worker/fsutil.py (scrittura atomica): un file troncato non deve restare.

VINCOLI
- Non scrivere test che ripetono la stessa asserzione con input diversi solo
  per alzare la percentuale.
- Non usare `pytest.mark.skip` per far passare la soglia.
- Non modificare il codice di produzione solo per renderlo testabile, a meno
  che la modifica migliori davvero il design.

CRITERI DI ACCETTAZIONE
- worker/tasks.py ≥ 75%, worker/thumbnails.py ≥ 70%, totale worker ≥ 85%.
- Backend ≥ 90%, nessun calo.
- Tutti i test passano senza display e senza OpenFOAM.

VERIFICA
cd worker && python -m pytest tests -q --cov=. --cov-report=term-missing
cd backend && python -m pytest tests -q --cov=app --cov-report=term-missing
ruff check backend worker
```

---

## Blocco 5 — Test frontend ed end-to-end

```text
Ruolo: sei uno sviluppatore frontend esperto di Vitest e Playwright.

OBIETTIVO
Portare la copertura frontend dal 15,19% a un livello utile e aggiungere un
test end-to-end nel browser per i tre flussi principali.

PERCHÉ
La UI è la parte più visibile del prodotto e ha 26 test su 7 file. Nessun
test verifica un flusso completo: crea progetto, carica STL, avvia mesh,
vedi risultati. Un errore di integrazione tra API e UI arriva all'utente.

DOVE
- frontend/src/__tests__/ — test esistenti
- frontend/vitest.config.ts o vite.config.ts — configurazione coverage
- frontend/src/features/, frontend/src/components/ — codice da coprire
- .github/workflows/ci.yml — job frontend

QUANDO
Dopo il blocco 4. Il backend deve essere stabile prima di testarlo dalla UI.

PASSI
1. Genera il report: `cd frontend && npm run test:coverage`.
2. Scegli i file con più logica e meno test, non quelli con più righe.
   Priorità: store (wizardStore, projectStore, uiStore), client API
   (frontend/src/api/), componenti con stato (CreateProjectModal, RunsTable,
   ResultsExport).
3. Scrivi test di componente con Testing Library. Testa il comportamento
   visibile all'utente, non i dettagli interni.
4. Aggiungi Playwright solo per tre flussi:
   - crea un progetto e vedilo nella Dashboard;
   - apri un progetto e carica un file STL;
   - avvia una mesh e vedi il cambio di stato.
5. Per Playwright avvia backend e frontend con un fixture, usa un
   DATA_ROOT temporaneo e non dipendere da OpenFOAM: mocka il job.
6. Aggiungi il job e2e in CI con upload della traccia quando fallisce.
7. Imposta la soglia di copertura frontend al valore raggiunto, non a un
   numero arbitrario.

VINCOLI
- Non testare librerie di terze parti.
- Non usare snapshot test per componenti che cambiano spesso.
- Non rendere il job e2e obbligatorio finché non è stabile.

CRITERI DI ACCETTAZIONE
- Copertura frontend ≥ 45% con soglia in CI.
- Tre flussi e2e verdi in CI.
- `npm run lint`, `npm run typecheck`, `npm test` puliti.

VERIFICA
cd frontend && npm run typecheck && npm run lint && npm run test:coverage
npx playwright test
```

---

## Blocco 6 — Impostazioni, Profilo, Aiuto

```text
Ruolo: sei uno sviluppatore full-stack del progetto.

OBIETTIVO
Sostituire i tre bottoni disabilitati nella Topbar con funzioni reali, o
rimuoverli. Oggi Aiuto, Impostazioni e Profilo sono disabilitati con un
tooltip.

PERCHÉ
Tre icone spente nella barra principale danno l'impressione di un prodotto
incompleto a ogni caricamento di pagina. La documentazione esiste già: il
pulsante Aiuto può linkarla subito.

DOVE
- frontend/src/components/layout/Topbar.tsx:69-80
- frontend/src/App.tsx o router principale — aggiunta route
- frontend/src/features/ — nuova cartella settings/
- docs/en/ e docs/it/ — destinazione del link Aiuto
- GET /api/health — dati da mostrare in Impostazioni

QUANDO
Dopo il blocco 2: il link Aiuto deve puntare a documentazione corretta.

PASSI
1. Aiuto: trasformalo in un link alla documentazione (README o TUTORIAL),
   apre una nuova scheda. Nessuna pagina nuova.
2. Impostazioni: crea una pagina con tema chiaro/scuro, lingua dell'interfaccia
   (se il blocco 12 è fatto) e informazioni di sistema lette da /api/health
   (versione, stato Redis, auth richiesta). Salva le preferenze in
   localStorage con lo stesso pattern di useProjectPersistence.
3. Profilo: non esiste autenticazione multiutente. Non inventare un sistema
   di account. Se l'API usa una sola API key, mostra "Modalità chiave API"
   con lo stato di autenticazione e un pulsante per cancellare la chiave
   salvata. Altrimenti rimuovi l'icona.
4. Aggiorna il commento in Topbar.tsx che spiega perché i bottoni erano
   disabilitati.
5. Aggiungi test di componente per la pagina Impostazioni.

VINCOLI
- Non aggiungere login, ruoli o database utenti.
- Non mostrare la API key in chiaro.
- Se una funzione non ha senso senza backend, rimuovi l'icona invece di
  lasciarla disabilitata.

CRITERI DI ACCETTAZIONE
- Nessun bottone disabilitato nella Topbar.
- Impostazioni cambia il tema e la scelta resta dopo il reload.
- Aiuto apre la documentazione corretta.
- Test e typecheck passano.

VERIFICA
cd frontend && npm run typecheck && npm test
```

---

## Blocco 7 — Filtri Dashboard ed eliminazione run

```text
Ruolo: sei uno sviluppatore full-stack.

OBIETTIVO
Implementare i due comandi oggi disabilitati: i filtri avanzati della
Dashboard e l'eliminazione di una run storica.

PERCHÉ
Sono due bottoni visibili che non fanno nulla. L'utente non può ripulire
l'elenco delle run e non può filtrare i progetti per stato.

DOVE
- frontend/src/features/projects/Dashboard.tsx:53 — filtro disabilitato
- frontend/src/components/tables/RunsTable.tsx:83 — elimina disabilitato
- frontend/src/api/projects.ts — parametri di list
- backend/app/routers/projects.py — endpoint di lista
- backend/app/routers/jobs.py o runs.py — endpoint run
- backend/app/models.py — schema di risposta

QUANDO
Dopo il blocco 5, così i nuovi flussi hanno test.

PASSI
1. Filtri: definisci quali servono davvero. Minimo: stato del progetto e
   data di modifica. Aggiungi i parametri all'endpoint di lista con
   validazione tipizzata, non con stringhe libere.
2. Dashboard: apri un popover con i filtri, mostra un badge con il numero di
   filtri attivi e un pulsante "Azzera". Mantieni i filtri nella query string
   così il reload non li perde.
3. Eliminazione run: aggiungi DELETE /api/runs/{id} con queste regole:
   - 409 se la run è in corso (stati in CANCELLABLE_STATUSES);
   - elimina la riga e la cartella della run sotto DATA_ROOT;
   - acquisisci il lock del caso prima di cancellare i file;
   - rispondi 404 se la run non esiste.
4. RunsTable: chiedi conferma prima di eliminare, mostra il toast di esito e
   aggiorna la lista.
5. Scrivi test HTTP per 200, 404 e 409 e un test di componente per la conferma.

VINCOLI
- Non cancellare file fuori dalla cartella della run.
- Non introdurre una soft-delete se non è richiesta.
- Non lasciare il bottone disabilitato "in attesa di backend".

CRITERI DI ACCETTAZIONE
- I due bottoni funzionano e hanno un test.
- Il reload conserva i filtri.
- DELETE non tocca una run in corso.

VERIFICA
cd backend && python -m pytest tests -q
cd frontend && npm run typecheck && npm test
```

---

## Blocco 8 — Tema scuro al primo avvio

```text
Ruolo: sei uno sviluppatore frontend.

OBIETTIVO
Applicare la classe `dark` all'avvio quando il tema salvato è scuro. Oggi
uiStore parte con theme: 'dark' ma nessuno applica la classe al documento,
quindi il primo clic sul toggle non cambia nulla di visibile.

PERCHÉ
È un difetto funzionale piccolo ma certo: l'utente vede un'interfaccia chiara,
preme il pulsante e non succede niente, poi al secondo clic cambia. Sembra
un bug grave.

DOVE
- frontend/src/stores/uiStore.ts:16 — theme: 'dark'
- frontend/src/main.tsx o App.tsx — punto di avvio
- frontend/index.html — script inline prima del bundle, se serve evitare
  il flash
- frontend/src/components/layout/Topbar.tsx — toggle esistente

QUANDO
Subito, è indipendente dagli altri blocchi.

PASSI
1. Decidi la fonte di verità: localStorage con chiave stabile, con fallback
   a `prefers-color-scheme`.
2. Applica la classe `dark` su document.documentElement prima del primo
   render, con un piccolo script inline in index.html. Serve a evitare il
   flash del tema chiaro.
3. Fai leggere a uiStore il valore iniziale da localStorage invece di
   'dark' fisso.
4. Fai scrivere a setTheme la preferenza in localStorage.
5. Aggiungi un test: con localStorage 'light' la classe non c'è; con 'dark'
   c'è; setTheme la aggiunge e la rimuove.

VINCOLI
- Non aggiungere una libreria di temi.
- Non cambiare i colori o i token CSS.

CRITERI DI ACCETTAZIONE
- Al primo caricamento il tema corrisponde alla preferenza salvata o al
  sistema.
- Il primo clic sul toggle cambia il tema.
- Nessun flash visibile.

VERIFICA
cd frontend && npm run typecheck && npm test
```

---

## Blocco 9 — Nome prodotto coerente

```text
Ruolo: sei un manutentore del repository.

OBIETTIVO
Usare un solo nome del prodotto ovunque. La Topbar dice "OpenFOAM Studio",
mentre repository, README e container si chiamano "OpenFOAM Web UI".

PERCHÉ
Due nomi diversi confondono chi cerca il progetto, chi legge i log e chi
apre una issue.

DOVE
- frontend/src/components/layout/Topbar.tsx:24 — "OpenFOAM Studio"
- frontend/index.html — <title>
- frontend/src-tauri o manifest, se esiste
- README.md, docs/en/, docs/it/, SECURITY.md, docker-compose.yml
- backend/app/main.py — title dell'app FastAPI

QUANDO
Nello stesso commit del blocco 2, perché tocca la documentazione.

PASSI
1. Scegli il nome. Preferisci quello già usato dal repository e dai container:
   "OpenFOAM Web UI".
2. Sostituisci tutte le occorrenze dell'altro nome.
3. Non toccare i riferimenti a OpenFOAM come software di terze parti.
4. Controlla che il titolo della scheda del browser e il title FastAPI
   coincidano.

VINCOLI
- Non rinominare il repository, i package npm o le immagini Docker: è un
  cambio separato e va chiesto.
- Non fare replacement cieco: leggi ogni occorrenza.

CRITERI DI ACCETTAZIONE
- `grep -rn "OpenFOAM Studio"` non trova nulla.
- Titolo browser, Topbar e OpenAPI hanno lo stesso nome.

VERIFICA
grep -rni "openfoam studio" . --exclude-dir=node_modules --exclude-dir=.git
```

---

## Blocco 10 — cfMesh

```text
Ruolo: sei un ingegnere CFD che lavora sul worker Celery.

OBIETTIVO
Aggiungere cfMesh come terzo mesher, oltre a blockMesh e snappyHexMesh.

PERCHÉ
ROADMAP §3.2 lo segna come non fatto. cfMesh è utile per geometrie esterne
complesse, dove snappyHexMesh richiede molta messa a punto. Oggi l'utente
non ha questa scelta.

DOVE
- worker/tasks.py — selezione del mesher
- backend/app/foam_templates/ — generazione dei dizionari
- backend/app/models.py — enum del mesher
- frontend/src/features/ — scelta del mesher nella UI
- docs/en/, docs/it/ — documentazione della funzione
- ROADMAP.md — stato §3.2

QUANDO
Dopo i blocchi 3 e 4: serve CI OpenFOAM verde e test del worker affidabili.

PASSI
1. Verifica nel container OpenFOAM 2406 che `cartesianMesh` esista. Se non
   esiste nel pacchetto .deb, fermati e riporta: compilare dai sorgenti è
   una decisione separata, non un dettaglio di implementazione.
2. Aggiungi il valore all'enum del mesher nel backend, con validazione
   Pydantic. Un valore sconosciuto deve dare 422.
3. Genera `system/meshDict` con: superficie STL, refinements, boundary
   patches, `maxCellSize`. Usa valori tipizzati e whitelist, come per
   snappyHexMesh. Non interpolare stringhe dell'utente nei dizionari.
4. Nel worker: esegui `cartesianMesh`, poi `checkMesh`. Riusa il parsing
   esistente di checkMesh e DegenerateMeshError.
5. Gestisci il caso di mesh a 0 celle con un errore leggibile, non con un
   500.
6. UI: aggiungi l'opzione con una nota che spiega quando usarla.
7. Documenta i limiti: serve una superficie chiusa; il dominio esterno
   richiede patch aggiuntive.
8. Aggiungi test unitari sui dizionari e un test di integrazione nel job CI.

VINCOLI
- Non aggiungere una dipendenza Python nuova se `subprocess` basta.
- Non dichiarare la funzione completa finché il test di integrazione non è
  verde.
- Non usare il nome "cfMesh" nella UI senza una frase che spieghi cos'è.

CRITERI DI ACCETTAZIONE
- Un caso di test con STL chiuso produce una mesh valida con cfMesh.
- checkMesh legge il risultato e la UI mostra `mesh_valid`.
- Test di integrazione verde in CI.
- ROADMAP §3.2 passa da ❌ a ✅ con la nota aggiornata.

VERIFICA
cd backend && python -m pytest tests -q
cd worker && python -m pytest tests -q
# nel container OpenFOAM: cartesianMesh -version && checkMesh -case <caso>
```

---

## Blocco 11 — Named selections e raffinamento per regione

```text
Ruolo: sei uno sviluppatore full-stack con esperienza di geometria 3D.

OBIETTIVO
Permettere all'utente di selezionare una regione dell'STL nella vista 3D e
usarla per il raffinamento locale di snappyHexMesh e per assegnare una
boundary condition.

PERCHÉ
ROADMAP §3.2 lo segna come non fatto. Oggi il raffinamento si scrive a mano
nel dizionario, oppure non si fa. È la funzione che rende utile la vista 3D
oltre la semplice anteprima.

DOVE
- frontend/src/features/viewer/ — picking con three.js Raycaster
- frontend/src/features/ — pannello delle regioni
- backend/app/geometry_analysis.py — analisi della geometria
- backend/app/foam_templates/ — blocco refinementSurfaces e boundary
- backend/app/models.py — modello della regione selezionata
- worker/mesh_export.py — uso delle regioni

QUANDO
Dopo il blocco 10. Condivide il codice di generazione dei dizionari.

PASSI
1. Definisci il modello dati di una regione: nome, insieme di triangoli o
   bounding box, livello di raffinamento, tipo di patch. Validalo con
   Pydantic.
2. Implementa il picking nel viewer: clic su un triangolo, evidenzia la
   regione connessa (non tutto il modello), mostra il nome.
3. Salva le regioni in `ui_state.json` insieme allo stato del progetto, con
   la stessa persistenza già usata.
4. Genera `refinementSurfaces` con le regioni selezionate e i livelli
   scelti. Limita i livelli a un massimo sensato e spiega il costo in celle
   nella UI.
5. Genera le patch `regions {}` di snappyHexMesh e le BC corrispondenti in
   0/. Valida che ogni regione abbia una BC o un default esplicito.
6. Gestisci il caso di STL senza regioni nominate: la selezione è manuale,
   non deve fallire.
7. Test: parsing delle regioni, generazione dei dizionari, round-trip del
   modello. Test di integrazione con uno STL a due regioni.

VINCOLI
- Non aggiungere un formato proprietario per le regioni: usa il JSON dello
  stato progetto.
- Non fidarti dei nomi inseriti dall'utente: normalizzali e whitelistali.
- Non promettere il riconoscimento automatico delle regioni se non è
  implementato.

CRITERI DI ACCETTAZIONE
- L'utente seleziona una regione, sceglie un livello, avvia la mesh e vede
  il raffinamento nel risultato.
- Le BC generate sono valide e il salvataggio è rifiutato se mancano.
- Test unitari e di integrazione verdi.
- ROADMAP §3.2 aggiornata.

VERIFICA
cd backend && python -m pytest tests -q
cd frontend && npm run typecheck && npm test
```

---

## Blocco 12 — interFoam (multifase)

```text
Ruolo: sei un ingegnere CFD che lavora sui template dei dizionari.

OBIETTIVO
Aggiungere il solver interFoam per flussi a superficie libera, con i campi
e i dizionari corretti.

PERCHÉ
ROADMAP lo segna come non fatto. Oggi il prodotto copre solo flussi a fase
singola, quindi non può simulare un serbatoio, un canale o un'onda.

DOVE
- backend/app/foam_templates/solver_info.py — elenco solver e campi
- backend/app/foam_templates/fields.py — campi iniziali
- backend/app/foam_templates/dicts.py — controlDict, fvSchemes, fvSolution
- backend/app/models.py — validazione dei parametri fisici
- backend/tests/test_dict_generation.py — matrice solver
- docs/en/, docs/it/ — guida

QUANDO
Dopo i blocchi 10 e 11, per non sovrapporre le modifiche ai template.

PASSI
1. Definisci i parametri richiesti: due fluidi (densità, viscosità),
   tensione superficiale, gravità, frazione di volume iniziale.
2. Genera i campi: alpha.water (o il nome scelto), U, p_rgh, k, omega o
   nut, a seconda del modello di turbolenza.
3. Genera i dizionari: `setFieldsDict` per la colonna d'acqua iniziale,
   schemi e solutori adatti a interFoam, `momentumTransport` coerente.
4. Valida i parametri con Pydantic: densità positive, tensione ≥ 0,
   alpha in [0,1]. Un valore fuori range deve dare 422 con messaggio chiaro.
5. Aggiungi la voce alla matrice di test 8 solver × 2 mesher, se la matrice
   esiste, e verifica la rilettura con foamlib.
6. Nel worker, gestisci il caso di divergenza del solver con un errore
   leggibile e il log allegato.
7. Documenta un caso di esempio completo e i limiti (niente compressibile,
   niente cambio di fase).

VINCOLI
- Non dichiarare interFoam supportato finché un caso di esempio non gira
  nel job di integrazione.
- Non copiare dizionari da un'altra versione di OpenFOAM senza verificarli
  sulla 2406.

CRITERI DI ACCETTAZIONE
- Un caso a due fasi con setFields gira e produce risultati leggibili nel
  viewer.
- I parametri non validi danno 422.
- Test unitari verdi e test di integrazione verde in CI.

VERIFICA
cd backend && python -m pytest tests -q
cd worker && python -m pytest tests -q
# nel container: interFoam -case <caso> per un caso di esempio
```

---

## Blocco 13 — Viewer risultati verificato su dati reali

```text
Ruolo: sei uno sviluppatore che conosce PyVista, three.js e il formato VTK.

OBIETTIVO
Verificare il percorso dei risultati su un output reale di foamToVTK, non
solo su dati sintetici. ROADMAP §4.2 è segnato 🟡 proprio per questo.

PERCHÉ
Il codice legge .vtu, converte i campi da cella a punto e serializza in
OFB1. Se il file reale ha una struttura diversa, l'utente vede un errore o
una scena vuota. Oggi nessuno lo ha provato con un caso OpenFOAM vero.

DOVE
- backend/app/results_service.py — lettura, filtri, encode OFB1
- backend/tests/ — test sui risultati
- frontend/src/features/results/ — decodifica e rendering three.js
- backend/tests/integration/ — test con OpenFOAM
- ROADMAP.md — §4.2

QUANDO
Dopo il blocco 3, quando la CI ha OpenFOAM.

PASSI
1. Genera un caso reale: blockMesh + simpleFoam + foamToVTK. Salva i file
   come fixture di test di dimensioni contenute (una mesh grossolana).
2. Aggiungi un test che legga quel file e verifichi: numero di punti,
   campi presenti, range di U e p, nessun NaN.
3. Verifica i filtri su dati reali: surface, slice sui tre assi, clip,
   streamlines, isosurface. Ognuno deve produrre geometria non vuota.
4. Verifica il decode OFB1 lato frontend con un file di esempio: i buffer
   devono avere la lunghezza dichiarata nell'header.
5. Controlla i casi limite: file troncato, campo scalare invece di vettore,
   mesh a una sola cella, tempo 0.
6. Aggiorna ROADMAP §4.2 a ✅ con la nota "verificato su output reale" solo
   dopo il test verde in CI.

VINCOLI
- Non committare file VTK grandi. Limita la fixture a pochi MB.
- Non cambiare il formato OFB1 senza aggiornare encoder, decoder e test
  insieme.

CRITERI DI ACCETTAZIONE
- Almeno un test di integrazione usa un .vtu reale.
- Tutti i filtri restituiscono geometria non vuota su quel file.
- Il viewer mostra il caso reale senza errori in console.

VERIFICA
cd backend && python -m pytest tests -q
cd backend && python -m pytest tests -q -m integration
cd frontend && npm test
```

---

## Blocco 14 — GPU/Ginkgo con speed-up misurato

```text
Ruolo: sei un ingegnere HPC che conosce OpenFOAM e Ginkgo.

OBIETTIVO
Dimostrare con una misura lo speed-up della build GPU. ROADMAP §5.1 è
segnato 🟡: il codice c'è, la build non è mai stata misurata e la stima
"500–800%" non è verificata.

PERCHÉ
Senza una misura, la funzione è una promessa. Un utente compra una GPU
aspettandosi un numero che nessuno ha visto.

DOVE
- backend/app/foam_templates/ — generazione del solver GKOCG e `libs`
- docker-compose.gpu.yml
- Dockerfile.gpu, se esiste
- docs/en/, docs/it/ — sezione prestazioni
- ROADMAP.md — §5.1
- scripts/ — script di benchmark

QUANDO
Dopo i blocchi 12 e 13. Richiede un host con GPU: senza hardware, resta
bloccato.

PASSI
1. Verifica che `Dockerfile.gpu` costruisca. Se manca, crealo dalla build
   CPU con le librerie OGL e il runtime CUDA.
2. Scegli un caso di benchmark ripetibile. DrivAer è citato nella roadmap,
   ma va bene anche un caso più piccolo, purché la mesh sia identica tra
   CPU e GPU.
3. Scrivi `scripts/benchmark_gpu.sh`: esegue lo stesso caso con GKOCG su CPU
   e su GPU, raccoglie il tempo di esecuzione del solver, ripete N volte.
4. Misura almeno: tempo per iterazione, iterazioni totali, tempo totale.
   Calcola lo speed-up con la stessa mesh e gli stessi schemi.
5. Salva i risultati in un file CSV o Markdown versionato, con data, GPU,
   versione OpenFOAM e versione OGL.
6. Aggiorna la documentazione con i numeri misurati. Se lo speed-up è
   inferiore alla stima, scrivi il numero reale e spiega perché.
7. Aggiorna ROADMAP §5.1: ✅ solo se la misura esiste, altrimenti 🟡 con il
   motivo preciso.

VINCOLI
- Non riportare numeri non misurati.
- Non confrontare mesh diverse.
- Non rendere la build GPU obbligatoria per chi non ha una GPU.

CRITERI DI ACCETTAZIONE
- `docker compose -f docker-compose.gpu.yml build` riesce.
- Il benchmark gira su CPU e su GPU e produce un CSV.
- La documentazione riporta solo numeri misurati, con data e hardware.

VERIFICA
docker compose -f docker-compose.gpu.yml build
./scripts/benchmark_gpu.sh
```

---

## Blocco 15 — Code splitting del bundle frontend

```text
Ruolo: sei uno sviluppatore frontend esperto di Vite.

OBIETTIVO
Ridurre il bundle iniziale sotto i 500 kB. Oggi `vite build` avvisa che un
chunk supera la soglia.

PERCHÉ
L'avviso non è un errore, ma il bundle iniziale contiene three.js ed ECharts
anche quando l'utente apre solo la Dashboard. Su una rete lenta il primo
caricamento è più lento del necessario.

DOVE
- frontend/vite.config.ts — build.rollupOptions.output.manualChunks
- frontend/src/App.tsx — import delle route
- frontend/src/features/viewer/, results/ — import pesanti
- frontend/package.json — script build

QUANDO
Dopo il blocco 13, così il viewer è stabile.

PASSI
1. Esegui `npx vite build` e annota le dimensioni per chunk.
2. Converti le route in `React.lazy` con `Suspense` e un fallback leggero.
3. Separa i vendor pesanti in chunk dedicati: three, echarts, react.
4. Carica three.js e i componenti del viewer solo quando la route del
   progetto è aperta.
5. Rimisura. Scrivi nel messaggio di commit le dimensioni prima e dopo.
6. Se un chunk resta sopra 500 kB, spiega perché e valuta se è accettabile.

VINCOLI
- Non rimuovere funzioni per ridurre il bundle.
- Non usare una soglia più alta per far sparire l'avviso.
- Non cambiare il comportamento visibile delle pagine.

CRITERI DI ACCETTAZIONE
- Nessun chunk iniziale sopra 500 kB, oppure motivazione scritta.
- Le pagine caricano correttamente con il lazy loading.
- `npm run typecheck` e i test passano.

VERIFICA
cd frontend && npx vite build && npm run typecheck && npm test
```

---

## Blocco 16 — Build Docker e stack compose verificati

```text
Ruolo: sei un ingegnere DevOps.

OBIETTIVO
Verificare che `docker compose up -d --build` funzioni da zero su una
macchina pulita. Nella VM di audit Docker non è installato, quindi il
percorso non è mai stato provato.

PERCHÉ
Il README promette che il compose basta per partire. Se la build dell'API
fallisce, o se il frontend non viene servito, l'utente non arriva nemmeno
alla prima schermata.

DOVE
- docker-compose.yml
- backend/Dockerfile — build multi-stage con frontend
- worker/Dockerfile
- .dockerignore
- .env.example
- scripts/setup.sh

QUANDO
Dopo i blocchi 1 e 2, così l'immagine contiene la versione giusta.

PASSI
1. Su una macchina con Docker, esegui `cp .env.example .env`,
   `docker compose build`, `docker compose up -d`.
2. Verifica: `/api/health` risponde 200, il frontend è servito sulla porta
   pubblica, il worker risulta healthy.
3. Esegui un flusso minimo: crea un progetto, carica un file, avvia una mesh
   (senza OpenFOAM basta vedere lo stato di errore corretto).
4. Controlla i log: nessun warning di permessi, nessun path montato a vuoto,
   nessun segreto stampato.
5. Verifica che i volumi persistano dopo `docker compose restart`.
6. Controlla che l'immagine non contenga `node_modules`, `.venv`, `.git`,
   test o cache.
7. Aggiungi al job docker della CI un `docker compose config` e la build su
   ogni pull request, non solo su main.

VINCOLI
- Non committare `.env` con valori reali.
- Non pubblicare immagini su un registry senza richiesta.
- Non cambiare le porte pubbliche senza motivo.

CRITERI DI ACCETTAZIONE
- Lo stack parte da zero e `/api/health` è 200.
- Il flusso minimo funziona.
- La build è verde in CI su una pull request.

VERIFICA
docker compose build && docker compose up -d
curl -fsS http://localhost:8000/api/health
docker compose ps
docker compose logs --tail=50
```

---

## Blocco 17 — Sicurezza e deploy

```text
Ruolo: sei un ingegnere di sicurezza applicativa.

OBIETTIVO
Chiudere i punti aperti di sicurezza e deploy. L'area è al 75% nell'audit.
Il prodotto espone esecuzione di processi e accesso a file: i margini di
errore sono bassi.

PERCHÉ
Un'API che lancia OpenFOAM su file caricati dall'utente è un bersaglio
naturale. La API key è opzionale per default e non c'è una guida al deploy
dietro un reverse proxy.

DOVE
- backend/app/auth.py o middleware equivalente
- .env.example — API_KEY, CORS, DATA_ROOT
- docker-compose.yml — rete, porte, utente del container
- SECURITY.md — modello di minaccia
- docs/en/, docs/it/ — guida al deploy
- backend/app/routers/files.py — upload e path traversal
- backend/app/fsutil.py — scrittura su disco

QUANDO
Dopo il blocco 16: serve uno stack che parte per testare le configurazioni.

PASSI
1. Elenca le impostazioni insicure di default: API key vuota, CORS aperto,
   container come root, porta API esposta senza proxy.
2. Fai fallire l'avvio in produzione se `API_KEY` è vuota. Aggiungi una
   variabile esplicita per la modalità sviluppo, così il compose locale
   continua a funzionare.
3. Limita CORS a un elenco di origini configurabile.
4. Esegui il container con un utente non root e un filesystem read-only
   dove possibile, con DATA_ROOT come volume scrivibile.
5. Aggiungi un limite alla dimensione degli upload e un limite al numero di
   file per richiesta. Verifica che il path traversal sia bloccato anche con
   path codificati e symlink.
6. Aggiungi un rate limit semplice sugli endpoint che lanciano job.
7. Scrivi la guida al deploy: reverse proxy con TLS, variabili richieste,
   backup dei dati, aggiornamento. Includi un esempio di compose di
   produzione.
8. Aggiungi test per: avvio senza API key, CORS ristretto, upload oltre il
   limite, path con `..` e con symlink.

VINCOLI
- Non inventare un sistema di account.
- Non inserire segreti nei file o nei log.
- Non rendere obbligatorio TLS dentro il container: il proxy lo termina.

CRITERI DI ACCETTAZIONE
- L'avvio in produzione senza API key fallisce con un messaggio chiaro.
- I test di sicurezza passano.
- Esiste una guida al deploy con TLS e backup.
- SECURITY.md riflette le protezioni reali.

VERIFICA
cd backend && python -m pytest tests -q
docker compose config
# avvio con API_KEY vuota: deve fallire
```
