import { useEffect, useMemo, useState } from 'react'
import { useLoader, useThree } from '@react-three/fiber'
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js'
import * as THREE from 'three'
import type { GeometryStats, GeometryValidation } from '@/types/geometry'

/** Calcola le statistiche reali da una BufferGeometry three.js: nessun
 * dato inventato, se qualcosa non è calcolabile (es. il volume su una
 * mesh non manifold) semplicemente non lo includiamo. */
/** Legge un vertice solo se l'indice esiste e le coordinate sono finite.
 * Un STL con una faccia incompleta produce un BufferGeometry con pochi
 * vertici: senza questo controllo `getX` torna undefined e il viewport
 * lancia, spegnendo l'intera app. */
function readVertex(position: THREE.BufferAttribute, index: number, out: THREE.Vector3): boolean {
  if (!Number.isInteger(index) || index < 0 || index >= position.count) return false
  const x = position.getX(index)
  const y = position.getY(index)
  const z = position.getZ(index)
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return false
  out.set(x, y, z)
  return true
}

function validTriangleCount(geometry: THREE.BufferGeometry): number {
  const position = geometry.attributes?.position as THREE.BufferAttribute | undefined
  if (!position || !Number.isFinite(position.count)) return 0
  const count = geometry.index ? geometry.index.count : position.count
  return Math.max(0, Math.floor(count / 3))
}

export function computeGeometryStats(geometry: THREE.BufferGeometry): GeometryStats {
  const position = geometry.attributes?.position as THREE.BufferAttribute | undefined
  const vertices = position?.count ?? 0
  const triCount = validTriangleCount(geometry)

  if (!position || triCount === 0) {
    return {
      vertices,
      faces: 0,
      edges: 0,
      surfaceArea: 0,
      boundingBox: { min: [0, 0, 0], max: [0, 0, 0] },
    }
  }

  geometry.computeBoundingBox()
  const box = geometry.boundingBox
  const hasBox = !!box && Number.isFinite(box.min.x) && Number.isFinite(box.max.x)

  // area di superficie: somma delle aree dei triangoli
  let surfaceArea = 0
  const a = new THREE.Vector3()
  const b = new THREE.Vector3()
  const c = new THREE.Vector3()
  const triangle = new THREE.Triangle()
  const indices = geometry.index

  for (let i = 0; i < triCount; i++) {
    const ia = indices ? indices.getX(i * 3) : i * 3
    const ib = indices ? indices.getX(i * 3 + 1) : i * 3 + 1
    const ic = indices ? indices.getX(i * 3 + 2) : i * 3 + 2
    if (!readVertex(position, ia, a) || !readVertex(position, ib, b) || !readVertex(position, ic, c)) {
      continue
    }
    triangle.set(a, b, c)
    const area = triangle.getArea()
    if (Number.isFinite(area)) surfaceArea += area
  }

  return {
    vertices,
    faces: triCount,
    // STL non ha il concetto di "spigolo" esplicito come STEP/BRep:
    // per una mesh triangolare chiusa edges ≈ faces * 3 / 2 (Eulero,
    // approssimato). Non è un valore CAD esatto, è una stima onesta.
    edges: Math.round((triCount * 3) / 2),
    surfaceArea,
    boundingBox: hasBox
      ? { min: [box!.min.x, box!.min.y, box!.min.z], max: [box!.max.x, box!.max.y, box!.max.z] }
      : { min: [0, 0, 0], max: [0, 0, 0] },
  }
}

/** Controllo watertightness reale: in una mesh chiusa e manifold ogni
 * spigolo è condiviso esattamente da 2 triangoli. Spigoli con 1 sola
 * occorrenza = buco nella superficie; con 3+ = geometria non manifold. */
const MAX_TRIANGLES_FOR_VALIDATION = 500_000

export function validateGeometry(geometry: THREE.BufferGeometry): GeometryValidation {
  const position = geometry.attributes?.position as THREE.BufferAttribute | undefined
  const triCount = validTriangleCount(geometry)

  if (!position || triCount === 0) {
    return {
      valid: false,
      errors: ['Il file non contiene triangoli validi'],
      warnings: [],
      suggestions: ["Controlla il file STL nell'esportazione CAD: deve essere un solido con almeno una faccia triangolare"],
    }
  }

  if (triCount > MAX_TRIANGLES_FOR_VALIDATION) {
    return {
      valid: true,
      errors: [],
      warnings: [],
      suggestions: [
        `Mesh troppo grande (${Math.round(triCount).toLocaleString()} triangoli) per un controllo di watertightness nel browser: verrà comunque validata da checkMesh dopo la generazione della mesh.`,
      ],
    }
  }

  const indices = geometry.index
  const getVertexKey = (i: number): string | null => {
    const idx = indices ? indices.getX(i) : i
    if (!Number.isInteger(idx) || idx < 0 || idx >= position.count) return null
    const x = position.getX(idx)
    const y = position.getY(idx)
    const z = position.getZ(idx)
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null
    return `${x.toFixed(5)},${y.toFixed(5)},${z.toFixed(5)}`
  }

  const edgeCounts = new Map<string, number>()
  let degenerateTriangles = 0

  for (let t = 0; t < triCount; t++) {
    const va = getVertexKey(t * 3)
    const vb = getVertexKey(t * 3 + 1)
    const vc = getVertexKey(t * 3 + 2)

    if (va === null || vb === null || vc === null || va === vb || vb === vc || va === vc) {
      degenerateTriangles++
      continue
    }

    const pairs: [string, string][] = [[va, vb], [vb, vc], [va, vc]]
    for (const [a, b] of pairs) {
      const key = a < b ? `${a}|${b}` : `${b}|${a}`
      edgeCounts.set(key, (edgeCounts.get(key) ?? 0) + 1)
    }
  }

  let openEdges = 0
  let nonManifoldEdges = 0
  for (const count of edgeCounts.values()) {
    if (count === 1) openEdges++
    else if (count > 2) nonManifoldEdges++
  }

  const errors: string[] = []
  const warnings: string[] = []
  const suggestions: string[] = []

  if (degenerateTriangles > 0) {
    warnings.push(`${degenerateTriangles} triangoli degeneri (area nulla)`)
    suggestions.push("Ripulisci la geometria nel CAD di origine prima di esportare l'STL")
  }
  if (openEdges > 0) {
    warnings.push(`${openEdges} spigoli aperti (${(openEdges / 2).toFixed(0)} buchi stimati nella superficie)`)
    suggestions.push('Una superficie non chiusa può far fallire snappyHexMesh: verifica di aver esportato un solido, non una superficie aperta')
  }
  if (nonManifoldEdges > 0) {
    errors.push(`${nonManifoldEdges} spigoli non manifold (condivisi da più di 2 triangoli)`)
    suggestions.push('Ripara la geometria con uno strumento di mesh repair (es. MeshLab, Blender) prima del meshing')
  }

  return { valid: errors.length === 0, errors, warnings, suggestions }
}

