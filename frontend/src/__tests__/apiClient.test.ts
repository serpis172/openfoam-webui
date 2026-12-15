// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/** axios viene sostituito da un finto client: cosi' i test coprono i
 * wrapper (get/post/...), la traduzione degli errori e il download blob
 * senza toccare la rete. */
const instance = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  patch: vi.fn(),
  delete: vi.fn(),
  interceptors: { response: { use: vi.fn() } },
}))

vi.mock('axios', () => ({ default: { create: vi.fn(() => instance) } }))

import {
  ApiError,
  apiClient,
  del,
  downloadBlob,
  formatApiError,
  get,
  patch,
  post,
  put,
  upload,
} from '@/api/client'

// il primo argomento di use() e' il passthrough, il secondo il gestore errori
const onRejected = instance.interceptors.response.use.mock.calls[0][1]

const createObjectURL = vi.fn(() => 'blob:finto')
const revokeObjectURL = vi.fn()

describe('formatApiError', () => {
  it('restituisce il detail testuale', () => {
    expect(formatApiError({ detail: 'caso non trovato' })).toBe('caso non trovato')
    expect(formatApiError({ response: { data: { detail: 'mesh assente' } } })).toBe('mesh assente')
  })

  it("unisce gli errori di validazione di Pydantic", () => {
    const err = {
      response: {
        data: {
          detail: [
            { loc: ['body', 'velocity'], msg: 'deve essere positivo' },
            { loc: ['area'], msg: 'campo obbligatorio' },
            { msg: 'errore senza loc' },
          ],
        },
      },
    }

    expect(formatApiError(err)).toBe(
      'velocity: deve essere positivo; area: campo obbligatorio; errore senza loc',
    )
  })

  it('usa message di un detail oggetto', () => {
    expect(formatApiError({ detail: { message: 'caso bloccato da un job' } })).toBe(
      'caso bloccato da un job',
    )
  })

  it('serializza un detail oggetto senza message', () => {
    expect(formatApiError({ detail: { code: 7 } })).toBe('{"code":7}')
  })

  it('usa il messaggio axios quando non e\' di rete', () => {
    expect(formatApiError({ message: 'timeout of 30000ms exceeded' })).toBe(
      'timeout of 30000ms exceeded',
    )
  })

  it('traduce lo status HTTP in italiano', () => {
    expect(
      formatApiError({
        message: 'Request failed with status code 502',
        response: { status: 502 },
      }),
    ).toBe('Errore del server (502)')
  })

  it('ripiega su "Errore API"', () => {
    expect(formatApiError({ message: 'Network Error' })).toBe('Errore API')
    expect(formatApiError(null)).toBe('Errore API')
  })
})

describe('richieste HTTP', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    instance.get.mockResolvedValue({ data: { via: 'get' } })
    instance.post.mockResolvedValue({ data: { via: 'post' } })
    instance.put.mockResolvedValue({ data: { via: 'put' } })
    instance.patch.mockResolvedValue({ data: { via: 'patch' } })
    instance.delete.mockResolvedValue({ data: { via: 'delete' } })
    Object.defineProperty(URL, 'createObjectURL', { value: createObjectURL, configurable: true })
    Object.defineProperty(URL, 'revokeObjectURL', { value: revokeObjectURL, configurable: true })
  })

  afterEach(() => vi.restoreAllMocks())

  it('get passa i parametri e restituisce data', async () => {
    await expect(get('/cases', { page: 2 })).resolves.toEqual({ via: 'get' })
    expect(instance.get).toHaveBeenCalledWith('/cases', { params: { page: 2 } })
  })

  it('post, put, patch e del restituiscono data', async () => {
    await expect(post('/a', { x: 1 })).resolves.toEqual({ via: 'post' })
    await expect(put('/b', { y: 2 })).resolves.toEqual({ via: 'put' })
    await expect(patch('/c', { z: 3 })).resolves.toEqual({ via: 'patch' })
    await expect(del('/d')).resolves.toEqual({ via: 'delete' })
    expect(instance.post).toHaveBeenCalledWith('/a', { x: 1 })
    expect(instance.put).toHaveBeenCalledWith('/b', { y: 2 })
    expect(instance.patch).toHaveBeenCalledWith('/c', { z: 3 })
    expect(instance.delete).toHaveBeenCalledWith('/d')
  })

  it('upload lascia che il browser generi il boundary', async () => {
    const formData = new FormData()
    await expect(upload('/files/upload', formData)).resolves.toEqual({ via: 'post' })
    expect(instance.post).toHaveBeenCalledWith('/files/upload', formData, {
      headers: { 'Content-Type': undefined },
    })
  })

  it('downloadBlob scarica come blob e libera la URL', async () => {
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined)
    instance.get.mockResolvedValue({ data: 'contenuto' })

    await downloadBlob('/files/c1/download-all', 'c1.zip')

    expect(instance.get).toHaveBeenCalledWith('/files/c1/download-all', { responseType: 'blob' })
    expect(createObjectURL).toHaveBeenCalledWith('contenuto')
    expect(click).toHaveBeenCalled()
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:finto')
  })
})

describe('interceptor degli errori', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
  })

  afterEach(() => vi.restoreAllMocks())

  it('trasforma l\'errore axios in ApiError con status e detail', async () => {
    expect(apiClient).toBe(instance)
    const error = {
      response: { status: 422, data: { detail: 'velocita non valida' } },
      config: { url: '/cases/' },
      message: 'Request failed with status code 422',
    }

    await expect(onRejected(error)).rejects.toMatchObject({
      name: 'ApiError',
      message: 'velocita non valida',
      status: 422,
      detail: 'velocita non valida',
    })
  })

  it('segnala la sessione scaduta sul 401 fuori da /auth/', async () => {
    const listener = vi.fn()
    window.addEventListener('auth:unauthorized', listener)

    await expect(
      onRejected({
        response: { status: 401, data: { detail: 'sessione scaduta' } },
        config: { url: '/cases/' },
        message: '',
      }),
    ).rejects.toBeInstanceOf(ApiError)

    expect(listener).toHaveBeenCalledTimes(1)
    window.removeEventListener('auth:unauthorized', listener)
  })

  it('non segnala la sessione scaduta per un login fallito', async () => {
    const listener = vi.fn()
    window.addEventListener('auth:unauthorized', listener)

    await expect(
      onRejected({
        response: { status: 401, data: { detail: 'credenziali errate' } },
        config: { url: '/auth/login' },
        message: '',
      }),
    ).rejects.toBeInstanceOf(ApiError)

    expect(listener).not.toHaveBeenCalled()
    window.removeEventListener('auth:unauthorized', listener)
  })
})

describe('ApiError', () => {
  it('porta messaggio, status e detail', () => {
    const err = new ApiError('guasto', 500, { detail: 'db' })
    expect(err).toBeInstanceOf(Error)
    expect(err.name).toBe('ApiError')
    expect(err.status).toBe(500)
    expect(err.detail).toEqual({ detail: 'db' })
  })
})
