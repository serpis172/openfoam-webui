# Tutorial — flusso esterno attorno a un corpo

> 🇬🇧 [English version](../en/TUTORIAL.md) · [Manuale](README.md) · [Architettura](ARCHITECTURE.md) · [API](API.md) · [Deploy](DEPLOY.md)

Obiettivo: simulare un flusso stazionario, incomprimibile e turbolento
(k-ω SST) attorno a una geometria STL a 10 m/s, osservare pressione e linee di
flusso e capire ogni scelta. Tempo: circa 30 minuti più il tempo del solver.

> Gli screenshot e i numeri di questo tutorial derivano da un caso demo con un
> dataset sintetico di flusso potenziale attorno a una sfera (`scripts/demo_data.py`
> e la stessa geometria usata per la documentazione). Non sono una run OpenFOAM
> reale: i numeri di una simulazione vera saranno diversi.

L'interfaccia è disponibile in italiano e inglese (selettore IT/EN nella barra
superiore). In questo tutorial i nomi dei pulsanti sono quelli dell'interfaccia
italiana; la versione inglese usa i nomi equivalenti (es. **Analizza** →
**Analyze**, **Genera Mesh** → **Generate Mesh**).

```mermaid
flowchart LR
  P["1 Progetto<br/>template"] --> G["2 Geometria<br/>upload + analisi"]
  G --> M["3 Mesh<br/>snappyHexMesh"]
  M --> F["4 Fisica<br/>k-ω SST"]
  F --> B["5 Boundary conditions<br/>patch"]
  B --> S["6 Simulazione<br/>Avvia"]
  S --> R["7 Risultati<br/>forze + streamlines"]
  R --> D["8 File<br/>dizionari"]
```

## 0. Prerequisiti

