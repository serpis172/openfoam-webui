import React, { useCallback, useState } from 'react'
import { useDropzone } from 'react-dropzone'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { UploadCloud, File, X, Loader, CheckCircle2 } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card'
import { filesApi, type CaseFile } from '@/api/files'
import { formatBytes } from '@/lib/utils'
import { useToast } from '@/hooks/useToast'
import { useWizardStore } from '@/stores/wizardStore'

interface GeometryUploadProps {
  projectId: string
}

// Deve restare allineato ad ALLOWED_GEOMETRY_EXTENSIONS del backend.
// STEP non e' incluso: OpenFOAM non lo legge direttamente e il backend lo
// rifiuta, quindi pubblicizzarlo produceva solo upload falliti.
const ACCEPTED_FORMATS = {
  'model/stl': ['.stl'],
  'model/obj': ['.obj'],
  'model/vtk': ['.vtk', '.vtp'],
}

function isGeometry(file: CaseFile): boolean {
  return file.path.startsWith('constant/triSurface/')
}

export function GeometryUpload({ projectId }: GeometryUploadProps) {
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const setGeometryFile = useWizardStore(s => s.setGeometryFile)
  const stlFileName = useWizardStore(s => s.stlFileName)
  const setStlFileName = useWizardStore(s => s.setStlFileName)
  const [files, setFiles] = useState<File[]>([])
  const [uploading, setUploading] = useState(false)

  const uploadedFilesQuery = useQuery({
    queryKey: ['files', projectId],
    queryFn: () => filesApi.list(projectId),
    enabled: !!projectId,
  })

  const uploadedGeometries = (uploadedFilesQuery.data?.files ?? []).filter(isGeometry)

  const onDrop = useCallback((acceptedFiles: File[]) => {
    setFiles((prev) => [...prev, ...acceptedFiles])
    // Il preview 3D legge da qui, non aspetta l'upload: risposta
    // istantanea. Il nome finisce nella config solo dopo un upload
    // riuscito.
    const stl = acceptedFiles.find(f => f.name.toLowerCase().endsWith('.stl'))
    if (stl) setGeometryFile(stl)
  }, [setGeometryFile])

  const { getRootProps, getInputProps, isDragActive, open } = useDropzone({
    onDrop,
    accept: ACCEPTED_FORMATS,
    noClick: true,
    noKeyboard: true,
  })

  const uploadMutation = useMutation({
    mutationFn: async (file: File) => {
      if (!projectId) throw new Error('Nessun progetto selezionato: apri o crea un progetto prima di caricare la geometria')
      return filesApi.uploadGeometry(projectId, file)
    },
    onSuccess: (data, file) => {
      queryClient.invalidateQueries({ queryKey: ['files', projectId] })
      queryClient.invalidateQueries({ queryKey: ['project', projectId] })
      if (file.name.toLowerCase().endsWith('.stl')) {
        setStlFileName(file.name)
      }
      toast({
        title: 'Upload completato',
        description: `${file.name} salvato in ${data.path}.`,
      })
    },
    onError: (error: Error) => {
      toast({
        title: 'Errore upload',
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
      setFiles([])
    } catch {
      // Il toast d'errore lo mostra gia' onError: qui si evita solo una
      // promise non gestita e il pulsante bloccato su "Caricando".
    } finally {
      setUploading(false)
    }
  }

  const removeFile = (index: number) => {
    setFiles((prev) => prev.filter((_, i) => i !== index))
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Upload Geometria</CardTitle>
      </CardHeader>
      <CardContent>
        <div
          {...getRootProps()}
          className={`border-2 border-dashed rounded-lg p-8 text-center cursor-pointer transition-colors ${
            isDragActive
              ? 'border-primary bg-primary/5'
              : 'border-border hover:border-primary/50'
          }`}
          onClick={open}
        >
          <input {...getInputProps()} />
          <UploadCloud className="w-12 h-12 mx-auto text-muted-foreground mb-4" />
          <p className="font-medium mb-2">
            {isDragActive
              ? 'Rilascia i file qui...'
              : 'Trascina i file qui o clicca per selezionare'}
          </p>
          <p className="text-sm text-muted-foreground">
            Formati supportati: STL, OBJ, VTK, VTP · snappyHexMesh usa STL
          </p>
        </div>

        {files.length > 0 && (
          <div className="mt-4 space-y-2">
            {files.map((file, index) => (
              <div
                key={`${file.name}-${index}`}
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
                  onClick={() => removeFile(index)}
                  title="Rimuovi dalla coda"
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
              Carica {files.length} file
            </Button>
          </div>
        )}

        <div className="mt-6">
          <h3 className="text-sm font-medium mb-2">Geometrie nel caso</h3>

          {uploadedFilesQuery.isLoading ? (
            <p className="text-sm text-muted-foreground">Caricamento...</p>
          ) : uploadedGeometries.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Nessuna geometria caricata. Il nome del file STL (senza
              estensione) diventa il nome del patch in OpenFOAM.
            </p>
          ) : (
            <div className="space-y-2">
              {uploadedGeometries.map((geom) => {
                const name = geom.path.split('/').pop() ?? geom.path
                const selected = stlFileName === name
                return (
                  <div
                    key={geom.path}
                    className={`flex items-center justify-between gap-3 p-3 rounded-lg border ${
                      selected ? 'border-primary bg-primary/5' : ''
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="font-mono text-sm truncate">{name}</p>
                      <p className="text-xs text-muted-foreground">
                        {formatBytes(geom.size)} · patch <span className="font-mono">{name.replace(/\.[^.]+$/, '')}</span>
                      </p>
                    </div>
                    <Button
                      variant={selected ? 'default' : 'outline'}
                      size="sm"
                      className="gap-1.5 shrink-0"
                      onClick={() => {
                        setStlFileName(name)
                        setGeometryFile(null)
                        toast({ title: 'Geometria selezionata', description: `${name} verrà usata dal meshing.` })
                      }}
                    >
                      {selected && <CheckCircle2 className="w-3.5 h-3.5" />}
                      {selected ? 'Selezionata' : 'Usa'}
                    </Button>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  )
}
