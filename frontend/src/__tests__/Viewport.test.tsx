// @vitest-environment jsdom
import React from 'react'
import * as THREE from 'three'
import { cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ useLoader: vi.fn(), useThree: vi.fn() }))

vi.mock('@react-three/fiber', () => ({
  Canvas: ({ children }: any) => React.createElement('div', { 'data-testid': 'canvas' }, children),
  useLoader: (...args: any[]) => h.useLoader(...args),
  useThree: (...args: any[]) => h.useThree(...args),
}))

import { computeGeometryStats, validateGeometry, STLModel } from '@/components/viewport/STLModel'
import { GLTFModel } from '@/components/viewport/GLTFModel'
import { OfbLines, OfbSurface } from '@/components/viewport/OfbLayers'
import { DomainOverlay, FitCamera, ScreenshotBinder } from '@/components/viewport/SceneUtils'
import { useViewportStore } from '@/stores/viewportStore'

const gl = { render: vi.fn(), domElement: { toDataURL: () => 'data:image/png;base64,zzz' } }

function setupThree() {
  const camera = new THREE.PerspectiveCamera()
  const controls = { target: { copy: vi.fn() }, update: vi.fn() }
  const state = { camera, controls, gl, scene: {} }
  h.useThree.mockImplementation((selector?: (s: typeof state) => unknown) => (selector ? selector(state) : state))
  return { camera, controls }
}

describe('computeGeometryStats', () => {
  it('calcola vertici, facce, area e bounding box di un cubo', () => {
    const stats = computeGeometryStats(new THREE.BoxGeometry(1, 1, 1))

    expect(stats.vertices).toBe(24)
    expect(stats.faces).toBe(12)
    expect(stats.edges).toBe(18)
    expect(stats.surfaceArea).toBeCloseTo(6, 5)
    expect(stats.boundingBox.min.map((v) => Number(v.toFixed(2)))).toEqual([-0.5, -0.5, -0.5])
  })
})

describe('validateGeometry', () => {
  it('accetta un solido chiuso', () => {
    const validation = validateGeometry(new THREE.BoxGeometry(1, 1, 1))

    expect(validation.valid).toBe(true)
    expect(validation.errors).toEqual([])
    expect(validation.warnings).toEqual([])
  })

  it('segnala gli spigoli aperti di una superficie', () => {
    const validation = validateGeometry(new THREE.PlaneGeometry(1, 1))

    expect(validation.warnings.some((w) => w.includes('spigoli aperti'))).toBe(true)
    expect(validation.suggestions.length).toBeGreaterThan(0)
  })

  it('segnala i triangoli degeneri', () => {
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0, 1, 0, 0], 3))

    const validation = validateGeometry(geometry)

    expect(validation.warnings.some((w) => w.includes('degeneri'))).toBe(true)
  })

  it('rinuncia al controllo sulle mesh troppo grandi', () => {
    const fake = { attributes: { position: { count: 1_500_003 } }, index: null } as unknown as THREE.BufferGeometry
    const validation = validateGeometry(fake)

    expect(validation.valid).toBe(true)
    expect(validation.suggestions[0]).toContain('troppo grande')
  })

  it('una faccia STL incompleta non fa lanciare il viewport', () => {
    const partial = new THREE.BufferGeometry()
    partial.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0], 3))

    const validation = validateGeometry(partial)
    const stats = computeGeometryStats(partial)

    expect(validation.valid).toBe(false)
    expect(validation.errors[0]).toContain('triangoli validi')
    expect(stats.faces).toBe(0)
    expect(stats.surfaceArea).toBe(0)
    expect(Number.isNaN(stats.boundingBox.min[0])).toBe(false)
  })

  it('ignora le coordinate non finite nel calcolo delle statistiche', () => {
    const broken = new THREE.BufferGeometry()
    broken.setAttribute('position', new THREE.Float32BufferAttribute([
      0, 0, 0, NaN, 1, 0, 1, 1, 0,
    ], 3))

    const stats = computeGeometryStats(broken)

    expect(stats.faces).toBe(1)
    expect(stats.surfaceArea).toBe(0)
  })
})

describe('STLModel', () => {
  beforeEach(() => {
    Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:stl'), revokeObjectURL: vi.fn() })
    h.useLoader.mockReturnValue(new THREE.BoxGeometry(2, 2, 2))
    setupThree()
  })
  afterEach(cleanup)

  it('calcola le statistiche e disegna la mesh', async () => {
    const onStats = vi.fn()
    const onValidation = vi.fn()
    const onPick = vi.fn()
    const { container } = render(
      <STLModel source="blob:wing" onStats={onStats} onValidation={onValidation} onPick={onPick} />,
    )

    await waitFor(() => expect(onStats).toHaveBeenCalledTimes(1))
    expect(onValidation).toHaveBeenCalledTimes(1)
    expect(onStats.mock.calls[0][0].faces).toBe(12)
    expect(container.querySelector('mesh')).toBeTruthy()
  })

  it('legge un file locale senza creare blob URL', async () => {
    const stl = [
      'solid t',
      'facet normal 0 0 1',
      'outer loop',
      'vertex 0 0 0',
      'vertex 1 0 0',
      'vertex 0 1 0',
      'endloop',
      'endfacet',
      'endsolid t',
    ].join('\n')
    const file = new File([stl], 'wing.stl', { type: 'model/stl' })
    if (typeof file.arrayBuffer !== 'function') {
      Object.defineProperty(file, 'arrayBuffer', {
        value: async () => new TextEncoder().encode(stl).buffer,
      })
    }
    const { container } = render(<STLModel source={file} />)

    await waitFor(() => expect(container.querySelector('mesh')).toBeTruthy())
    expect(URL.createObjectURL).not.toHaveBeenCalled()
  })
})

