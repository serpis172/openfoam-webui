import { useEffect, useMemo } from 'react'
import * as THREE from 'three'
import { applyColormap, type ColormapName } from '@/lib/colormaps'
import type { OfbData } from '@/lib/ofb'

interface ColorSpec {
  field: string | null
  min: number
  max: number
  colormap: ColormapName
  fallback: string
}

function useColoredGeometry(data: OfbData, spec: ColorSpec) {
  const geometry = useMemo(() => {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(data.positions, 3))
    g.setIndex(new THREE.BufferAttribute(data.indices, 1))
    return g
  }, [data])

  const scalars = spec.field ? data.fields[spec.field]?.values : undefined
  useEffect(() => {
    if (scalars) {
      geometry.setAttribute('color', new THREE.BufferAttribute(applyColormap(scalars, spec.min, spec.max, spec.colormap), 3))
    } else {
      geometry.deleteAttribute('color')
    }
  }, [geometry, scalars, spec.min, spec.max, spec.colormap])

  useEffect(() => () => geometry.dispose(), [geometry])
  return { geometry, colored: !!scalars }
}

/** Superficie triangolata (boundary, slice, clip, isosuperficie) colorata per scalare. */
export function OfbSurface({
  data, spec, opacity = 1, wireframe = false,
}: { data: OfbData; spec: ColorSpec; opacity?: number; wireframe?: boolean }) {
  const { geometry, colored } = useColoredGeometry(data, spec)
  useEffect(() => { geometry.computeVertexNormals() }, [geometry])
  return (
    <mesh geometry={geometry} castShadow receiveShadow>
      <meshStandardMaterial
        vertexColors={colored}
        color={colored ? '#ffffff' : spec.fallback}
        side={THREE.DoubleSide}
        wireframe={wireframe}
        transparent={opacity < 1}
        opacity={opacity}
        roughness={0.6}
        metalness={0}
      />
    </mesh>
  )
}

/** Linee di flusso (segmenti) colorate per scalare. */
export function OfbLines({ data, spec }: { data: OfbData; spec: ColorSpec }) {
  const { geometry, colored } = useColoredGeometry(data, spec)
  return (
    <lineSegments geometry={geometry} castShadow>
      <lineBasicMaterial vertexColors={colored} color={colored ? '#ffffff' : spec.fallback} />
    </lineSegments>
  )
}
