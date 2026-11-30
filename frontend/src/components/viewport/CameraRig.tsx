import { useEffect } from 'react'
import { useThree } from '@react-three/fiber'
import * as THREE from 'three'

interface CameraRigProps {
  /** Box che deve stare inquadrato. */
  bounds: THREE.Box3
  /** Cambiare questo valore rimette la camera a fuoco senza toccare la scena. */
  resetKey: number
}

/**
 * Inquadratura automatica sul contenuto.
 *
 * La distanza e' rapportata alla diagonale del box: le patch `walls` sono una
 * superficie chiusa e con la camera troppo vicina si finisce *dentro*
 * l'oggetto, dove si vedono le facce interne. near/far seguono la stessa
 * scala, altrimenti un dominio da 100 m o da 1 mm sparisce per clipping.
 */
export function CameraRig({ bounds, resetKey }: CameraRigProps) {
  const { camera, controls } = useThree() as any

  useEffect(() => {
    const center = bounds.getCenter(new THREE.Vector3())
    const size = bounds.getSize(new THREE.Vector3()).length() || 1

    camera.position.set(center.x + size * 0.9, center.y + size * 0.7, center.z + size * 0.9)
    camera.near = size / 1000
    camera.far = size * 100
    camera.updateProjectionMatrix()

    if (controls?.target) {
      controls.target.copy(center)
      controls.update()
    } else {
      camera.lookAt(center)
    }
  }, [bounds, resetKey, camera, controls])

  return null
}
