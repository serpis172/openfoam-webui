import React, { useState, useCallback, useMemo } from 'react'
import { useDropzone } from 'react-dropzone'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { UploadCloud, File, X, Loader } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card'
import { filesApi } from '@/api/files'
import { formatBytes } from '@/lib/utils'
import { useToast } from '@/hooks/useToast'
import { useWizardStore } from '@/stores/wizardStore'
import { useI18n } from '@/i18n'
import { useMeta } from '@/hooks/useMeta'

interface GeometryUploadProps {
  projectId: string
}

// Fallback locale se GET /api/meta non risponde: stessa lista del default
// backend (ALLOWED_GEOMETRY_EXTENSIONS).
const DEFAULT_EXTENSIONS = ['.stl', '.obj', '.vtk', '.vtp']

function buildAccept(extensions: string[]): Record<string, string[]> {
  const accept: Record<string, string[]> = {}
  for (const raw of extensions) {
    const ext = raw.toLowerCase()
    const mime = ext === '.stl'
      ? 'model/stl'
      : ext === '.obj'
        ? 'model/obj'
        : ext === '.vtk' || ext === '.vtp'
          ? 'model/vtk'
          : 'application/octet-stream'
    accept[mime] = [...(accept[mime] ?? []), ext]
  }
  return accept
}

export function GeometryUpload({ projectId }: GeometryUploadProps) {
  const { t } = useI18n()
  const metaQ = useMeta()
  const extensions = metaQ.data?.geometry_extensions?.length
    ? metaQ.data.geometry_extensions
    : DEFAULT_EXTENSIONS
  const acceptedFormats = useMemo(() => buildAccept(extensions), [extensions])
  const formatsLabel = useMemo(
    () => extensions.map((ext) => ext.replace(/^\./, '').toUpperCase()).join(', '),
    [extensions],
  )
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const setGeometryFile = useWizardStore(s => s.setGeometryFile)
  const setGeometryFileName = useWizardStore(s => s.setGeometryFileName)
  const geometryFile = useWizardStore(s => s.geometryFile)
  const [files, setFiles] = useState<File[]>([])
  const [uploading, setUploading] = useState(false)

  const onDrop = useCallback((acceptedFiles: File[]) => {
    setFiles((prev) => [...prev, ...acceptedFiles])
    // ponytail: il preview 3D legge da qui, non aspetta l'upload -
    // risposta istantanea, il round-trip al server serve solo per
    // rendere il file disponibile al meshing, non per vederlo.
    const stl = acceptedFiles.find(f => f.name.toLowerCase().endsWith('.stl'))
    if (stl) setGeometryFile(stl)
  }, [setGeometryFile])

  const { getRootProps, getInputProps, isDragActive, open } = useDropzone({
    onDrop,
    accept: acceptedFormats,
    noClick: true,
    noKeyboard: true,
  })

  const uploadMutation = useMutation({
    mutationFn: async (file: File) => {
      if (!projectId) throw new Error(t('Nessun progetto selezionato: apri o crea un progetto prima di caricare la geometria'))
      return filesApi.uploadGeometry(projectId, file)
    },
    onSuccess: (_data, file) => {
      if (file.name.toLowerCase().endsWith('.stl')) {
        setGeometryFileName(file.name)
        // l'anteprima ora arriva dal file sul server: quella locale non serve piu'
        setGeometryFile(null)
      }
      queryClient.invalidateQueries({ queryKey: ['project', projectId] })
      queryClient.invalidateQueries({ queryKey: ['geometryFiles', projectId] })
      toast({
        title: t('Upload completato'),
        description: t('Geometria caricata con successo.'),
      })
      setFiles([])
    },
    onError: (error: Error) => {
      toast({
        title: t('Errore upload'),
        description: error.message,
        variant: 'destructive',
      })
    },
  })

  const handleUploadAll = async () => {
    setUploading(true)
    try {
      for (const file of files) {
        await uploadMutation.mutateAsync(file)
      }
    } catch {
      // l'errore lo mostra gia' onError del mutation
    } finally {
      setUploading(false)
    }
  }

  const removeFile = (index: number) => {
    const removed = files[index]
    setFiles((prev) => prev.filter((_, i) => i !== index))
    if (removed && removed === geometryFile) setGeometryFile(null)
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('Upload Geometria')}</CardTitle>
      </CardHeader>
      <CardContent>
        {/* Dropzone */}
        <div
          {...getRootProps()}
          className={`border-2 border-dashed rounded-lg p-6 text-center cursor-pointer transition-colors ${
            isDragActive
              ? 'border-primary bg-primary/5'
              : 'border-border hover:border-primary/50'
          }`}
          onClick={open}
        >
          <input {...getInputProps()} aria-label={t('Upload Geometria')} />
          <UploadCloud className="w-12 h-12 mx-auto text-muted-foreground mb-4" />
          <p className="font-medium mb-2">
            {isDragActive
              ? t('Rilascia i file qui...')
              : t('Trascina i file qui o clicca per selezionare')}
          </p>
          <p className="text-sm text-muted-foreground">
            {t('Formati supportati: {formats}', { formats: formatsLabel })}
          </p>
          <p className="text-xs text-muted-foreground mt-1">
            {t('Solo gli STL hanno anteprima, riparazione e analisi.')}
          </p>
        </div>

        {/* File List */}
        {files.length > 0 && (
          <div className="mt-4 space-y-2">
            {files.map((file, index) => (
              <div
                key={index}
                className="flex items-center justify-between p-3 rounded-lg border"
              >
                <div className="flex items-center gap-3">
                  <File className="w-5 h-5 text-primary" />
                  <div>
                    <p className="font-medium text-sm">{file.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {formatBytes(file.size)}
                    </p>
                  </div>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t('Rimuovi')}
                  title={t('Rimuovi')}
                  onClick={() => removeFile(index)}
                >
                  <X className="w-4 h-4" />
                </Button>
              </div>
            ))}

            <Button
              onClick={handleUploadAll}
              disabled={uploading}
              className="w-full mt-4"
            >
              {uploading && <Loader className="w-4 h-4 mr-2 animate-spin" />}
              {t('Carica {n} file', { n: files.length })}
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  )
}