describe('GLTFModel', () => {
  beforeEach(() => {
    const scene = new THREE.Group()
    scene.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()))
    h.useLoader.mockReturnValue({ scene })
    setupThree()
  })
  afterEach(cleanup)

  it('applica il materiale e inquadra la scena', () => {
    const { container } = setupCameraAndRender()

    const primitive = container.querySelector('primitive')!
    expect(primitive).toBeTruthy()
    const mesh = (h.useLoader.mock.results[0].value as any).scene.children[0] as THREE.Mesh
    expect((mesh.material as THREE.MeshStandardMaterial).wireframe).toBe(true)
    expect((mesh.material as THREE.MeshStandardMaterial).color.getHexString()).toBe('ffffff')
  })

  function setupCameraAndRender() {
    const { camera, controls } = setupThree()
    const rendered = render(<GLTFModel url="/api/mesh.glb" wireframe color="#ffffff" />)
    expect(controls.target.copy).toHaveBeenCalled()
    expect(camera.position.length()).toBeGreaterThan(0)
    return rendered
  }

  it('non legge nessuna chiave API dal bundle per il loader', () => {
    vi.stubEnv('VITE_API_KEY', 'segreta')
    h.useLoader.mockImplementationOnce((_loader: unknown, _url: unknown, init?: (l: unknown) => void) => {
      // il loader non deve ricevere header con chiavi API: usa il cookie di sessione
      const setRequestHeader = vi.fn()
      init?.({ setRequestHeader })
      expect(setRequestHeader).not.toHaveBeenCalled()
      return { scene: new THREE.Group() }
    })
    render(<GLTFModel url="/api/model.glb" />)
    vi.unstubAllEnvs()
  })

  it('disegna senza camera e senza controlli', () => {
    h.useThree.mockReturnValue({})
    const { container } = render(<GLTFModel url="/api/model.glb" />)
    expect(container.querySelector('primitive')).toBeTruthy()
  })
})

describe('OfbLayers', () => {
  const data = {
    kind: 'surface' as const,
    positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
    indices: new Uint32Array([0, 1, 2]),
    fields: { p: { values: new Float32Array([0, 0.5, 1]), min: 0, max: 1 } },
  }
  const spec = { field: 'p', min: 0, max: 1, colormap: 'turbo' as const, fallback: '#999999' }

  afterEach(cleanup)

  it('disegna la superficie colorata per campo', () => {
    const { container, rerender } = render(<OfbSurface data={data} spec={spec} opacity={0.5} wireframe />)

    expect(container.querySelector('mesh')).toBeTruthy()
    expect(container.textContent).not.toContain('errore')

    rerender(<OfbSurface data={data} spec={{ ...spec, field: null }} />)
    expect(container.querySelector('mesh')).toBeTruthy()
  })

  it('disegna le linee di flusso', () => {
    const { container } = render(<OfbLines data={{ ...data, kind: 'lines' }} spec={spec} />)
    expect(container.querySelector('lineSegments')).toBeTruthy()
  })
})

describe('SceneUtils', () => {
  beforeEach(() => {
    setupThree()
    useViewportStore.setState({ capture: null, resetTick: 0 })
  })
  afterEach(cleanup)

  it('registra e rimuove la funzione di screenshot', () => {
    const { unmount } = render(<ScreenshotBinder />)

    const capture = useViewportStore.getState().capture
    expect(capture).toBeTypeOf('function')
    expect(capture?.()).toBe('data:image/png;base64,zzz')
    expect(gl.render).toHaveBeenCalled()

    unmount()
    expect(useViewportStore.getState().capture).toBeNull()
  })

  it('inquadra il box e rispetta i controlli', () => {
    const { camera, controls } = setupThree()
    const { rerender } = render(<FitCamera bounds={[0, 1, 0, 1, 0, 1]} />)

    expect(camera.position.length()).toBeGreaterThan(0)
    expect(controls.target.copy).toHaveBeenCalled()

    // stessi bounds: nessun nuovo inquadramento finché non cambia resetTick
    rerender(<FitCamera bounds={[0, 1, 0, 1, 0, 1]} />)
    useViewportStore.getState().resetView()
    rerender(<FitCamera bounds={[2, 3, 2, 3, 2, 3]} />)
    expect(controls.target.copy).toHaveBeenCalledTimes(2)
  })

  it('disegna il dominio e il punto di seed', () => {
    const { container, rerender } = render(<DomainOverlay min={[-1, -1, -1]} max={[1, 1, 1]} />)
    expect(container.querySelectorAll('mesh')).toHaveLength(1)

    rerender(<DomainOverlay min={[-1, -1, -1]} max={[1, 1, 1]} seed={[0, 0, 0]} />)
    expect(container.querySelectorAll('mesh')).toHaveLength(2)
  })
})
