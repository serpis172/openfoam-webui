import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Canvas, useThree } from '@react-three/fiber'
import { OrbitControls } from '@react-three/drei'
import * as THREE from 'three'
import { Camera, Loader2, Pause, Play, RotateCcw, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { CameraRig } from './CameraRig'
import { vtkApi, type VtkFile } from '@/api/vtk'
import { parseVtp, scalarValues, type VtpMesh } from '@/lib/vtp'
import { colorRange, type RangeMode } from '@/lib/colorRange'
import { PALETTE_GRADIENT, vertexColors } from '@/lib/palette'
import { patchOf, timeOf, timesForPatch } from '@/lib/vtkPaths'

/**
 * Viewer VTK nativo nel browser, per le superfici di bordo.
 *
 * Legge i `.vtp` (VTK XML PolyData) che `foamToVTK -ascii` scrive per ogni
 * patch, e li disegna con three.js - lo stesso stack gia' usato per anteprima
 * geometria e mesh, quindi nessuna dipendenza in piu' nel bundle.
 *
 * Prima usava vtk.js: il suo lettore XML non si carica in modo affidabile
 * con Vite (dipendenze CommonJS interne) e il viewer restava su
 * "Caricamento VTK..." per sempre. Il parser in lib/vtp.ts legge il
 * sottoinsieme di formato che foamToVTK produce.
 *
 * Cosa mostra: geometria della patch colorata con il campo scelto (le
 * grandezze vettoriali come modulo), legenda con il range reale o 2-98%,
 * piano di taglio lungo X, screenshot PNG, animazione lungo i tempi salvati.
 * I volumi `.vtu` hanno il loro viewer (VolumeViewer).
 */

interface SceneProps {
  mesh: VtpMesh
  field: string
  range: [number, number]
  clipEnabled: boolean
  clipPosition: number
  resetKey: number
}

function Patch({ mesh, field, range, clipEnabled, clipPosition, resetKey }: SceneProps) {
  const { gl } = useThree()

  useEffect(() => {
    // Senza questo three.js ignora material.clippingPlanes.
    gl.localClippingEnabled = true
  }, [gl])

  const geometry = useMemo(() => {
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(mesh.points, 3))
    geo.setIndex(new THREE.BufferAttribute(mesh.indices, 1))

    const array = mesh.arrays.find(item => item.name === field) ?? mesh.arrays[0]
    if (array) {
      const scalars = scalarValues(array)
      geo.setAttribute('color', new THREE.BufferAttribute(vertexColors(scalars, range), 3))
    }

    geo.computeVertexNormals()
    geo.computeBoundingBox()
    return geo
  }, [mesh, field, range])

  useEffect(() => () => geometry.dispose(), [geometry])

  const plane = useMemo(() => {
    const bounds = geometry.boundingBox
    if (!bounds) return new THREE.Plane(new THREE.Vector3(1, 0, 0), 0)

    const min = bounds.min.x
    const span = bounds.max.x - min
    return new THREE.Plane(new THREE.Vector3(1, 0, 0), -(min + span * clipPosition))
  }, [geometry, clipPosition])

  return (
    <group>
      {/* Luce volutamente bassa: con intensita' alte i colori del campo
          sbiancano e la mappa diventa illeggibile (era il difetto della
          prima versione con three.js). */}
      <ambientLight intensity={0.5} />
      <directionalLight position={[10, 10, 7]} intensity={0.35} />
      <mesh geometry={geometry}>
        <meshStandardMaterial
          vertexColors={mesh.arrays.length > 0}
          color={mesh.arrays.length > 0 ? undefined : '#7dd3fc'}
          side={THREE.DoubleSide}
          metalness={0.05}
          roughness={0.65}
          clippingPlanes={clipEnabled ? [plane] : []}
          clipShadows
        />
      </mesh>
      {geometry.boundingBox && (
        <CameraRig bounds={geometry.boundingBox} resetKey={resetKey} />
      )}
    </group>
  )
}

interface VtkViewerProps {
  projectId: string
}

