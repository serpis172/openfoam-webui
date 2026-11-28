import { apiClient, get } from './client'

export interface VtkFile {
  path: string
  name: string
  size: number
  modified: string
}

/**
 * File VTK scritti da foamToVTK. Il backend ne espone solo l'elenco: il
 * contenuto si scarica al momento dell'apertura (puo' essere grande).
 */
export const vtkApi = {
  list: (caseId: string) =>
    get<{ case_id: string; files: VtkFile[] }>(`/jobs/case/${caseId}/vtk`),

  fileUrl: (caseId: string, path: string) =>
    `/files/${caseId}/download/${path.split('/').map(encodeURIComponent).join('/')}`,

  /** Buffer del file VTK, autenticato come tutte le altre chiamate
   * (l'header API key e il cookie di sessione non passano da un <a href>). */
  async download(caseId: string, path: string): Promise<ArrayBuffer> {
    const response = await apiClient.get(vtkApi.fileUrl(caseId, path), {
      responseType: 'arraybuffer',
    })
    return response.data as ArrayBuffer
  },
}
