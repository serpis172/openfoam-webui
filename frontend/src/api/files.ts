import { upload, downloadBlob, get, put } from './client'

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
    `/api/files/${caseId}/download/${relPath}`,

  list: (caseId: string, prefix = '') =>
    get<{ files: { path: string; size: number }[] }>(`/files/${caseId}/list`, prefix ? { prefix } : undefined),

  readText: (caseId: string, relPath: string) =>
    get<{ path: string; content: string }>(`/files/${caseId}/text/${relPath}`),

  saveText: (caseId: string, relPath: string, content: string) =>
    put<{ status: string }>(`/files/${caseId}/text/${relPath}`, { content }),

  downloadAll: (caseId: string) =>
    downloadBlob(`/files/${caseId}/download-all`, `${caseId}.zip`),
}
