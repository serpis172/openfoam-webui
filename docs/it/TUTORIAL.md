# Tutorial — flusso esterno attorno a un corpo

> 🇬🇧 [English version](../en/TUTORIAL.md) · [Manuale](README.md)

Obiettivo: simulare un flusso stazionario, incomprimibile e turbolento (k-ω SST) attorno a un
STL a 10 m/s, osservare pressione e linee di flusso e capire ogni scelta. Calcola ~30 minuti più il tempo del solver.

L'interfaccia e' disponibile in italiano e inglese (selettore IT/EN nell'intestazione, vicino allo stato *Salvato*).

> Gli screenshot usano un dataset sintetico di flusso potenziale attorno a una sfera
> (`scripts/demo_data.py`) per avere ogni pannello popolato. I numeri di una vera run OpenFOAM saranno diversi.

## 0. Prerequisiti

Lo stack è attivo (`http://localhost:8000`) e hai un **STL chiuso (watertight) in metri**, centrato
vicino all'origine, con direzione del flusso lungo **+X**. Se il modello è in millimetri, scalalo di 0.001 nel CAD
(l'analisi te lo segnalerà).

## 1. Crea il progetto

Dopo il login (se `AUTH_PASSWORD` e' impostata) in dashboard premi **Nuovo Progetto**, scegli il nome, il
**template** (es. *Internal Flow* o *External Aero*) e il solver proposto dal template (`simpleFoam` per lo
stazionario incomprimibile). Il template precompila solver, condizioni al contorno, mesh e parametri di run
iniziali, che potrai rivedere nei passi successivi. Più avanti la card mostrerà una miniatura automatica del
campo di pressione. La ricerca in dashboard e' ritardata (~250 ms) e la vista griglia/lista viene ricordata.

![Dashboard](images/01-dashboard.png)

## 2. Carica e analizza la geometria

Apri il progetto (passo **Geometria**). Trascina l'STL nel riquadro di upload: compare subito nel viewport.

![Geometria](images/02-geometria.png)

In **Analisi e suggerimenti** inserisci la velocità (10 m/s) e premi **Analizza**.

![Analisi](images/03-geometria-analisi.png)

Come leggerla:

* **Superficie chiusa: no** → premi **Ripara**. snappyHexMesh richiede una superficie chiusa.
* **Reynolds** (`U·L/ν`, con `L` = estensione lungo X e `ν` del materiale) indica il regime. Sotto ~5·10³ lo strumento
  suggerisce laminare; sopra, k-ω SST.
* **Prima cella y⁺=1 / 30** — altezza della prima cella per un y⁺ obiettivo, con stima di attrito su lastra piana
  (`Cf = 0.026·Re^(-1/7)`). Usa y⁺≈1 se risolvi lo strato limite (k-ω SST con layer), y⁺≈30 con funzioni di parete.
* **Bloccaggio** — area frontale / sezione del dominio. Oltre il 5 % le pareti falsano le forze.

Premi **Applica suggerimenti**: dimensione del dominio (3 L a monte, 6 L a valle, lati ampi), cella base, livello di
raffinamento di superficie, spessore del primo strato, modello di turbolenza e **`locationInMesh`** vengono compilati.

## 3. Mesh

Passa a **Mesh**, scegli **snappyHexMesh**. Controlla il viewport: il box wireframe è il dominio e il **pallino verde**
è il punto di seed.

> **Regola:** il pallino verde deve stare nel fluido, fuori dal corpo. Se è dentro il solido ottieni una mesh con 0 celle.
> Il suggerimento è sempre in un angolo del dominio, che per costruzione è fuori dalla bounding box della geometria.

Regola il raffinamento se serve (più *raffinamento di superficie* = celle più fini sul corpo; *strati limite* aggiunge layer
prismatici). Per un caso bidimensionale scegli **blockMesh** e poi **2D**: la mesh ha un solo strato di celle lungo z e i
patch `front`/`back` di tipo `empty`. Il 2D non è disponibile con snappyHexMesh e cfMesh, che non creano quei patch.
Premi **Genera Mesh**. A fine job il viewport mostra la mesh e **Qualità Mesh** riporta celle,
non-ortogonalità, skewness e aspect ratio. Un riquadro rosso significa mesh inutilizzabile: leggi il motivo prima di proseguire.

![Mesh](images/04-mesh.png)

## 4. Fisica

**Fisica**: stazionario · incomprimibile · isotermo · k-ω SST · materiale *aria*. Per un corpo riscaldato scegli
*Heat Transfer*: il solver suggerito diventa `buoyantSimpleFoam` (i solver buoyant accettano solo Aria in questa
versione). `interFoam` e' nel backend ma non ancora selezionabile dalla UI.

![Fisica](images/05-fisica.png)

## 5. Condizioni al contorno

**Condizioni al contorno** elenca le patch presenti nella mesh: `inlet`, `outlet`, `walls` (lati del dominio) e il tuo corpo
(con il nome del file STL). Scelta tipica: inlet = ingresso di velocità 10 m/s, outlet = uscita di pressione 0,
walls = slip/simmetria, corpo = parete no-slip. Una patch inesistente viene rifiutata con l'elenco di quelle valide.

![Condizioni al contorno](images/06-condizioni-contorno.png)

## 6. Esegui

**Simulazione**: controlla *Velocità ingresso* (10 m/s), *Iterazioni* (es. 1000 per una prima occhiata) e lascia attivo
*Riparti da zero*. Premi **Avvia**.

![Simulazione](images/07-simulazione.png)

* Il grafico mostra i residui **iniziali** per campo. Una run stazionaria sta convergendo quando scendono di 3–4 ordini
  di grandezza e si stabilizzano.
* **Annulla** ferma pulitamente l'intero process group (solver e rank MPI).
* Mentre un job gira il caso è **bloccato**: un secondo *Avvia* risponde «Simulazione già in corso» invece di corrompere il caso.

## 7. Risultati

Apri **Risultati**. Compare la pressione su un piano medio; attiva **Linee di flusso** per le streamline e **Clip** per
tagliare il volume.

![Linee di flusso](images/09-risultati-streamlines.png)
![Clip](images/10-risultati-clip.png)

Il pannello **Forze e coefficienti**, in cima alla pagina, mostra Cd, Cl e Cm nel tempo, il centro di pressione e il
bilanciamento (momento residuo attorno al centro di pressione). Se i riferimenti sono sbagliati i coefficienti sono
sbagliati: controlla velocità, area, densità e corda prima di leggere i numeri.

Suggerimenti: cambia il *campo* in `U` per la velocità; usa *Range manuale* per confrontare due run con la stessa scala
colori; **Screenshot PNG** salva la vista corrente; **Residui (CSV)** esporta la storia di convergenza.
Nello storico delle run puoi anche **confrontare due run** (residui e forze affiancati) e scaricare il **report PDF**
del caso.

## 8. Ispeziona e modifica i dizionari

![File](images/11-file.png)

**File** elenca tutto ciò che il generatore ha scritto (`system/controlDict`, `fvSchemes`, `fvSolution`,
`snappyHexMeshDict`, …). Puoi modificare e salvare un file. Ricorda: salvare di nuovo la configurazione da Mesh/Fisica rigenera
i dizionari e sovrascrive le modifiche manuali.

## Problemi comuni alla prima prova

| Problema | Soluzione |
|---|---|
| Mesh con 0 celle | Sposta il seed nel fluido libero (applica il suggerimento). |
| La geometria sparisce | Superficie aperta → **Ripara**; controlla le unità. |
| Il solver diverge alle iterazioni 1–10 | Riduci la non-ortogonalità (mesh base più fine), controlla i valori in ingresso, parti con uno schema del primo ordine. |
| Niente in Risultati | La run è fallita prima di `foamToVTK`; leggi il log in *Simulazione*. |

Vedi il [manuale](README.md#risoluzione-dei-problemi) per la tabella completa.