interface STLModelProps {
  /** Un File locale (dallo store del wizard, prima ancora dell'upload)
   * oppure un URL server: entrambi passano dallo stesso loader. */
  source: File | string
  wireframe?: boolean
  color?: string
  onStats?: (stats: GeometryStats) => void
  onValidation?: (validation: GeometryValidation) => void
  onPick?: (point: [number, number, number]) => void
}

type STLViewProps = {
  wireframe?: boolean
  color?: string
  onStats?: (stats: GeometryStats) => void
  onValidation?: (validation: GeometryValidation) => void
  onPick?: (point: [number, number, number]) => void
}

export function STLModel({ source, wireframe = false, color = '#60a5fa', onStats, onValidation, onPick }: STLModelProps) {
  const viewProps = { wireframe, color, onStats, onValidation, onPick }
  // Un File locale viene letto con arrayBuffer e passato direttamente a
  // STLLoader.parse: niente blob URL da revocare mentre il loader 3D lo
  // legge ancora (dopo l'upload il file locale viene rimosso dallo store e
  // il loader falliva con "Could not load blob:... NetworkError").
  if (typeof source === 'string') {
    return <STLGeometryLoader url={source} {...viewProps} />
  }
  return <STLFileLoader file={source} {...viewProps} />
}

function STLFileLoader({ file, ...viewProps }: STLViewProps & { file: File }) {
  const [geometry, setGeometry] = useState<THREE.BufferGeometry | null>(null)

  useEffect(() => {
    let cancelled = false
    setGeometry(null)
    file.arrayBuffer()
      .then((buffer) => {
        if (cancelled) return
        setGeometry(new STLLoader().parse(buffer))
      })
      .catch(() => {
        if (!cancelled) setGeometry(null)
      })
    return () => { cancelled = true }
  }, [file])

  if (!geometry) return null
  return <STLGeometryView geometry={geometry} {...viewProps} />
}

function STLGeometryLoader({ url, ...viewProps }: STLViewProps & { url: string }) {
  // Il cookie di sessione HttpOnly viaggia da solo sulla stessa origine:
  // nessun header X-API-Key da aggiungere al loader.
  const geometry = useLoader(STLLoader, url)
  return <STLGeometryView geometry={geometry} {...viewProps} />
}

function STLGeometryView({
  geometry,
  wireframe,
  color,
  onStats,
  onValidation,
  onPick,
}: STLViewProps & { geometry: THREE.BufferGeometry }) {
  const three = useThree() as {
    camera?: THREE.PerspectiveCamera
    controls?: { target: THREE.Vector3; update: () => void } | null
  }
  const camera = three.camera
  const controls = three.controls ?? null

  const stats = useMemo(() => computeGeometryStats(geometry), [geometry])
  const validation = useMemo(() => validateGeometry(geometry), [geometry])

  useEffect(() => {
    onStats?.(stats)
    onValidation?.(validation)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stats, validation])

  const hasFaces = validTriangleCount(geometry) > 0

  useEffect(() => {
    if (!hasFaces) return
    geometry.computeBoundingSphere()
    const sphere = geometry.boundingSphere
    if (sphere && camera && Number.isFinite(sphere.radius)) {
      const distance = sphere.radius * 2.5 || 5
      camera.position.set(distance, distance, distance)
      camera.lookAt(sphere.center)
      if (controls) {
        controls.target.copy(sphere.center)
        controls.update()
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [geometry, hasFaces])

  if (!hasFaces) return null

  return (
    <mesh geometry={geometry} castShadow receiveShadow onClick={(e) => {
      e.stopPropagation()
      const p = e.point
      onPick?.([p.x, p.y, p.z])
    }}>
      <meshStandardMaterial color={color} wireframe={wireframe} side={THREE.DoubleSide} />
    </mesh>
  )
}
