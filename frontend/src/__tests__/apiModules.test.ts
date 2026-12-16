// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'

/** I moduli API sono solo traduzioni fra il backend e i tipi del frontend:
 * qui si verifica l'URL, i parametri e la normalizzazione, con il client
 * HTTP sostituito da una spia. I wrapper get/post/... restituiscono gia'
 * il corpo della risposta (vedi client.ts), quindi le spie risolvono il
 * dato nudo; solo apiClient.get (usato per il binario) risolve {data}. */
const client = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  patch: vi.fn(),
  del: vi.fn(),
  upload: vi.fn(),
  downloadBlob: vi.fn(),
  apiClient: { get: vi.fn() },
}))

vi.mock('@/api/client', () => client)
vi.mock('@/lib/ofb', () => ({ decodeOfb: vi.fn(() => ({ fields: [] })) }))

import { decodeOfb } from '@/lib/ofb'
import { authApi } from '@/api/auth'
import { filesApi } from '@/api/files'
import { geometryApi } from '@/api/geometry'
import { meshApi } from '@/api/mesh'
import { projectsApi } from '@/api/projects'
import { resultsApi } from '@/api/results'
import { runsApi } from '@/api/runs'

const rawCase = {
  id: 'c1',
  name: 'Cilindro',
  solver: 'simpleFoam',
  created_at: '2026-01-01T10:00:00Z',
  updated_at: '2026-01-02T10:00:00Z',
  last_job_id: 'job-7',
  has_thumbnail: true,
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('projectsApi', () => {
  it('normalizza la lista: stato, date e tag', async () => {
    client.get.mockResolvedValue({
      items: [rawCase, { ...rawCase, id: 'c2', last_job_id: null, has_thumbnail: false }],
      total: 2,
      page: 1,
      size: 20,
    })

    const res = await projectsApi.list({ q: 'cil' })

    expect(client.get).toHaveBeenCalledWith('/cases/', { q: 'cil' })
    expect(res.total).toBe(2)
    expect(res.items[0]).toMatchObject({
      id: 'c1',
      status: 'ready',
      createdAt: '2026-01-01T10:00:00Z',
      updatedAt: '2026-01-02T10:00:00Z',
      tags: [],
      lastRunId: 'job-7',
      hasThumbnail: true,
    })
    expect(res.items[1].status).toBe('draft')
    expect(res.items[1].lastRunId).toBeUndefined()
    expect(res.items[1].hasThumbnail).toBe(false)
  })

  it('legge un caso singolo con la sua config', async () => {
    client.get.mockResolvedValue({ meta: rawCase, config: { mesh: 1 } })

    const res = await projectsApi.get('c1')

    expect(client.get).toHaveBeenCalledWith('/cases/c1')
    expect(res.meta.id).toBe('c1')
    expect(res.config).toEqual({ mesh: 1 })
  })

  it('crea, aggiorna e clona un caso', async () => {
    client.post.mockResolvedValue({ ...rawCase, id: 'c9', last_job_id: null })
    client.patch.mockResolvedValue({ ...rawCase, name: 'Nuovo nome' })

    const created = await projectsApi.create({ name: 'Cilindro', solver: 'simpleFoam' } as never)
    expect(client.post).toHaveBeenCalledWith('/cases/', { name: 'Cilindro', solver: 'simpleFoam' })
    expect(created.id).toBe('c9')

    const updated = await projectsApi.update('c1', { name: 'Nuovo nome' })
    expect(client.patch).toHaveBeenCalledWith('/cases/c1', { name: 'Nuovo nome' })
    expect(updated.name).toBe('Nuovo nome')

    await projectsApi.clone('c1', 'copia 2')
    expect(client.post).toHaveBeenCalledWith('/cases/c1/clone?new_name=copia%202')
  })

  it('elimina, salva la config e valida', async () => {
    client.del.mockResolvedValue({ status: 'deleted' })
    client.post.mockResolvedValue({ status: 'ok' })

    await expect(projectsApi.delete('c1')).resolves.toEqual({ status: 'deleted' })
    expect(client.del).toHaveBeenCalledWith('/cases/c1')

    await projectsApi.updateConfig('c1', { physics: {} })
    expect(client.post).toHaveBeenCalledWith('/cases/c1/config', { physics: {} })

    await projectsApi.validate('c1')
    expect(client.post).toHaveBeenCalledWith('/validation/c1/validate')
  })
})

describe('meshApi', () => {
  it('normalizza il report della mesh', async () => {
    client.get.mockResolvedValue({
      case_id: 'c1',
      mesh_report: {
        cells: 1200,
        points: 1500,
        faces: 3800,
        max_skewness: 0.42,
        max_non_orthogonality: 61.5,
        max_aspect_ratio: 120,
        mesh_type: 'blockMesh',
        generated_at: '2026-01-03T08:00:00Z',
        mesh_valid: true,
        quality_issues: [],
        preview: { original_cells: 1200, exported_triangles: 2400, decimated: false, points: 900 },
      },
    })

    const report = await meshApi.report('c1')

    expect(client.get).toHaveBeenCalledWith('/jobs/case/c1/mesh-report')
    expect(report.status).toBe('ready')
    expect(report.meshType).toBe('blockMesh')
    expect(report.valid).toBe(true)
    expect(report.hasPreview).toBe(true)
    expect(report.quality).toMatchObject({
      cells: 1200,
      maxSkewness: 0.42,
      maxNonOrthogonality: 61.5,
      estimatedMemory: 'N/D',
      estimatedRuntime: 'N/D',
    })
  })

  it('senza report dice che la mesh non esiste', async () => {
    client.get.mockResolvedValue({ case_id: 'c1', mesh_report: null })

    await expect(meshApi.report('c1')).resolves.toEqual({
      status: 'not_generated',
      hasPreview: false,
      issues: [],
    })
  })

  it('riporta gli errori di preview e le anomalie di qualita', async () => {
    client.get.mockResolvedValue({
      case_id: 'c1',
      mesh_report: {
        cells: 10,
        mesh_valid: false,
        preview_error: 'export fallito',
        quality_issues: ['celle negative'],
        points: 20,
      },
    })

    const report = await meshApi.report('c1')
    expect(report.valid).toBe(false)
    expect(report.hasPreview).toBe(false)
    expect(report.previewError).toBe('export fallito')
    expect(report.issues).toEqual(['celle negative'])
    expect(report.quality?.faces).toBe(0)
  })

  it('avvia il meshing e compone l\'URL del preview', async () => {
    client.post.mockResolvedValue({ job_id: 'j1', case_id: 'c1' })

    await meshApi.generate('c1', 4)
    expect(client.post).toHaveBeenCalledWith('/jobs/mesh', { case_id: 'c1', processors: 4 })

    expect(meshApi.previewUrl('c1')).toBe('/api/files/c1/download/postProcessing/mesh_preview.glb')
    expect(meshApi.previewUrl('c1', '2026-01-03 08:00')).toBe(
      '/api/files/c1/download/postProcessing/mesh_preview.glb?t=2026-01-03%2008%3A00',
    )
  })
})

describe('runsApi', () => {
  it('normalizza le run del caso', async () => {
    client.get.mockResolvedValue({
      case_id: 'c1',
      runs: [
        {
          id: 'r1',
          case_id: 'c1',
          status: 'SUCCESS',
          current_step: 'simpleFoam',
          processors: 8,
          started_at: '2026-01-04T09:00:00Z',
          finished_at: '2026-01-04T09:30:00Z',
        },
        { id: 'r2', status: 'STARTED', started_at: '2026-01-04T10:00:00Z' },
      ],
    })

    const runs = await runsApi.list('c1')

    expect(client.get).toHaveBeenCalledWith('/jobs/case/c1/runs')
    expect(runs[0]).toMatchObject({
      id: 'r1',
      projectId: 'c1',
      status: 'SUCCESS',
      currentStep: 'simpleFoam',
      cores: 8,
      finishedAt: '2026-01-04T09:30:00Z',
    })
    expect(runs[1]).toMatchObject({ cores: 1, currentStep: '-', finishedAt: undefined })
  })

  it('avvia, interroga e annulla un job', async () => {
    client.post.mockResolvedValue({ job_id: 'j9' })
    client.get.mockResolvedValue({ job_id: 'j9', state: 'SUCCESS', info: {} })

    await runsApi.start('c1', 4)
    expect(client.post).toHaveBeenCalledWith('/jobs/run', { case_id: 'c1', processors: 4 })

    await runsApi.status('j9')
    expect(client.get).toHaveBeenCalledWith('/jobs/j9')

    await runsApi.cancel('j9')
    expect(client.post).toHaveBeenCalledWith('/jobs/j9/cancel')

    await runsApi.remove('c1', 'r1')
    expect(client.del).toHaveBeenCalledWith('/jobs/case/c1/runs/r1')
  })

  it('legge residui, coda dei log e risultati', async () => {
    client.get.mockResolvedValue({ residuals: {} })

    await runsApi.residuals('c1')
    expect(client.get).toHaveBeenCalledWith('/jobs/case/c1/residuals')

    await runsApi.logs('c1', 50)
    expect(client.get).toHaveBeenCalledWith('/jobs/case/c1/logs', { tail: 50 })

    await runsApi.logContent('c1', 'log.my solver', { tail: 200, q: 'error' })
    expect(client.get).toHaveBeenCalledWith('/jobs/case/c1/log/log.my%20solver', {
      tail: 200,
      q: 'error',
    })

    await runsApi.forces('c1', { area: 2 })
    expect(client.get).toHaveBeenCalledWith('/jobs/case/c1/forces', { area: 2 })

    await runsApi.report('c1')
    expect(client.get).toHaveBeenCalledWith('/jobs/case/c1/report')
  })

  it('scarica il log intero come file', async () => {
    await runsApi.downloadLog('c1', 'log.simpleFoam')
    expect(client.downloadBlob).toHaveBeenCalledWith(
      '/jobs/case/c1/log/log.simpleFoam/download',
      'log.simpleFoam',
    )
  })

  it('confronta due run e scarica il report PDF', async () => {
    client.get.mockResolvedValue({ run_a: {}, run_b: {} })

    await runsApi.compare('c1', 'r1', 'r2')
    expect(client.get).toHaveBeenCalledWith('/jobs/case/c1/compare', { run_a: 'r1', run_b: 'r2' })

    await runsApi.downloadReport('c1')
    expect(client.downloadBlob).toHaveBeenCalledWith('/jobs/case/c1/report/export', 'c1-report.pdf')
  })
})

describe('authApi', () => {
  it('chiede modo, sessione, login e logout', async () => {
    client.get.mockResolvedValue({ required: false })
    client.post.mockResolvedValue({ authenticated: true })

    await authApi.mode()
    expect(client.get).toHaveBeenCalledWith('/auth/mode')

    await authApi.session()
    expect(client.get).toHaveBeenCalledWith('/auth/session')

    await authApi.login('mario', 'segreta')
    expect(client.post).toHaveBeenCalledWith('/auth/login', {
      username: 'mario',
      password: 'segreta',
    })

    await authApi.logout()
    expect(client.post).toHaveBeenCalledWith('/auth/logout')
  })
})

describe('filesApi', () => {
  it('carica la geometria come multipart', async () => {
    client.upload.mockResolvedValue({ status: 'ok', path: 'constant/triSurface/a.stl' })
    const file = new File(['solid'], 'ala.stl')

    const res = await filesApi.uploadGeometry('c1', file)

    expect(client.upload).toHaveBeenCalledTimes(1)
    const [url, formData] = client.upload.mock.calls[0]
    expect(url).toBe('/files/c1/upload/constant/triSurface/ala.stl')
    expect((formData as FormData).get('file')).toBe(file)
    expect(res.path).toBe('constant/triSurface/a.stl')
  })

  it('compone gli URL e legge/scrive i file', async () => {
    client.get.mockResolvedValue({ files: [] })
    client.put.mockResolvedValue({ status: 'saved' })

    expect(filesApi.downloadUrl('c1', 'system/controlDict')).toBe(
      '/api/files/c1/download/system/controlDict',
    )

    await filesApi.list('c1')
    expect(client.get).toHaveBeenCalledWith('/files/c1/list', undefined)

    await filesApi.list('c1', 'system')
    expect(client.get).toHaveBeenCalledWith('/files/c1/list', { prefix: 'system' })

    await filesApi.readText('c1', 'system/controlDict')
    expect(client.get).toHaveBeenCalledWith('/files/c1/text/system/controlDict')

    await filesApi.saveText('c1', 'system/controlDict', 'endTime 10;')
    expect(client.put).toHaveBeenCalledWith('/files/c1/text/system/controlDict', {
      content: 'endTime 10;',
    })

    await filesApi.downloadAll('c1')
    expect(client.downloadBlob).toHaveBeenCalledWith('/files/c1/download-all', 'c1.zip')
  })
})

describe('geometryApi', () => {
  it('invia i parametri di analisi', async () => {
    client.post.mockResolvedValue({ warnings: [] })

    await geometryApi.analyze('c1', { stl_file: 'a.stl', velocity: 12, nu: 1.5e-5 })

    expect(client.post).toHaveBeenCalledWith('/geometry/c1/analyze', {
      stl_file: 'a.stl',
      velocity: 12,
      nu: 1.5e-5,
    })
  })
})

describe('resultsApi', () => {
  it('legge tempi e campi con GET', async () => {
    client.get.mockResolvedValue({ times: [] })

    await resultsApi.times('c1')
    expect(client.get).toHaveBeenCalledWith('/results/c1/times')

    await resultsApi.fields('c1', 2)
    expect(client.get).toHaveBeenCalledWith('/results/c1/fields', { time: 2 })
  })

  it('scarica i campi binari e li decodifica', async () => {
    client.apiClient.get.mockResolvedValue({ data: new ArrayBuffer(8) })

    await resultsApi.surface('c1', 1)
    expect(client.apiClient.get).toHaveBeenCalledWith('/results/c1/surface', {
      params: { time: 1 },
      responseType: 'arraybuffer',
    })

    await resultsApi.slice('c1', { normal: 'z', position: 0.5 })
    expect(client.apiClient.get).toHaveBeenCalledWith('/results/c1/slice', {
      params: { normal: 'z', position: 0.5 },
      responseType: 'arraybuffer',
    })

    await resultsApi.clip('c1', { normal: 'y', position: 0, invert: true })
    await resultsApi.streamlines('c1', { seeds: 40 })
    await resultsApi.isosurface('c1', { field: 'p', value: 1 })

    expect(decodeOfb).toHaveBeenCalledTimes(5)
  })

  it('spiega l\'errore quando il calcolo fallisce', async () => {
    client.apiClient.get.mockRejectedValue({})

    await expect(resultsApi.isosurface('c1', { field: 'U' })).rejects.toThrow(
      'Errore nel calcolo del risultato',
    )
  })
})
