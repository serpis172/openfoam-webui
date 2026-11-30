# Risultati e visualizzazione

`foamToVTK -ascii` viene eseguito dal worker dopo il meshing e dopo la
simulazione. Scrive una cartella per ogni tempo salvato:

```
VTK/
└── <caso>_<tempo>/
    ├── internal.vtu            campo interno (volumi)
    └── boundary/
        ├── inlet.vtp
        ├── outlet.vtp
        └── walls.vtp           un file per patch di bordo
```

Tutti i file sono **ASCII**: i parser in `frontend/src/lib/` leggono solo
`DataArray` ASCII. Le sezioni binarie o `appended` vengono saltate di
proposito invece di produrre numeri casuali.

La pagina **Risultati** ha tre viste, selezionate sopra il viewer.

## 1. Superfici (patch)

Legge i `.vtp` (VTK XML PolyData) con `frontend/src/lib/vtp.ts`.

- **File** — ogni patch, tutti i tempi; il tempo più recente è
  preselezionato (`VTK/<caso>_<tempo>/…`), perché t=0 è di norma un campo
  iniziale piatto.
- **Campo** — qualsiasi array in `PointData`. I vettori (`U`) sono
  mostrati come modulo, che è ciò che colora un post-processore.
- **Range colori** — *completo* (min/max) oppure *2–98%* percentili.
- **Piano di taglio** — lungo X, con slider.
- **Screenshot** — salva un PNG della scena corrente (il renderer usa
  `preserveDrawingBuffer`, altrimenti il buffer sarebbe già vuoto al
  click).
- **Animazione** — percorre i tempi salvati della patch aperta (400 ms per
  frame). È disabilitata quando il caso ha un solo tempo: riduci
  `write_interval` o aumenta `end_time` nello step fisica per avere più
  frame.

L'inquadratura è automatica e proporzionale al bounding box, così una
patch `walls` chiusa non mette la camera dentro l'oggetto.

## 2. Volume

Legge i `.vtu` (VTK XML UnstructuredGrid) con `frontend/src/lib/vtu.ts` e
deriva la geometria in `frontend/src/lib/volume.ts`. Un volume non si può
disegnare così com'è: serve una superficie, e il viewer offre le tre
standard.

| Modalità | Cosa calcola | Controlli |
|---|---|---|
| **Sezione** | intersezione della mesh con un piano | asse X/Y/Z, slider di posizione |
| **Iso-superficie** | la superficie dove il campo vale un valore | slider del livello nel range colori |
| **Linee di flusso** | curve integrali di `U` | numero di semi sulla faccia di ingresso |

### Come viene costruita la geometria

Tutto è una sola operazione: intersecare una cella con un campo scalare
lineare. Una cella (esaedro, tetraedro, cuneo, piramide) è convessa e il
campo è interpolato linearmente sui vertici, quindi sia un taglio piano
sia un'iso-superficie producono un **poligono convesso** con i vertici
sugli spigoli della cella. Il codice raccoglie le intersezioni sugli
spigoli, le ordina per angolo attorno al centroide e triangola a ventaglio.

Due celle vicine calcolano lo stesso punto di intersezione sullo spigolo
condiviso (stessa interpolazione), quindi la superficie derivata non ha
crepe tra le celle — cosa che una tabella marching cubes per cella non
garantirebbe con tipi di cella misti.

Le linee di flusso usano un'integrazione midpoint (RK2) con passo
`diagonale del box / 400`, seminate su un reticolo sulla faccia di
ingresso (x-min, la stessa faccia della patch `inlet`). La velocità in un
punto arbitrario è la media pesata sull'inverso della distanza degli 8
vertici più vicini; semi e integrazione si fermano uscendo dal dominio o
quando la velocità si annulla.

### Approssimazioni (dichiarate, non nascoste)

- I valori dentro una cella sono **lineari**: su una mesh grossolana le
  iso-superfici appaiono sfaccettate.
- L'interpolazione delle linee di flusso è sui vertici, non barycentrica
  per cella. È accurata dentro una zona raffinata ed economica su mesh
  grandi; non sostituisce una stream function calcolata dal solver.
