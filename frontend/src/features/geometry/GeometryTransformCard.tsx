import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Loader, Move3d, RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card'
import { geometryApi } from '@/api/geometry'
import { useWizardStore } from '@/stores/wizardStore'
import { useViewportStore } from '@/stores/viewportStore'
import { useToast } from '@/hooks/useToast'
import { useI18n } from '@/i18n'

type Vec3 = [number, number, number]

const ZERO: Vec3 = [0, 0, 0]

function formatSize(size?: number[] | null): string | null {
  if (!size || size.length < 3) return null
  return size.slice(0, 3).map((value) => Number(value).toFixed(3)).join(' × ')
}

/** Ruota e sposta l'STL sul server conservando l'originale. La rotazione è
 * attorno al centro del bounding box (gradi X, Y, Z); lo spostamento è in
 * metri lungo X, Y, Z. */
export function GeometryTransformCard({ projectId }: { projectId: string }) {
  const { t } = useI18n()
  const { toast } = useToast()
  const queryClient = useQueryClient()
  const geometryFileName = useWizardStore((s) => s.geometryFileName)
  const bumpGeometryRevision = useViewportStore((s) => s.bumpGeometryRevision)
  const [rotate, setRotate] = useState<Vec3>([...ZERO] as Vec3)
  const [translate, setTranslate] = useState<Vec3>([...ZERO] as Vec3)

  const hasChange = [...rotate, ...translate].some((value) => value !== 0)
  const valid = [...rotate, ...translate].every((value) => Number.isFinite(value))

  const transformMutation = useMutation({
    mutationFn: () =>
      geometryApi.transform(projectId, {
        stl_file: geometryFileName!,
        rotate,
        translate,
      }),
    onSuccess: (result) => {
      const newSize = formatSize(result.analysis?.size ?? result.size)
      toast({
        title: t('Geometria trasformata'),
        description: newSize ? t('Nuova dimensione: {size} m', { size: newSize }) : undefined,
      })
      queryClient.invalidateQueries({ queryKey: ['geometryFiles', projectId] })
      queryClient.invalidateQueries({ queryKey: ['meshReport', projectId] })
      bumpGeometryRevision()
    },
    onError: (error: Error) => {
      toast({ title: t('Trasformazione non applicata'), description: error.message, variant: 'destructive' })
    },
  })

  const setAxis = (setter: (values: Vec3) => void, current: Vec3, axis: number, raw: string) => {
    const value = Number(raw)
    if (!Number.isFinite(value)) return
    const next = [...current] as Vec3
    next[axis] = value
    setter(next)
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Move3d className="w-4 h-4 text-ok-strong" /> {t('Ruota e sposta geometria')}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {!geometryFileName ? (
          <p className="text-sm text-muted-foreground">{t('Carica un file STL per ruotarlo o spostarlo.')}</p>
        ) : (
          <>
            <p className="text-xs text-muted-foreground">
              {t("La rotazione avviene attorno al centro della geometria (gradi); lo spostamento è in metri. L'originale resta in constant/triSurface/.original/.")}
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2 min-w-0">
                <p className="text-sm font-medium">{t('Rotazione (gradi)')}</p>
                {(['X', 'Y', 'Z'] as const).map((axisLabel, index) => (
                  <label key={axisLabel} className="flex items-center gap-2 text-xs">
                    <span className="w-16 shrink-0 text-muted-foreground">{t('Asse {axis}', { axis: axisLabel })}</span>
                    <input
                      type="number"
                      step="any"
                      value={rotate[index]}
                      aria-label={t('Rotazione {axis} (°)', { axis: axisLabel })}
                      onChange={(e) => setAxis(setRotate, rotate, index, e.target.value)}
                      className="min-w-0 flex-1 px-2 py-1.5 rounded-md border bg-background font-mono text-sm"
                    />
                  </label>
                ))}
              </div>

              <div className="space-y-2 min-w-0">
                <p className="text-sm font-medium">{t('Spostamento (m)')}</p>
                {(['X', 'Y', 'Z'] as const).map((axisLabel, index) => (
                  <label key={axisLabel} className="flex items-center gap-2 text-xs">
                    <span className="w-16 shrink-0 text-muted-foreground">{t('Asse {axis}', { axis: axisLabel })}</span>
                    <input
                      type="number"
                      step="any"
                      value={translate[index]}
                      aria-label={t('Spostamento {axis} (m)', { axis: axisLabel })}
                      onChange={(e) => setAxis(setTranslate, translate, index, e.target.value)}
                      className="min-w-0 flex-1 px-2 py-1.5 rounded-md border bg-background font-mono text-sm"
                    />
                  </label>
                ))}
              </div>
            </div>

            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => { setRotate([...ZERO] as Vec3); setTranslate([...ZERO] as Vec3) }}
                className="gap-2"
              >
                <RotateCcw className="w-4 h-4" /> {t('Azzera')}
              </Button>
              <Button
                onClick={() => transformMutation.mutate()}
                disabled={transformMutation.isPending || !valid || !hasChange}
                className="flex-1 gap-2"
              >
                {transformMutation.isPending && <Loader className="w-4 h-4 animate-spin" />}
                {t('Applica trasformazione')}
              </Button>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  )
}