Lo stack è attivo (`http://localhost:8000`) e hai un **STL chiuso
(watertight) in metri**, centrato vicino all'origine, con direzione del flusso
lungo **+X**. Se il modello è in millimetri, scalalo di 0.001 nel CAD oppure usa
**Scala geometria** in **Geometria** (l'analisi segnala le unità sospette).

## 1. Crea il progetto

Dopo il login (se `AUTH_PASSWORD` è impostata) apri la Dashboard e premi
**Nuovo Progetto**: inserisci il nome, una descrizione facoltativa e scegli il
**template** (*Flusso Interno*, *Aerodinamica Esterna*, *Flusso in Tubo*,
*Scambio Termico*, *Flusso Transitorio* o *Personalizzato*). Per questo
tutorial va bene **Aerodinamica Esterna**: il template precompila solver
(`simpleFoam`), condizioni al contorno, mesh e parametri di run iniziali, che
potrai rivedere nei passi successivi. La card del progetto mostrerà più avanti
una miniatura automatica del campo di pressione.

![Dashboard](../images/it/01-dashboard.png)

La pagina **Progetti** elenca i progetti con ricerca (debounce), filtri e
vista griglia/lista.

![Progetti](../images/it/02-progetti.png)

## 2. Carica e analizza la geometria

Apri il progetto: il workspace ha l'albero dei passi a sinistra, il viewport
3D al centro e il pannello proprietà a destra. Nel passo **Geometria**
trascina l'STL nell'area **Upload geometria**: compare subito nel viewport.
Per questo tutorial carica `examples/cubo.stl` oppure una sfera chiusa.

Passa il mouse sulle facce se desideri creare **selezioni nominate** delle
patch (restano salvate nello stato del progetto).

In **Analisi e suggerimenti** inserisci la **velocità del flusso lungo +X**
(10 m/s) e premi **Analizza**.

![Geometria](../images/it/03-geometria.png)

Come leggere il risultato:

* **Nessun problema trovato nella geometria** (oppure gli avvisi: superficie
  aperta, normali invertite, unità in millimetri).
* **Superficie chiusa: sì/no** → se è aperta, premi **Ripara**: chiude i buchi
  piccoli, riallinea le normali e conserva l'originale in
  `constant/triSurface/.original/`. snappyHexMesh richiede una superficie
  chiusa.
* **Reynolds** (`U·L/ν`, con `L` = estensione lungo X e `ν` del materiale)
  indica il regime. Sotto ~5·10³ lo strumento suggerisce laminare; sopra,
  k-ω SST.
* **Prima cella y⁺=1 / 30** — altezza della prima cella per un y⁺ obiettivo,
  con stima di attrito su lastra piana (`Cf = 0.026·Re^(-1/7)`). Usa y⁺≈1 se
  risolvi lo strato limite (k-ω SST con layer), y⁺≈30 con funzioni di parete.
* **Bloccaggio dominio** — area frontale / sezione del dominio. Oltre il 5 % le
  pareti falsano le forze.

Premi **Applica suggerimenti a mesh e fisica**: dimensione del dominio (3 L a
monte, 6 L a valle, lati ampi), cella base, livello di raffinamento di
superficie, spessore del primo strato, modello di turbolenza e
**`locationInMesh`** vengono compilati. Le coordinate del dominio sono intere
(minimo per difetto, massimo per eccesso); i campi numerici accettano al massimo
3 decimali (virgola o punto, es. `2,435`).

Se il modello è ruotato o spostato, usa **Ruota e sposta geometria**
(rotazione in gradi attorno al centro, spostamento in metri) o **Scala
geometria**: l'originale resta in `.original/` e i campi si azzerano dopo
l'applicazione.

## 3. Mesh

Passa a **Mesh** (o usa **Successiva**), scegli **snappyHexMesh**. Controlla il
viewport: il box wireframe è il dominio e il **pallino verde** è il punto di
seed (`locationInMesh`).

> **Regola:** il pallino verde deve stare nel fluido, fuori dal corpo. Se è
> dentro il solido ottieni una mesh con 0 celle. Il suggerimento è sempre in un
> angolo del dominio, che per costruzione è fuori dalla bounding box della
> geometria.

Il dominio è organizzato per asse (X, Y, Z) con **Min** e **Max** affiancati.
Regola il **raffinamento superficiale**, il **raffinamento di volume** e gli
**strati limite** se serve (più raffinamento = celle più fini sul corpo; gli
strati aggiungono layer prismatici). Per un caso bidimensionale scegli
**blockMesh** e poi **2D**: la mesh ha un solo strato di celle lungo z e i
patch `front`/`back` di tipo `empty`. **2D** e **wedge** non sono disponibili
con snappyHexMesh e cfMesh, che non creano quei patch.

Premi **Genera Mesh**. A fine job il viewport mostra la mesh e **Qualità Mesh**
riporta celle, non-ortogonalità, skewness e aspect ratio. Un riquadro rosso
significa mesh inutilizzabile: leggi il motivo prima di proseguire. Se cambi
passo o ricarichi la pagina, la barra di avanzamento resta su Mesh e mostra la
coda del log in diretta; se il worker non è attivo compare un avviso.

![Mesh](../images/it/04-mesh.png)

## 4. Fisica

**Fisica**: stazionario · incomprimibile · isotermo · k-ω SST · materiale
*aria*. Il **solver raccomandato** è `simpleFoam`. Per un corpo riscaldato
scegli **Heat Transfer**: il solver diventa `buoyantSimpleFoam` (i solver
buoyant accettano solo Aria in questa versione). Per un flusso con interfaccia
libera attiva **Multifase (interFoam)** in **Flusso bifase**: compaiono i
parametri della seconda fase (`rho2`, `nu2`, tensione superficiale, frazione
iniziale).

![Fisica](../images/it/05-fisica.png)

## 5. Condizioni al contorno

**Condizioni al contorno** elenca le patch presenti nella mesh: `inlet`,
`outlet`, `walls` (lati del dominio) e il tuo corpo (con il nome del file STL).
Scelta tipica: inlet = ingresso di velocità 10 m/s, outlet = uscita di
pressione 0, walls = slip/simmetria, corpo = parete no-slip. Una patch
inesistente viene rifiutata con l'elenco di quelle valide.

Le card **Patch del caso** mostrano tutte le patch: passando il mouse su una
card o su una riga della tabella, le facce corrispondenti si evidenziano nel
viewport; un clic apre il dialog precompilato con patch, tipo e
velocità/pressione di default. Il tipo `cyclic` non è offerto dall'editor
perché richiede `neighbourPatch`.

![Condizioni al contorno](../images/it/06-condizioni-contorno.png)

## 6. Esegui

**Simulazione**: controlla **Velocità ingresso (m/s)** (10 m/s),
**Iterazioni** (es. 1000 per una prima occhiata), **Scrivi ogni (iter.)**,
**Passo Δt** e lascia attivo *Riparti da zero*. Premi **Avvia**.

![Simulazione](../images/it/07-simulazione.png)

* Il grafico mostra i residui **iniziali** per campo. Una run stazionaria sta
  convergendo quando scendono di 3–4 ordini di grandezza e si stabilizzano.
* **Annulla** ferma pulitamente l'intero process group (solver e rank MPI).
* Mentre un job gira il caso è **bloccato**: un secondo **Avvia** risponde
  «Simulazione già in corso» (**409**) invece di corrompere il caso.
* Lo storico run sotto il pannello forze elenca le run concluse, con stato,
  core, data e durata.

![Residui iniziali](../images/it/07b-simulazione-residui.png)

## 7. Risultati

Apri **Risultati**. Compare la pressione su un piano medio; attiva **Linee di
flusso** per le streamline, **Piano di taglio** per spostare il piano e **Clip**
per tagliare il volume. Il campo si sceglie dal menu **Campo** (es. `U` per la
velocità), con **Colormap** e **Range manuale** regolabili.

![Risultati](../images/it/08-risultati.png)

Il pannello **Forze e coefficienti**, in cima alla pagina, mostra Cd, Cl e Cm
nel tempo, il centro di pressione e il bilanciamento (momento residuo attorno
al centro di pressione). I riferimenti iniziali derivano dal caso e dalla
geometria STL (velocità, area frontale, densità del materiale, corda); se i
riferimenti sono sbagliati i coefficienti sono sbagliati: controlla velocità,
area, densità e corda prima di leggere i numeri.

Suggerimenti: **Screenshot PNG** salva la vista corrente; **Esporta** scarica i
CSV di **forze** e **residui**. Nello storico delle run puoi anche
**confrontare due run** (residui e forze affiancati) e scaricare il **report
PDF** del caso.

## 8. Ispeziona e modifica i dizionari

![File](../images/it/09-file.png)

**File** elenca tutto ciò che il generatore ha scritto (`system/controlDict`,
`fvSchemes`, `fvSolution`, `snappyHexMeshDict`, …), con filtro e paginazione.
Puoi modificare e salvare un file. Ricorda: salvare di nuovo la configurazione
da Mesh/Fisica rigenera i dizionari e sovrascrive le modifiche manuali.
**Scarica tutto (ZIP)** esporta il caso senza `VTK/`, `processor*/` e miniature.

## Problemi comuni alla prima prova

| Problema | Soluzione |
|---|---|
| Mesh con 0 celle | Sposta il seed nel fluido libero (applica il suggerimento). |
| La geometria sparisce | Superficie aperta → **Ripara**; controlla le unità. |
| Upload rifiutato | Estensione fuori da `ALLOWED_GEOMETRY_EXTENSIONS` (default `.stl,.obj,.vtk,.vtp`). |
| Il solver diverge alle iterazioni 1–10 | Riduci la non-ortogonalità (mesh base più fine), controlla i valori in ingresso, parti con uno schema del primo ordine. |
| Niente in Risultati | La run è fallita prima di `foamToVTK`; leggi il log in *Simulazione*. |
| Forze senza campioni | Manca il function object `forces` o non ha girato. |

Vedi il [manuale](README.md#risoluzione-dei-problemi) per la tabella completa.
