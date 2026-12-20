import { upload, downloadBlob, get, put } from './client'
import { encodePathSegments } from '@/lib/utils'

export const filesApi = {
  uploadGeometry: (caseId: string, file: File) => {
    const formData = new FormData()
    formData.append('file', file)
    return upload<{ status: string; path: string }>(
      `/files/${caseId}/upload/constant/triSurface/${encodeURIComponent(file.name)}`,
      formData
    )
  },

  downloadUrl: (caseId: string, relPath: string) =>
    `/api/files/${caseId}/download/${encodePathSegments(relPath)}`,

  downloadUrlRelative: (caseId: string, relPath: string) =>
    `/files/${caseId}/download/${encodePathSegments(relPath)}`,

  // `exclude`: cartelle/percorsi separati da virgola, scartati dal backend.
  // Senza, un caso con migliaia di file VTK li trasferiva tutti al browser.
  list: (caseId: string, prefix = '', exclude = '') =>
    get<{ files: { path: string; size: number }[] }>(
      `/files/${caseId}/list`,
      prefix || exclude ? { ...(prefix ? { prefix } : {}), ...(exclude ? { exclude } : {}) } : undefined,
    ),

  /** Elenco piatto dei file di una cartella del caso (query condivisa
   * `['geometryFiles', caseId]`: stesso tipo per ogni consumatore). */
  listFolder: async (caseId: string, prefix: string): Promise<{ path: string; size: number }[]> => {
    const res = await get<{ files: { path: string; size: number }[] }>(
      `/files/${caseId}/list`,
      prefix ? { prefix } : undefined,
    )
    return res.files ?? []
  },

  readText: (caseId: string, relPath: string) =>
    get<{ path: string; content: string }>(`/files/${caseId}/text/${relPath}`),

  saveText: (caseId: string, relPath: string, content: string) =>
    put<{ status: string }>(`/files/${caseId}/text/${relPath}`, { content }),

  downloadAll: (caseId: string) =>
    downloadBlob(`/files/${caseId}/download-all`, `${caseId}.zip`),
}
