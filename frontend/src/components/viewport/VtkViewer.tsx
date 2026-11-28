import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Loader2, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { vtkApi, type VtkFile } from '@/api/vtk'

/**
 * Viewer VTK nativo nel browser (vtk.js), al posto dell'iframe verso il
 * container `trame` separato.
 *
 * Cosa legge: polidata — i `.vtp` per patch che `foamToVTK` scrive in
 * `VTK/<case>_<time>/boundary/`, e i `.vtk` legacy. I volumi `.vtu` non sono
 * supportati: vtk.js 38 non include un reader per griglie non strutturate
 * (c'è solo polidata e immagini). Per vedere i campi volumetrici serve un
 * decennio di celle in più o un reader custom; qui non lo fingiamo: la UI
 * dice quali file sono apribili.
 *
 * vtk.js e i suoi moduli si caricano on demand (import dinamico): ~1 MB che
 * non devono entrare nel bundle iniziale di chi apre solo la dashboard.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
type VtkModules = {
  GenericRenderWindow: any
  XMLPolyDataReader: any
  PolyDataReader: any
  Actor: any
  Mapper: any
  ColorTransferFunction: any
  DataArray: any
  Plane: any
  ClipPolyData: any
}

let modulesPromise: Promise<VtkModules> | null = null

function loadVtkModules(): Promise<VtkModules> {
  if (!modulesPromise) {
    modulesPromise = (async () => {
      // Registra i moduli di rendering necessari (side-effect import).
      await import('@kitware/vtk.js/Rendering/Profiles/Geometry')

      const [grw, xmlReader, legacyReader, actor, mapper, ctf, dataArray, plane, clip] =
        await Promise.all([
          import('@kitware/vtk.js/Rendering/Misc/GenericRenderWindow'),
          import('@kitware/vtk.js/IO/XML/XMLPolyDataReader'),
          import('@kitware/vtk.js/IO/Legacy/PolyDataReader'),
          import('@kitware/vtk.js/Rendering/Core/Actor'),
          import('@kitware/vtk.js/Rendering/Core/Mapper'),
          import('@kitware/vtk.js/Rendering/Core/ColorTransferFunction'),
          import('@kitware/vtk.js/Common/Core/DataArray'),
          import('@kitware/vtk.js/Common/DataModel/Plane'),
          import('@kitware/vtk.js/Filters/Core/ClipPolyData'),
        ])

      return {
        GenericRenderWindow: grw.default,
        XMLPolyDataReader: xmlReader.default,
        PolyDataReader: legacyReader.default,
        Actor: actor.default,
        Mapper: mapper.default,
        ColorTransferFunction: ctf.default,
        DataArray: dataArray.default,
        Plane: plane.default,
        ClipPolyData: clip.default,
      }
    })()
  }

  return modulesPromise
}

function collectArrays(data: any): string[] {
  const names: string[] = []

  for (const dataset of [data.getPointData(), data.getCellData()]) {
    if (!dataset) continue
    for (let i = 0; i < dataset.getNumberOfArrays(); i += 1) {
      const name = dataset.getArray(i)?.getName?.()
      if (name && !name.startsWith('__')) names.push(name)
    }
  }

  return Array.from(new Set(names))
}

/**
 * I campi vettoriali (U) non si colorano direttamente: si passa alla
 * magnitudine. Aggiungo l'array derivato al dataset invece di calcolare
 * colori a mano nel mapper, cosi' il range e la legenda restano quelli
 * veri di VTK.
 */
function magnitudeName(data: any, vtk: VtkModules, name: string): string {
  const pointData = data.getPointData()
  const source = pointData?.getArrayByName(name) ?? data.getCellData()?.getArrayByName(name)
  if (!source || source.getNumberOfComponents() < 2) return name

  const derived = `${name} (magnitudine)`
  if (pointData.getArrayByName(derived)) return derived

  const tuples = source.getNumberOfTuples()
  const components = source.getNumberOfComponents()
  const values = new Float32Array(tuples)
  const tuple = new Array(components).fill(0)

  for (let i = 0; i < tuples; i += 1) {
    source.getTuple(i, tuple)
    let sum = 0
    for (let c = 0; c < components; c += 1) sum += tuple[c] * tuple[c]
    values[i] = Math.sqrt(sum)
  }

  const array = vtk.DataArray.newInstance({
    name: derived,
    numberOfComponents: 1,
    values,
  })
  pointData.addArray(array)

  return derived
}

