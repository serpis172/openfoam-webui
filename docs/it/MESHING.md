# Guida al meshing

Tre backend, un'unica pipeline: l'API scrive i dizionari, il worker
esegue il mesher, `checkMesh` valida il risultato e la run viene bloccata
se la mesh è inutilizzabile. Questa pagina spiega cosa produce ciascun
mesher, come si chiamano le patch e come le impostazioni diventano
sintassi OpenFOAM.

## Scegliere il mesher

| Mesher | Quando usarlo | STL richiesto | Nomi delle patch |
|---|---|---|---|
| `blockMesh` | box semplici, condotti, prove rapide di fisica | no | `inlet`, `outlet`, `walls` |
| `snappyHexMesh` | STL pulito di un oggetto, raffinamento locale, strati limite | sì | le tre sopra + il nome del file STL (senza estensione) |
| `cfMesh` (`cartesianMesh`) | STL industriali "sporchi", mesh cartesiane veloci | sì | *interno*: le tre sopra + stem dell'STL; *esterno*: solo `inlet`, `outlet`, `walls` |

L'elenco delle patch non è estetico: il modello delle boundary condition
richiede una voce per ogni patch della mesh e rifiuta voci per patch che
non esisteranno. Il frontend rispecchia lo stesso elenco
(`frontend/src/lib/patchBoundaries.ts`), così il pannello BC resta valido
mentre si cambia mesher.

## blockMesh

`system/blockMeshDict` è generato da *Dominio → Min/Max* e *celle* (o
dallo slider *Dimensione cella base*, che ricava i conteggi). Un blocco,
grading uniforme, tre patch:

- `inlet` — faccia x-min;
- `outlet` — faccia x-max;
- `walls` — le altre quattro facce.

La direzione del flusso è **+X** in tutta l'applicazione.

## snappyHexMesh

Pipeline: `blockMesh` (background) → `snappyHexMesh -overwrite` →
`checkMesh`.

| Impostazione UI | Voce nel dizionario |
|---|---|
| STL scelto in Geometria | `geometry/<file>.stl { type triSurfaceMesh; name <stem>; }` |
| Raffinamento superficiale | `refinementSurfaces/<stem> { level (n n); }` |
| Fasce per distanza | `refinementRegions/geometry { mode distance; levels ((d l) ...); }` |
| Regioni di raffinamento (box) | `geometry/<nome> { type searchableBox; }` + `refinementRegions/<nome> { mode inside; levels ((1e15 l)); }` |
| Strati limite | `addLayersControls/layers/<stem> { nSurfaceLayers n; }` |
| Spessore primo layer / crescita | `addLayersControls` (`finalLayerThickness`, `expansionRatio`) |
| Punto nel fluido | `castellatedMeshControls/locationInMesh` |

Note:

- La patch della superficie prende lo **stem del file STL**
  (`geometry.v2.final.stl` → `geometry.v2.final`), lo stesso valore usato
  dal modello per validare le boundary.
- `locationInMesh` deve stare nel fluido e fuori dal solido. Il default è
  un angolo del dominio, perché `(0,0,0)` è quasi sempre dentro
  l'oggetto e produce una mesh a 0 celle.
- Le fasce per distanza sono ordinate e deduplicate dal modello:
  snappyHexMesh richiede distanze crescenti.
- Il feature snapping (`features ( )`) non viene generato di proposito:
  nessun `.eMesh` viene estratto, quindi la lista resta vuota invece di
  riferirsi a file che non esistono.

## cfMesh (cartesianMesh)

`system/meshDict` è generato con dimensioni assolute, perché cfMesh
ragiona in lunghezze, non in celle per direzione:

```text
surfaceFile        "constant/triSurface/<surface>"
maxCellSize        <dimensione cella base>   (UI: Dimensione Cella Base)
boundaryCellSize   maxCellSize / 2^surface_refinement
minCellSize        esplicito, oppure derivato e limitato a boundaryCellSize
boundaryLayers     { nLayers; thicknessRatio; maxFirstLayerThickness; }
localRefinement    { "<surface>" { cellSize; refinementThickness; } }
objectRefinements  { <box> { type box; min; max; cellSize; } }
surfaceFeatureExtraction { "<surface>" { featureAngle 30; } }
```

