import { useEffect } from 'react'
import { useLoader, useThree } from '@react-three/fiber'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import * as THREE from 'three'

interface GLTFModelProps {
  url: string
  wireframe?: boolean
  color?: string
}

export function GLTFModel({ url, wireframe = false, color = '#34d399' }: GLTFModelProps) {
  // Il GLB è sulla stessa origine dell'API: il browser manda da solo il
  // cookie di sessione HttpOnly, nessuna chiave API nel bundle.
  const gltf = useLoader(GLTFLoader, url)
  // Letto come stato intero (non con selettore): nei test senza camera/controlli
  // useThree restituisce un oggetto vuoto.
  const three = useThree() as {
    camera?: THREE.PerspectiveCamera
    controls?: { target: THREE.Vector3; update: () => void } | null
  }
  const camera = three.camera
  const controls = three.controls ?? null

  useEffect(() => {
    gltf.scene.traverse(child => {
      if (child instanceof THREE.Mesh) {
        child.castShadow = true
        child.receiveShadow = true
        child.material = new THREE.MeshStandardMaterial({
          color,
          wireframe,
          side: THREE.DoubleSide,
        })
      }
    })
  }, [gltf, wireframe, color])

  useEffect(() => {
    const box = new THREE.Box3().setFromObject(gltf.scene)
    const size = box.getSize(new THREE.Vector3()).length() || 1
    const center = box.getCenter(new THREE.Vector3())
    if (camera) {
      camera.position.copy(center.clone().add(new THREE.Vector3(1, 1, 1).multiplyScalar(size * 1.0)))
      camera.up.set(0, 0, 1)
      camera.lookAt(center)
      if (controls) {
        controls.target.copy(center)
        controls.update()
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gltf])

  return <primitive object={gltf.scene} />
}
