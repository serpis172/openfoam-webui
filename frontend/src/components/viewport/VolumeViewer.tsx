import React, { useEffect, useMemo, useState } from 'react'
import { Canvas } from '@react-three/fiber'
import { OrbitControls } from '@react-three/drei'
import * as THREE from 'three'
import { Loader2, RotateCcw, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { CameraRig } from './CameraRig'
import { vtkApi, type VtkFile } from '@/api/vtk'
import { parseVtu, type VtuVolume } from '@/lib/vtu'
import { extractIsoSurface, extractSlice, extractStreamlines, volumeBounds } from '@/lib/volume'
import { colorRange, type RangeMode } from '@/lib/colorRange'
import { PALETTE_GRADIENT, vertexColors } from '@/lib/palette'
import { scalarValues } from '@/lib/vtp'
import { timeOf } from '@/lib/vtkPaths'

/**
 * Viewer dei volumi `.vtu` (`VTK/<case>_<time>/internal.vtu`), il file che
 * `foamToVTK` scrive per il campo interno.
 *
 * A differenza delle patch di bordo, un volume non si puo' disegnare "cosi'
 * com'e'": serve una superficie. Le tre viste qui sotto sono le stesse di un
 * post-processore, implementate in `lib/volume.ts` senza dipendenze:
 *
 *  - **Sezione** — intersezione del volume con un piano x/y/z;
 *  - **Iso-superficie** — superficie a campo costante (p, k, velocita'...);
 *  - **Linee di flusso** — integrazione del campo di velocita' da una griglia
 *    di semi sulla faccia di ingresso.
 *
 * Il colore usa la stessa palette del viewer delle patch e lo stesso range
 * (completo o 2-98%). Il calcolo e' sincrono: su mesh molto grandi il primo
 * disegno puo' richiedere qualche secondo, ed e' per questo che la UI mostra
 * lo stato di caricamento invece di sembrare bloccata.
 */

type VolumeMode = 'slice' | 'iso' | 'streamlines'
type Axis = 0 | 1 | 2

const AXIS_LABELS: { id: Axis; label: string }[] = [
  { id: 0, label: 'X' },
  { id: 1, label: 'Y' },
  { id: 2, label: 'Z' },
]

const MODES: { id: VolumeMode; label: string; hint: string }[] = [
  { id: 'slice', label: 'Sezione', hint: 'piano di taglio nel volume' },
  { id: 'iso', label: 'Iso-superficie', hint: 'superficie a campo costante' },
  { id: 'streamlines', label: 'Linee di flusso', hint: 'integrate dal campo U' },
]

function SurfaceMesh({
  positions,
  values,
  range,
}: {
  positions: Float32Array
  values: Float32Array
  range: [number, number]
}) {
  const geometry = useMemo(() => {
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    geo.setAttribute('color', new THREE.BufferAttribute(vertexColors(values, range), 3))
    geo.computeVertexNormals()
    geo.computeBoundingBox()
    return geo
  }, [positions, values, range])

  useEffect(() => () => geometry.dispose(), [geometry])

  return (
    <>
      <ambientLight intensity={0.55} />
      <directionalLight position={[10, 10, 7]} intensity={0.35} />
      <mesh geometry={geometry}>
        <meshStandardMaterial
          vertexColors
          side={THREE.DoubleSide}
          metalness={0.05}
          roughness={0.7}
        />
      </mesh>
      {geometry.boundingBox && <CameraRig bounds={geometry.boundingBox} resetKey={0} />}
    </>
  )
}

function StreamlineLines({
  positions,
  values,
  range,
}: {
  positions: Float32Array
  values: Float32Array
  range: [number, number]
}) {
  const geometry = useMemo(() => {
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    geo.setAttribute('color', new THREE.BufferAttribute(vertexColors(values, range), 3))
    return geo
  }, [positions, values, range])

  useEffect(() => () => geometry.dispose(), [geometry])

  return (
    <lineSegments geometry={geometry}>
      <lineBasicMaterial vertexColors toneMapped={false} />
    </lineSegments>
  )
}

interface VolumeViewerProps {
  projectId: string
}

export function VolumeViewer({ projectId }: VolumeViewerProps) {
  const [files, setFiles] = useState<VtkFile[]>([])
  const [file, setFile] = useState<VtkFile | null>(null)
  const [volume, setVolume] = useState<VtuVolume | null>(null)
  const [mode, setMode] = useState<VolumeMode>('slice')
  const [field, setField] = useState('')
  const [axis, setAxis] = useState<Axis>(0)
  const [sliceFraction, setSliceFraction] = useState(0.5)
  const [isoValue, setIsoValue] = useState<number | null>(null)
  const [seedCount, setSeedCount] = useState(25)
  const [rangeMode, setRangeMode] = useState<RangeMode>('full')
  const [resetKey, setResetKey] = useState(0)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const loadFiles = async (keepSelection = true) => {
    if (!projectId) return

    try {
      const response = await vtkApi.list(projectId)
      // Solo UnstructuredGrid: .vtp e .vtm sono altro (polydata, multiblock)
      // e questo viewer non li disegna.
      const supported = response.files
        .filter(item => item.path.endsWith('.vtu'))
        .sort((a, b) => timeOf(b.path) - timeOf(a.path))

      setFiles(supported)
      setError(null)

      const current = keepSelection ? supported.find(item => item.path === file?.path) : null
      const next = current ?? supported[0] ?? null
      setFile(next)
    } catch (e: any) {
      setError(e?.message ?? 'Impossibile elencare i volumi VTK')
    }
  }

  useEffect(() => {
    void loadFiles(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId])

  useEffect(() => {
    if (!file) {
      setVolume(null)
      return
    }

    let cancelled = false
    setLoading(true)
    setError(null)

    ;(async () => {
      try {
        const buffer = await vtkApi.download(projectId, file.path)
        const parsed = parseVtu(new TextDecoder().decode(buffer))
        if (cancelled) return

        setVolume(parsed)

        const names = parsed.arrays.map(item => item.name)
        setField(current => {
          if (current && names.includes(current)) return current
          return ['p', 'p_rgh', 'U'].find(name => names.includes(name)) ?? names[0] ?? ''
        })
      } catch (e: any) {
        if (!cancelled) {
          setVolume(null)
          setError(e?.message ?? 'Errore nel caricamento del volume VTK')
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()

    return () => {
      cancelled = true
    }
  }, [file, projectId])

  const bounds = useMemo(() => (volume ? volumeBounds(volume) : null), [volume])

  const array = useMemo(
    () => volume?.arrays.find(item => item.name === field) ?? volume?.arrays[0],
    [volume, field],
  )

  const fieldRange = useMemo(() => {
    if (!array) return [0, 1] as [number, number]
    return colorRange(scalarValues(array), rangeMode)
  }, [array, rangeMode])

  // Campo con cui colorare una iso-superficie: il primo vettoriale diverso dal
  // campo scalare usato per il livello (di norma la velocita'), altrimenti il
  // campo stesso - che produce una superficie a colore uniforme.
  const colorField = useMemo(() => {
    if (!volume || !array) return undefined
    return volume.arrays.find(item => item.components === 3 && item.name !== array.name) ?? array
  }, [volume, array])

  const velocity = useMemo(
    () => volume?.arrays.find(item => item.components === 3),
    [volume],
  )

  const colorRangeForSurface = useMemo(() => {
    if (!colorField) return fieldRange
    return colorRange(scalarValues(colorField), rangeMode)
  }, [colorField, rangeMode, fieldRange])

  // Valore iso di default: meta' del range visibile, ricalcolato quando
  // cambiano campo o modalita' di range. Senza, passando da p a U il numero
  // precedente cadrebbe fuori scala e la superficie sarebbe vuota.
  useEffect(() => {
    const [low, high] = colorRangeForSurface
    setIsoValue(low === high ? low : low + (high - low) * 0.5)
  }, [colorRangeForSurface])

  const slicePosition = useMemo(() => {
    if (!bounds) return 0
    return bounds.min[axis] + (bounds.max[axis] - bounds.min[axis]) * sliceFraction
  }, [bounds, axis, sliceFraction])

  const surface = useMemo(() => {
    if (!volume || !array) return null

    if (mode === 'slice') {
      return { kind: 'surface' as const, data: extractSlice(volume, array, axis, slicePosition) }
    }

    if (mode === 'iso' && isoValue !== null) {
      return {
        kind: 'surface' as const,
        data: extractIsoSurface(volume, array, isoValue, colorField),
      }
    }

    if (mode === 'streamlines' && velocity) {
      return {
        kind: 'lines' as const,
        data: extractStreamlines(volume, velocity, { seedCount }),
      }
    }

    return null
  }, [volume, array, mode, axis, slicePosition, isoValue, colorField, velocity, seedCount])

  const sceneBounds = useMemo(() => {
    if (!bounds) return null
    return new THREE.Box3(
      new THREE.Vector3(...bounds.min),
      new THREE.Vector3(...bounds.max),
    )
  }, [bounds])

  const vertexCount = surface
    ? (surface.data as { positions: Float32Array }).positions.length / 3
    : 0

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
          {files.length === 0 && <option value="">Nessun volume VTK disponibile</option>}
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
          disabled={!volume || volume.arrays.length === 0}
        >
          {!volume && <option value="">Nessun campo</option>}
          {volume?.arrays.map(item => (
            <option key={item.name} value={item.name}>
              {item.name}{item.components > 1 ? ` (modulo, ${item.components} componenti)` : ''}
            </option>
          ))}
        </select>

        <div className="flex rounded-lg border overflow-hidden">
          {MODES.map(option => (
            <button
              key={option.id}
              type="button"
              title={option.hint}
              onClick={() => setMode(option.id)}
              className={`text-xs px-2.5 py-2 ${
                mode === option.id ? 'bg-primary text-primary-foreground' : 'hover:bg-muted'
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>

        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <input
            type="checkbox"
            checked={rangeMode === 'percentile'}
            onChange={event => setRangeMode(event.target.checked ? 'percentile' : 'full')}
          />
          Range 2–98%
        </label>

        <Button variant="outline" size="sm" className="gap-2" onClick={() => void loadFiles()}>
          <RefreshCw className="w-4 h-4" />
          Aggiorna
        </Button>

        <Button
          variant="outline"
          size="sm"
          className="gap-2"
          onClick={() => setResetKey(key => key + 1)}
          disabled={!volume}
        >
          <RotateCcw className="w-4 h-4" />
          Reset camera
        </Button>
      </div>

      {mode === 'slice' && (
        <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          <div className="flex rounded-lg border overflow-hidden">
            {AXIS_LABELS.map(option => (
              <button
                key={option.id}
                type="button"
                onClick={() => setAxis(option.id)}
                className={`px-2.5 py-1.5 ${
                  axis === option.id ? 'bg-primary text-primary-foreground' : 'hover:bg-muted'
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={sliceFraction}
            onChange={event => setSliceFraction(Number(event.target.value))}
            className="w-56"
          />
          <span className="font-mono">{slicePosition.toPrecision(4)} m</span>
        </div>
      )}

      {mode === 'iso' && (
        <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          <span>Livello</span>
          <input
            type="range"
            min={colorRangeForSurface[0]}
            max={colorRangeForSurface[1] === colorRangeForSurface[0]
              ? colorRangeForSurface[0] + 1
              : colorRangeForSurface[1]}
            step={(colorRangeForSurface[1] - colorRangeForSurface[0]) / 200 || 0.01}
            value={isoValue ?? colorRangeForSurface[0]}
            onChange={event => setIsoValue(Number(event.target.value))}
            className="w-72"
          />
          <span className="font-mono">{(isoValue ?? 0).toPrecision(4)}</span>
          <span className="text-muted-foreground/70">
            colorata con {colorField?.name ?? field}
          </span>
        </div>
      )}

      {mode === 'streamlines' && (
        <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          <span>Semi sulla faccia di ingresso: {seedCount}</span>
          <input
            type="range"
            min={4}
            max={100}
            step={1}
            value={seedCount}
            onChange={event => setSeedCount(Number(event.target.value))}
            className="w-56"
          />
          {!velocity && (
            <span className="text-amber-600">
              Nessun campo vettoriale nel file: le linee di flusso richiedono U.
            </span>
          )}
        </div>
      )}

      <div className="relative rounded-lg overflow-hidden border bg-slate-900" style={{ height: 520 }}>
        {surface && surface.data.positions.length > 0 && sceneBounds ? (
          <Canvas
            camera={{ position: [3, 3, 3], fov: 45 }}
            gl={{ antialias: true, preserveDrawingBuffer: true }}
            key={resetKey}
          >
            <color attach="background" args={['#071016']} />
            {surface.kind === 'surface' ? (
              <SurfaceMesh
                positions={surface.data.positions}
                values={surface.data.values}
                range={mode === 'iso' ? colorRangeForSurface : fieldRange}
              />
            ) : (
              <>
                <ambientLight intensity={0.6} />
                <StreamlineLines
                  positions={surface.data.positions}
                  values={surface.data.values}
                  range={fieldRange}
                />
                <CameraRig bounds={sceneBounds} resetKey={resetKey} />
              </>
            )}
            <axesHelper args={[Math.max(0.1, (bounds ? bounds.max[0] - bounds.min[0] : 1) * 0.4)]} />
            <OrbitControls makeDefault />
          </Canvas>
        ) : null}

        {loading && (
          <div className="absolute inset-0 flex items-center justify-center gap-2 bg-black/40 text-sm text-white">
            <Loader2 className="w-4 h-4 animate-spin" />
            Caricamento volume…
          </div>
        )}

        {!loading && !volume && !error && (
          <div className="absolute inset-0 flex items-center justify-center">
            <EmptyState
              title="Nessun volume VTK"
              description="Esegui una simulazione: foamToVTK scrive VTK/<caso>_<tempo>/internal.vtu con i campi interni."
            />
          </div>
        )}

        {!loading && volume && (!surface || surface.data.positions.length === 0) && !error && (
          <div className="absolute inset-0 flex items-center justify-center">
            <EmptyState
              title="Nessuna geometria per questa vista"
              description={
                mode === 'iso'
                  ? 'Il livello scelto non attraversa il campo: spostalo tra i due estremi della legenda.'
                  : mode === 'streamlines'
                    ? 'Nessuna linea di flusso: serve il campo U e una zona di fluido con velocità non nulla.'
                    : 'La sezione è fuori dal volume.'
              }
            />
          </div>
        )}

        {error && (
          <div className="absolute bottom-3 left-3 right-3 rounded-lg bg-destructive/90 text-white text-xs p-3">
            {error}
          </div>
        )}

        {colorField && (mode === 'iso' ? true : Boolean(field)) && (
          <div className="absolute top-3 right-3 rounded-lg bg-black/60 px-3 py-2 text-[10px] text-white">
            <div className="font-mono mb-1">
              {mode === 'iso' ? colorField.name : field}
              {rangeMode === 'percentile' && <span className="opacity-70"> · 2–98%</span>}
            </div>
            <div className="h-2 w-28 rounded" style={{ background: PALETTE_GRADIENT }} />
            <div className="flex justify-between mt-1 font-mono">
              <span>{(mode === 'iso' ? colorRangeForSurface : fieldRange)[0].toExponential(2)}</span>
              {(mode === 'iso' ? colorRangeForSurface : fieldRange)[0] ===
              (mode === 'iso' ? colorRangeForSurface : fieldRange)[1]
                ? <span className="ml-2 opacity-70">uniforme</span>
                : <span>{(mode === 'iso' ? colorRangeForSurface : fieldRange)[1].toExponential(2)}</span>}
            </div>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
        <span>
          {volume
            ? `${volume.points.length / 3} punti · ${volume.offsets.length} celle · ${vertexCount} vertici disegnati`
            : 'Nessun volume caricato'}
        </span>
        <span>
          Sezioni e iso-superfici sono interpolate linearmente sulle celle; le linee di
          flusso usano una media pesata sui vertici vicini (approssimazione dichiarata).
        </span>
      </div>
    </div>
  )
}