interface ViewContext {
  grw: any
  renderer: any
  renderWindow: any
  actor: any
  data: any
  vtk: VtkModules
  /** Taglio lungo X: il piano resta sempre nella pipeline, spento vuol
   * dire "origine fuori dai bounds" invece di ricostruire il mapper. */
  plane: any
  clip: any
  bounds: { minX: number; maxX: number; center: [number, number, number] } | null
}

interface VtkViewerProps {
  projectId: string
}

export function VtkViewer({ projectId }: VtkViewerProps) {
  const [files, setFiles] = useState<VtkFile[]>([])
  const [file, setFile] = useState<VtkFile | null>(null)
  const [arrays, setArrays] = useState<string[]>([])
  const [field, setField] = useState('')
  const [stats, setStats] = useState<{ points: number; cells: number } | null>(null)
  const [range, setRange] = useState<[number, number] | null>(null)
  const [clipEnabled, setClipEnabled] = useState(false)
  const [clipPosition, setClipPosition] = useState(0.5)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const containerRef = useRef<HTMLDivElement>(null)
  const ctxRef = useRef<ViewContext | null>(null)

  const ensureContext = useCallback(async (vtk: VtkModules): Promise<ViewContext> => {
    if (ctxRef.current) return ctxRef.current

    const container = containerRef.current
    if (!container) throw new Error('Contenitore 3D non disponibile')

    const grw = vtk.GenericRenderWindow.newInstance({ background: [0.03, 0.06, 0.08] })
    grw.setContainer(container)
    grw.resize()

    const context: ViewContext = {
      grw,
      renderer: grw.getRenderer(),
      renderWindow: grw.getRenderWindow(),
      actor: null,
      data: null,
      vtk,
      plane: null,
      clip: null,
      bounds: null,
    }

    ctxRef.current = context
    return context
  }, [])

  const applyField = useCallback((context: ViewContext, name: string) => {
    const { vtk, renderer, renderWindow } = context
    const data = context.data
    if (!data || !name) return

    const resolved = magnitudeName(data, vtk, name)
    const pointArray = data.getPointData()?.getArrayByName(resolved)
    const cellArray = data.getCellData()?.getArrayByName(resolved)
    const array = pointArray ?? cellArray

    if (!array) {
      setError(`Campo ${name} non presente nel file`)
      return
    }

    if (context.actor) {
      renderer.removeActor(context.actor)
      context.actor.delete()
      context.actor = null
    }

    const mapper = vtk.Mapper.newInstance()
    if (context.clip) {
      mapper.setInputConnection(context.clip.getOutputPort())
    } else {
      mapper.setInputData(data)
    }
    mapper.setScalarVisibility(1)
    mapper.setUseLookupTableScalarRange(1)

    if (pointArray) {
      mapper.setScalarModeToUsePointFieldData()
    } else {
      mapper.setScalarModeToUseCellFieldData()
    }
    mapper.setColorByArrayName(resolved)

    const scalarRange = array.getRange()
    const low = scalarRange[0]
    const high = scalarRange[1] === low ? low + 1 : scalarRange[1]

    // Palette della roadmap: verde menta (valori bassi) -> rosso chiaro
    // (valori alti), passando per un neutro leggibile sul fondo scuro.
    const ctf = vtk.ColorTransferFunction.newInstance()
    ctf.addRGBPoint(low, 0.8, 1.0, 0.87)
    ctf.addRGBPoint(low + (high - low) * 0.5, 0.85, 0.85, 0.85)
    ctf.addRGBPoint(high, 1.0, 0.67, 0.67)

    mapper.setLookupTable(ctf)
    mapper.setScalarRange(low, high)

    const actor = vtk.Actor.newInstance()
    actor.setMapper(mapper)
    renderer.addActor(actor)

    context.actor = actor
    renderer.resetCamera()
    renderWindow.render()

    setRange([low, high])
  }, [])

  const loadFiles = useCallback(async () => {
    if (!projectId) return

    try {
      const response = await vtkApi.list(projectId)
      // Solo polidata: il resto (`.vtu`, `.vtm`) non e' apribile con questo
      // viewer e mostrarlo in elenco sarebbe una promessa falsa.
      const supported = response.files.filter(
        item => item.path.endsWith('.vtp') || item.path.endsWith('.vtk'),
      )
      setFiles(supported)
      setError(null)

      // Preferisco una parete al primo file alfabetico (di solito `0/`
      // interno o una patch di bordo poco interessante).
      if (!file && supported.length > 0) {
        const preferred =
          supported.find(item => /wall/i.test(item.path)) ?? supported[0]
        setFile(preferred)
      }
    } catch (e: any) {
      setError(e?.message ?? 'Impossibile elencare i risultati VTK')
    }
  }, [projectId, file])

  useEffect(() => {
    void loadFiles()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId])

  useEffect(() => {
    if (!file) return

    let cancelled = false
    setLoading(true)
    setError(null)
    setStats(null)

    ;(async () => {
      try {
        const vtk = await loadVtkModules()
        const buffer = await vtkApi.download(projectId, file.path)
        if (cancelled) return

        const isLegacy = file.path.endsWith('.vtk')
        const reader = isLegacy
          ? vtk.PolyDataReader.newInstance()
          : vtk.XMLPolyDataReader.newInstance()

        if (isLegacy) {
          reader.parseAsText(new TextDecoder().decode(buffer))
        } else {
          reader.parseAsArrayBuffer(buffer)
        }

        const data = reader.getOutputData()
        if (!data || data.getNumberOfPoints() === 0) {
          throw new Error(
            'Il file non contiene punti: la mesh potrebbe essere vuota o in un formato non supportato.',
          )
        }

        const context = await ensureContext(vtk)
        if (cancelled) return

        context.data = data

        // Pipeline di taglio: vtkPlane + vtkClipPolyData prima del mapper.
        // Ricreata a ogni file perche' l'input del filtro e' il nuovo dataset.
        const values = data.getBounds()
        context.bounds = {
          minX: values[0],
          maxX: values[1],
          center: [(values[0] + values[1]) / 2, (values[2] + values[3]) / 2, (values[4] + values[5]) / 2],
        }
        context.plane = vtk.Plane.newInstance()
        context.plane.setNormal(1, 0, 0)
        context.plane.setOrigin(context.bounds.minX, context.bounds.center[1], context.bounds.center[2])
        context.clip = vtk.ClipPolyData.newInstance()
        context.clip.setClipFunction(context.plane)
        context.clip.setInputData(data)
        const names = collectArrays(data)
        setArrays(names)

        const preferred = ['p', 'p_rgh', 'U'].find(name => names.includes(name)) ?? names[0] ?? ''
        setField(preferred)
        setStats({ points: data.getNumberOfPoints(), cells: data.getNumberOfCells() })

        applyField(context, preferred)
      } catch (e: any) {
        if (!cancelled) {
          setError(e?.message ?? 'Errore nel caricamento del file VTK')
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()

    return () => {
      cancelled = true
    }
  }, [file, projectId, ensureContext, applyField])

  useEffect(() => {
    if (!field || !ctxRef.current) return
    applyField(ctxRef.current, field)
  }, [field, applyField])

  // Taglio lungo X come percentuale dei bounds. Spento: piano appena fuori
  // dal minimo, cosi' la pipeline resta identica e non si ricostruisce il
  // mapper a ogni toggle.
  useEffect(() => {
    const context = ctxRef.current
    if (!context?.plane || !context.bounds) return

    const span = context.bounds.maxX - context.bounds.minX
    const t = clipEnabled ? clipPosition : -1e-6
    context.plane.setOrigin(
      context.bounds.minX + span * t,
      context.bounds.center[1],
      context.bounds.center[2],
    )
    context.renderWindow.render()
  }, [clipEnabled, clipPosition])

  // Cleanup: senza delete() i buffer WebGL restano allocati a ogni cambio
  // pagina (vtk.js non e' garbage collected come i componenti React).
  useEffect(() => {
    return () => {
      const context = ctxRef.current
      ctxRef.current = null

      if (!context) return
      try {
        if (context.actor) {
          context.renderer.removeActor(context.actor)
          context.actor.delete()
        }
        context.grw.delete()
      } catch {
        // Il contesto WebGL puo' essere gia' perso (tab chiusa, GPU reset).
      }
    }
  }, [])

  const resetCamera = () => {
    const context = ctxRef.current
    if (!context) return
    context.renderer.resetCamera()
    context.renderWindow.render()
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <select
          className="px-3 py-2 rounded-lg border bg-background text-sm max-w-xs"
          value={file?.path ?? ''}
          onChange={event => {
            const next = files.find(item => item.path === event.target.value) ?? null
            setFile(next)
          }}
          disabled={files.length === 0}
        >
          {files.length === 0 && <option value="">Nessun file VTK disponibile</option>}
          {files.map(item => (
            <option key={item.path} value={item.path}>
              {item.path}
            </option>
          ))}
        </select>

        <select
          className="px-3 py-2 rounded-lg border bg-background text-sm"
          value={field}
          onChange={event => setField(event.target.value)}
          disabled={arrays.length === 0}
        >
          {arrays.length === 0 && <option value="">Nessun campo</option>}
          {arrays.map(name => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>

        <Button variant="outline" size="sm" className="gap-2" onClick={() => void loadFiles()}>
          <RefreshCw className="w-4 h-4" />
          Aggiorna
        </Button>

        <Button variant="outline" size="sm" onClick={resetCamera} disabled={!stats}>
          Reset camera
        </Button>

        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <input
            type="checkbox"
            checked={clipEnabled}
            onChange={event => setClipEnabled(event.target.checked)}
            disabled={!stats}
          />
          Piano di taglio
        </label>

        {clipEnabled && (
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={clipPosition}
            onChange={event => setClipPosition(Number(event.target.value))}
            className="w-32"
            title="Posizione del piano lungo X"
          />
        )}

        {stats && (
          <span className="text-xs text-muted-foreground">
            {stats.points.toLocaleString()} punti · {stats.cells.toLocaleString()} celle
          </span>
        )}
      </div>

      <div className="relative rounded-lg overflow-hidden border" style={{ height: 560 }}>
        <div ref={containerRef} className="absolute inset-0" />

        {loading && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/40 text-sm text-white gap-2">
            <Loader2 className="w-4 h-4 animate-spin" />
            Caricamento VTK…
          </div>
        )}

        {!loading && !stats && !error && (
          <div className="absolute inset-0 flex items-center justify-center">
            <EmptyState
              title="Nessun risultato VTK"
              description="Esegui una simulazione (o solo il meshing): i file .vtp delle patch compaiono qui appena foamToVTK ha finito."
            />
          </div>
        )}

        {error && (
          <div className="absolute bottom-3 left-3 right-3 rounded-lg bg-destructive/90 text-white text-xs p-3">
            {error}
          </div>
        )}

        {range && (
          <div className="absolute top-3 right-3 rounded-lg bg-black/60 px-3 py-2 text-[10px] text-white">
            <div className="font-mono mb-1">{field}</div>
            <div className="h-2 w-28 rounded" style={{ background: 'linear-gradient(to right, #ccffdd, #d9d9d9, #ffaaaa)' }} />
            <div className="flex justify-between mt-1 font-mono">
              <span>{range[0].toExponential(2)}</span>
              <span>{range[1].toExponential(2)}</span>
            </div>
          </div>
        )}
      </div>

      <p className="text-[11px] text-muted-foreground">
        Viewer nativo vtk.js su polidata: le patch di bordo (`.vtp`) e i file
        legacy `.vtk`. I volumi `.vtu`/`.vtm` non sono ancora apribili: per
        quelli resta disponibile il viewer Trame.
      </p>
    </div>
  )
}