- `surfaceFile` è relativo alla radice del caso; cfMesh non cerca da solo
  in `constant/triSurface` (senza prefisso si ferma con
  `No such file <case>/<file>.stl`).
- **Raffinamento locale**: viene scritto solo se sono definite fasce per
  distanza. cfMesh accetta *una* fascia graduata per superficie
  (`cellSize` + `refinementThickness`, lo spessore in celle), mentre
  snappyHexMesh ne accetta una lista. Il generatore usa quindi la fascia
  più fine come `cellSize` e la distanza più ampia come spessore:
  `refinementThickness = distanza_massima / cellSize`. La transizione
  verso `maxCellSize` la fa la crescita di cfMesh. Senza fasce resta solo
  `boundaryCellSize` vicino alla parete: il comportamento dei casi
  esistenti non cambia.
- `minCellSize` è esposto nella UI; se è maggiore di `boundaryCellSize`
  cfMesh rifiuta il dizionario, quindi il generatore lo limita. Vuoto
  significa "derivato dal raffinamento di superficie".
- Le regioni `objectRefinements` usano
  `cellSize = maxCellSize / 2^livello`.

### Interno ed esterno

`cartesianMesh` mescola sempre il volume **delimitato** dalla superficie
fornita:

- `cfmesh_domain = "internal"` — lo STL racchiude il volume da mescolare
  (un condotto, una valvola, un plenum). La patch dell'oggetto è lo stem
  dell'STL.
