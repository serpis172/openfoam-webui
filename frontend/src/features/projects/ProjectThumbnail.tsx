import React, { useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import { projectsApi } from '@/api/projects'

/**
 * Anteprima della run nella card della dashboard (ROADMAP 5.2).
 *
 * L'immagine non e' un `<img src="/api/...">`: l'endpoint richiede la chiave
 * API o il cookie di sessione, e un tag img non manda l'header. Si scarica
 * via axios e si mostra un blob URL, revocato al cambio/unmount per non
 * lasciare memoria appesa navigando tra le pagine.
 */
export function ProjectThumbnail({ projectId }: { projectId: string }) {
  const { data } = useQuery({
    queryKey: ['thumbnail', projectId],
    queryFn: () => projectsApi.thumbnailUrl(projectId),
    staleTime: 5 * 60_000,
    retry: false,
  })

  useEffect(() => {
    if (!data) return
    return () => URL.revokeObjectURL(data)
  }, [data])

  if (!data) return null

  return (
    <img
      src={data}
      alt="Anteprima dei risultati"
      className="w-full h-32 object-cover rounded-lg mb-3 bg-[#071013]"
    />
  )
}
