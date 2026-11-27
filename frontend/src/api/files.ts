import { get, upload, downloadBlob } from './client'

export interface CaseFile {
  path: string
  size: number
}

function encodePath(path: string): string {
  return path
    .split('/')
    .filter(segment => segment.length > 0)
    .map(segment => encodeURIComponent(segment))
    .join('/')
}

export const filesApi = {
  list: (caseId: string) =>
    get<{ case_id: string; files: CaseFile[] }>(`/files/${caseId}/list`),

  uploadGeometry: (caseId: string, file: File) => {
    const formData = new FormData()
    formData.append('file', file)
    return upload<{ status: string; path: string; size: number }>(
      `/files/${caseId}/upload/constant/triSurface/${encodeURIComponent(file.name)}`,
      formData
    )
  },

  downloadUrl: (caseId: string, relPath: string) =>
    `/api/files/${caseId}/download/${encodePath(relPath)}`,

  downloadAll: (caseId: string) =>
    downloadBlob(`/files/${caseId}/download-all`, `${caseId}.zip`),
}
