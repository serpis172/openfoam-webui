import { useEffect, useRef } from 'react'
import { useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { useViewportStore } from '@/stores/viewportStore'

/** Registra nello store la funzione di screenshot (serve preserveDrawingBuffer). */
export function ScreenshotBinder() {
  const gl = useThree((s) => s.gl)
  const scene = useThree((s) => s.scene)
  const camera = useThree((s) => s.camera)
  const setCapture = useViewportStore((s) => s.setCapture)
  useEffect(() => {
    setCapture(() => {
      gl.render(scene, camera)
      return gl.domElement.toDataURL('image/png')
    })
    return () => setCapture(null)
  }, [gl, scene, camera, setCapture])
  return null
}

/** Inquadra un box [xmin,xmax,ymin,ymax,zmin,zmax] alla prima apertura e a ogni "Reset vista". */
export function FitCamera({ bounds }: { bounds: number[] | null }) {
  const camera = useThree((s) => s.camera)
  const controls = useThree((s) => s.controls) as { target: THREE.Vector3; update: () => void } | null
  const tick = useViewportStore((s) => s.resetTick)
  const key = useRef('')

  useEffect(() => {
    if (!bounds) return
    const k = bounds.join(',') + ':' + tick
    if (key.current === k) return
    key.current = k
    const box = new THREE.Box3(
      new THREE.Vector3(bounds[0], bounds[2], bounds[4]),
      new THREE.Vector3(bounds[1], bounds[3], bounds[5]),
    )
    const center = box.getCenter(new THREE.Vector3())
    const size = box.getSize(new THREE.Vector3()).length() || 1
    camera.position.copy(center.clone().add(new THREE.Vector3(1, -1.2, 0.8).normalize().multiplyScalar(size * 1.7)))
    camera.up.set(0, 0, 1) // OpenFOAM: z verso l'alto
    camera.lookAt(center)
    camera.near = size / 1000
    camera.far = size * 100
    ;(camera as THREE.PerspectiveCamera).updateProjectionMatrix?.()
    if (controls) { controls.target.copy(center); controls.update() }
  }, [bounds, tick, camera, controls])
  return null
}

/** Piano d'ombra sotto il dominio: solo ombra (shadowMaterial), non copre
 * la scena. Riceve l'ombra della luce direzionale del viewport. */
export function ShadowFloor({ bounds }: { bounds: number[] | null }) {
  if (!bounds || bounds.length < 6) return null
  const spanX = Math.abs(bounds[1] - bounds[0]) || 1
  const spanY = Math.abs(bounds[3] - bounds[2]) || 1
  const spanZ = Math.abs(bounds[5] - bounds[4]) || 1
  const cx = (bounds[0] + bounds[1]) / 2
  const cy = (bounds[2] + bounds[3]) / 2
  const size = Math.max(spanX, spanY, spanZ) * 2.5
  return (
    <mesh receiveShadow position={[cx, cy, bounds[4] - Math.max(spanZ, 1) * 0.002]}>
      <planeGeometry args={[size, size]} />
      <shadowMaterial transparent opacity={0.38} />
    </mesh>
  )
}

/** Scatola wireframe del dominio + marcatore verde di location_in_mesh. */
export function DomainOverlay({
  min, max, seed,
}: { min: number[]; max: number[]; seed?: number[] }) {
  const size: [number, number, number] = [max[0] - min[0], max[1] - min[1], max[2] - min[2]]
  const center: [number, number, number] = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2]
  const radius = Math.max(...size) * 0.012
  return (
    <>
      <mesh position={center}>
        <boxGeometry args={size} />
        <meshBasicMaterial color="#8a8aa8" wireframe transparent opacity={0.35} />
      </mesh>
      {seed && (
        <mesh position={seed as [number, number, number]}>
          <sphereGeometry args={[radius, 16, 16]} />
          <meshBasicMaterial color="#ccffdd" />
        </mesh>
      )}
    </>
  )
}