- La sezione assume celle convesse (vero per i tipi scritti da
  `foamToVTK`; un tipo poliedrico viene saltato).
- Il viewer riporta quanti vertici ha disegnato; una scena vuota
  significa che il piano è fuori dalla mesh o che il livello iso non
  attraversa il campo.

### Prestazioni

Il parsing è basato su espressioni regolari invece che su DOM,
specificamente perché un `.vtu` con qualche milione di celle non costruisca
un albero XML di numeri. Anche così, tutto gira nel thread principale del
client: un caso molto grande metterà in pausa la pagina per qualche
secondo. Per volumi da milioni di celle si usa il viewer Trame, oppure si
esporta il VTK su un sottoinsieme di tempi.

## 3. Trame

`viz/` esegue un server trame + PyVista con il volume dei casi montato in
sola lettura. È incorporato nella pagina (stesso protocollo della pagina,
quindi nessun mixed content) o aperto a schermo intero; l'URL è
`<protocollo>//<host>:${VIZ_PORT}` salvo `VITE_VIZ_URL` impostata a
build-time. Un solo processo trame significa che tutte le tab del browser
condividono caso caricato e stato della camera.

## Range colori

Entrambi i viewer nativi usano una palette (menta → neutro → salmone) e un
solo controllo:

- **completo** — minimo e massimo reali del campo;
- **2–98%** — secondo e novantottesimo percentile (`lib/colorRange.ts`).

La modalità percentili esiste perché i campi RANS contengono quasi sempre
una singola cella fuori scala (un valore a parete, un punto di ristagno).
Con il range completo il resto della mappa collassa su un colore. Un campo
piatto mostra `uniforme` in legenda invece di un intervallo finto, e i
valori `NaN`/infiniti sono ignorati nel calcolo di entrambi i range.

## Esportazioni

| Esportazione | Dove | Formato |
|---|---|---|
| Forze e momenti | Risultati → *Forze e momenti (CSV)* | `time,fx,fy,fz,mx,my,mz` |
| Residui | Risultati → *Residui (CSV)* | `sample,<campi…>` |
| Caso intero | Risultati → *Scarica Tutto (ZIP)* | ZIP della cartella del caso |

Le forze vengono dal function object `forces`
(`postProcessing/forces/<startTime>/forces.dat`); i tre contributi per
direzione (pressione, viscoso, poroso) sono sommati, che è la forza totale
sulla patch. I residui vengono da `postProcessing/residuals.json` scritto
dal worker. Un campo con meno campioni lascia vuote le celle rimanenti
invece di ripetere l'ultimo valore.

## Anteprima per la dashboard

Alla fine di una run completa il worker rende una sezione del campo di
pressione con PyVista (`worker/thumbnails.py`) e la salva in
`postProcessing/thumbnail.png` (960×540, sfondo del viewport `#071013`).
La dashboard mostra l'anteprima al posto del cubo segnaposto quando il
file esiste; l'immagine si scarica via `axios` perché l'endpoint
richiede autenticazione e un `<img src>` non manderebbe la chiave.

Il rendering è **best-effort**: in un container senza display può fallire
(manca `xvfb`, driver OpenGL, nessun campo). In quel caso il job resta
riuscito e il motivo finisce in `report.json` come `thumbnail_error`. Il
file non viene rigenerato on-demand dal server web: una dashboard con
molti casi non avvia nessun render.

## Dati su disco

```
postProcessing/
├── mesh_report.json    celle, punti, facce, metriche di qualità, statistiche anteprima
├── residuals.json      {campo: [residuo finale per campione]}
├── report.json         riepilogo checkMesh dopo una run completa
├── mesh_preview.glb    glTF in file unico per l'anteprima mesh
├── thumbnail.png       anteprima PNG della run per la dashboard
└── forces/<t>/forces.dat
```

L'anteprima mesh (`worker/mesh_export.py`) estrae la superficie di bordo
con PyVista, la triangola, la decima sopra 300 000 triangoli ed esporta un
`.glb` autoconsistente.