export function VtkViewer({ projectId }: VtkViewerProps) {
  const [files, setFiles] = useState<VtkFile[]>([])
  const [file, setFile] = useState<VtkFile | null>(null)
  const [mesh, setMesh] = useState<VtpMesh | null>(null)
  const [field, setField] = useState('')
  const [rangeMode, setRangeMode] = useState<RangeMode>('full')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [clipEnabled, setClipEnabled] = useState(false)
  const [clipPosition, setClipPosition] = useState(0.5)
  const [resetKey, setResetKey] = useState(0)
  const [playing, setPlaying] = useState(false)
  const glRef = useRef<THREE.WebGLRenderer | null>(null)

  const loadFiles = async (keepSelection = true) => {
    if (!projectId) return

    try {
      const response = await vtkApi.list(projectId)
      // Solo polidata: i `.vtu`/`.vtm` sono volumi e questo viewer non li
      // disegna (li disegna VolumeViewer). Elencarli sarebbe una promessa
      // falsa.
      const supported = response.files
        .filter(item => item.path.endsWith('.vtp'))
        // Tempo piu' recente per primo: aprendo i risultati si vuole l'ultimo
        // istante, non t=0 (dove i campi sono tutti a zero e la mappa colori
        // risulta piatta).
        .sort((a, b) => timeOf(b.path) - timeOf(a.path))
      setFiles(supported)
      setError(null)

      const current = keepSelection ? supported.find(item => item.path === file?.path) : null
      const next = current
        ?? supported.find(item => /wall/i.test(item.path))
        ?? supported[0]
        ?? null

      setFile(next)
    } catch (e: any) {
      setError(e?.message ?? 'Impossibile elencare i risultati VTK')
    }
  }

  useEffect(() => {
    void loadFiles(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId])

  useEffect(() => {
    if (!file) {
      setMesh(null)
      return
    }

    let cancelled = false
    setLoading(true)
    setError(null)

    ;(async () => {
      try {
        const buffer = await vtkApi.download(projectId, file.path)
        const parsed = parseVtp(new TextDecoder().decode(buffer))
        if (cancelled) return

        setMesh(parsed)

        // Si parte dal campo piu' interessante: pressione o velocita' prima
        // dei campi di turbolenza. Durante l'animazione il campo scelto
        // dall'utente viene conservato finche' il file lo contiene.
        const names = parsed.arrays.map(item => item.name)
        setField(current => {
          if (current && names.includes(current)) return current
          return ['p', 'p_rgh', 'U'].find(name => names.includes(name)) ?? names[0] ?? ''
        })
      } catch (e: any) {
        if (!cancelled) {
          setMesh(null)
          setError(e?.message ?? 'Errore nel caricamento del file VTK')
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()

    return () => {
      cancelled = true
    }
  }, [file, projectId])

  const range = useMemo(() => {
    const array = mesh?.arrays.find(item => item.name === field)
    return array ? colorRange(scalarValues(array), rangeMode) : null
  }, [mesh, field, rangeMode])

  // Tempi disponibili per la patch aperta: l'animazione li percorre in
  // ordine e ricomincia. Un caso stazionario ha un solo tempo salvato, quindi
  // il pulsante si disabilita invece di fingere un'animazione.
  const patchTimes = useMemo(() => {
    if (!file) return []
    return timesForPatch(files.map(item => item.path), patchOf(file.path))
  }, [files, file])

  useEffect(() => {
    if (!playing || patchTimes.length < 2) return

    const timer = window.setInterval(() => {
      setFile(current => {
        const index = patchTimes.indexOf(current?.path ?? '')
        const next = patchTimes[(index + 1) % patchTimes.length]
        return files.find(item => item.path === next) ?? current
      })
    }, 400)

    return () => window.clearInterval(timer)
  }, [playing, patchTimes, files])

  const takeScreenshot = () => {
    const canvas = glRef.current?.domElement
    if (!canvas) return

    // preserveDrawingBuffer e' impostato sul Canvas: senza, il buffer e'
    // gia' stato svuotato quando il click arriva e il PNG esce nero.
    const link = document.createElement('a')
    link.href = canvas.toDataURL('image/png')
    link.download = `vtk-${patchOf(file?.path ?? 'patch')}-t${timeOf(file?.path ?? '0')}.png`
    link.click()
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
          disabled={!mesh || mesh.arrays.length === 0}
        >
          {!mesh && <option value="">Nessun campo</option>}
          {mesh?.arrays.length === 0 && <option value="">Nessun campo nel file</option>}
          {mesh?.arrays.map(item => (
            <option key={item.name} value={item.name}>
              {item.name}{item.components > 1 ? ` (modulo, ${item.components} componenti)` : ''}
            </option>
          ))}
        </select>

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
          disabled={!mesh}
        >
          <RotateCcw className="w-4 h-4" />
          Reset camera
        </Button>

        <Button
          variant="outline"
          size="sm"
          className="gap-2"
          onClick={() => setPlaying(value => !value)}
          disabled={patchTimes.length < 2}
          title={
            patchTimes.length < 2
              ? 'Serve più di un tempo salvato: aumenta write_interval o usa vtk_all_times'
              : `Animazione su ${patchTimes.length} tempi`
          }
        >
          {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
          {playing ? 'Pausa' : 'Animazione'}
        </Button>

        <Button
          variant="outline"
          size="sm"
          className="gap-2"
          onClick={takeScreenshot}
          disabled={!mesh}
          title="Salva un PNG di quello che vedi"
        >
          <Camera className="w-4 h-4" />
          Screenshot
        </Button>

        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <input
            type="checkbox"
            checked={clipEnabled}
            onChange={event => setClipEnabled(event.target.checked)}
            disabled={!mesh}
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

        {mesh && (
          <span className="text-xs text-muted-foreground">
            {mesh.points.length / 3} punti · {mesh.indices.length / 3} triangoli
          </span>
        )}
      </div>

      <div className="relative rounded-lg overflow-hidden border bg-slate-900" style={{ height: 560 }}>
        {mesh ? (
          <Canvas
            camera={{ position: [3, 3, 3], fov: 45 }}
            gl={{ antialias: true, preserveDrawingBuffer: true }}
            onCreated={({ gl }) => {
              gl.localClippingEnabled = true
              glRef.current = gl
            }}
          >
            <color attach="background" args={['#071016']} />
            <Patch
              mesh={mesh}
              field={field}
              range={range ?? [0, 1]}
              clipEnabled={clipEnabled}
              clipPosition={clipPosition}
              resetKey={resetKey}
            />
            <axesHelper args={[1]} />
            <OrbitControls makeDefault />
          </Canvas>
        ) : null}

        {loading && (
          <div className="absolute inset-0 flex items-center justify-center gap-2 bg-black/40 text-sm text-white">
            <Loader2 className="w-4 h-4 animate-spin" />
            Caricamento VTK…
          </div>
        )}

        {!loading && !mesh && !error && (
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

        {range && field && (
          <div className="absolute top-3 right-3 rounded-lg bg-black/60 px-3 py-2 text-[10px] text-white">
            <div className="font-mono mb-1">
              {field}
              {rangeMode === 'percentile' && <span className="opacity-70"> · 2–98%</span>}
            </div>
            <div className="h-2 w-28 rounded" style={{ background: PALETTE_GRADIENT }} />
            <div className="flex justify-between mt-1 font-mono">
              <span>{range[0].toExponential(2)}</span>
              {range[0] === range[1]
                ? <span className="ml-2 opacity-70">uniforme</span>
                : <span>{range[1].toExponential(2)}</span>}
            </div>
          </div>
        )}
      </div>

      <p className="text-[11px] text-muted-foreground">
        Viewer nativo sui file `.vtp` delle patch (VTK XML ASCII, palette condivisa con il
        resto della UI). I volumi `.vtu` si aprono nella vista Volume; il viewer Trame
        resta disponibile per confronti affiancati.
      </p>
    </div>
  )
}