- `cfmesh_domain = "external"` — il fluido *attorno* all'oggetto. Il
  backend costruisce un secondo STL,
  `constant/triSurface/<stem>_domain.stl`, dal box del dominio e
  dall'oggetto: tre solid chiamati `inlet` (faccia x-min), `outlet` (le
  altre cinque facce) e `walls` (la geometria dell'oggetto copiata
  dall'STL caricato). cfMesh raggruppa le facce per nome del solid,
  quindi il caso esce dal meshing con le patch che le boundary condition
  di default nominano già.

Il worker esegue poi `changeDictionary` (solo per il dominio esterno),
perché cfMesh marca ogni patch come `wall`: senza, le wall function e
`wallDist` tratterebbero inlet/outlet del tunnel come pareti e
distorcerebbero la distanza di parete del k-ω SST.

Lo STL derivato viene ricostruito a ogni salvataggio della
configurazione, quindi cambiare geometria o dominio aggiorna davvero
quello che cfMesh legge. È un file derivato, non un dato dell'utente: il
worker rifiuta di partire se manca invece di mescolare una superficie
vecchia.

Verificato con ESI OpenFOAM v2406 su un cubo da 1 m: 3348 celle di
fluido (3456 sarebbe il cubo pieno), `checkMesh` → `Mesh OK.`, patch
`inlet`/`outlet` di tipo `patch`, `walls` di tipo `wall`.

## Analisi della geometria

Prima di meshare, il caso può analizzare l'STL sul server
(`GET /api/cases/{id}/geometry`, pannello *Geometria → Analisi
Geometrica*). Il calcolo sta sul server perché è lì che il file esiste:
dopo un reload il browser non ha più i byte caricati.

| Metrica | Come viene calcolata |
|---|---|
| Bounding box, dimensione | vertici dei triangoli, non le normali |
| Area della superficie | somma delle aree dei triangoli |
| Volume | somma dei volumi con segno dei tetraedri rispetto all'origine; il segno dice se le normali puntano fuori |
| **Area frontale** | sagoma proiettata sul piano y-z: metà della somma dei valori assoluti delle proiezioni. Esatta per una superficie chiusa, stima per eccesso per una aperta |
| **Lunghezza caratteristica** | estensione in x (direzione del flusso); se è nulla (piastra normale al flusso) la media delle altre due |
| Chiusura | spigoli con un solo triangolo (buchi), con più di due (non-manifold), due triangoli che percorrono lo spigolo nello stesso verso (normale invertita), triangoli duplicati o degeneri |

La lunghezza caratteristica è quella che serve al Reynolds in Fisica:
il pulsante *Usa L in Fisica* la scrive nei valori di riferimento, senza
ricopiarla a mano dal CAD.

### Riparazione

*Ripara geometria* (`POST /api/cases/{id}/geometry/repair`) scrive
`<nome>_repaired.stl` accanto all'originale, che **non viene toccato**:

- salda i vertici coincidenti (un STL duplica i vertici ad ogni
triangolo, quindi senza saldatura ogni spigolo sembrerebbe aperto);
- rimuove i triangoli degeneri (area nulla) e duplicati;
- propaga un orientamento coerente sui triangoli adiacenti e orienta
**ogni componente connessa** con il proprio volume: un STL con più solidi
disgiunti (ala e fusoliera, ruote) non resta con i solidi successivi
al primo come sono arrivati. Il riepilogo riporta `components` e
`inverted_components`;
- **non tappa i buchi**: chiuderli automaticamente su un CAD sconosciuto
produce facce che nessuno ha disegnato. Se restano bordi aperti il
report lo dice e il modello va chiuso nel CAD.

Sopra ~400 000 triangoli il controllo per spigolo viene saltato per non
occupare memoria (un dizionario per spigolo costa più del file): bbox,
aree, volume e area frontale restano calcolati e la risposta ha
`topology_checked: false` con `closed: null`.

## Dimensionamento del dominio

Due strade:

1. **Manuale** — scrivi Min/Max e i conteggi di celle.
2. **Dal modello** — *Dominio → Calcola* invia a
   `POST /api/cases/{id}/domain-suggestion`; il backend legge il bounding
   box dell'STL (`backend/app/domain_auto.py`) e restituisce una
   proposta.

La regola automatica usa l'estensione in direzione del flusso come
lunghezza di riferimento `L` (per un oggetto senza estensione in x, la
media delle altre due):

| Direzione | Estensione |
|---|---|
| a monte | `bounds_min.x − upstream · L`, default 1 |
| a valle | `bounds_max.x + downstream · L`, default 3 |
| laterale (y, z) | centrata sull'oggetto, almeno metà oggetto più `rapporto · L` |

Vengono restituiti anche:

- `reference_length` — la `L` usata;
- `cells` — dalla dimensione di cella richiesta (la UI invia lo slider
  *Dimensione cella base*), così la proposta corrisponde a quello che
  l'utente stava guardando;
- `blockage_ratio` — area frontale dell'oggetto divisa per l'area
  frontale del dominio. Oltre il 5% circa il risultato inizia a
  dipendere dai contorni; la UI lo evidenzia in ambra.

La proposta è un suggerimento: viene applicata al form e resta
modificabile prima del salvataggio.

## Quality gate

Dopo `checkMesh` viene scritto `postProcessing/mesh_report.json` e il
worker lo valida (`worker/mesh_validation.py`):

| Condizione | Effetto |
|---|---|
| 0 celle o 0 punti | **non valida** — la geometria non interseca il dominio |
| celle invertite (se riportate) | **non valida** — normali sbagliate o superficie auto-intersecante |
| skewness massima > 0.95 | **non valida** |
| non-ortogonalità massima > 85° | **non valida** |
| skewness > 0.85 | avviso |
| non-ortogonalità > 65° | avviso |
| aspect ratio > 1000 | avviso (normale per gli strati limite) |
| celle < 1 000 o > 50 000 000 | avviso |

Una mesh non valida ferma la run completa **prima** di
`decomposePar`/solver, con il motivo mostrato in UI. Un job di solo
meshing arriva comunque in fondo, così il motivo è leggibile (e
l'anteprima viene saltata, perché sarebbe fuorviante). `checkMesh` non
riporta da solo il numero di celle invertite, quindi quel controllo
scatta solo quando la metrica è presente.

## Risoluzione problemi

| Messaggio | Significato |
|---|---|
| `system/blockMeshDict mancante` | il caso non ha i dizionari generati: salva di nuovo la configurazione |
| `File STL ... non trovato in constant/triSurface` | la geometria scelta non c'è più: ricaricala e premi **Usa** |
| `Dominio cfMesh ... mancante` | cfMesh esterno selezionato ma lo STL del dominio non è stato costruito: salva di nuovo la configurazione |
| `Mesh has zero cells` | `locationInMesh` dentro il solido, oppure il dominio non contiene l'oggetto |
| `Step cartesianMesh fallito con codice 1` | leggi la coda del log nell'errore; cause tipiche: `minCellSize` maggiore di `boundaryCellSize` o superficie che non chiude un volume |
| `Step snappyHexMesh fallito ...` | di solito `locationInMesh` o un STL non a tenuta; i dettagli sono in `log.snappyHexMesh` |
