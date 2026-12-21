import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Loader, Ruler } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card'
import { geometryApi } from '@/api/geometry'
import { useWizardStore } from '@/stores/wizardStore'
import { useViewportStore } from '@/stores/viewportStore'
import { useToast } from '@/hooks/useToast'
import { useI18n } from '@/i18n'
import { formatDecimal, parseDecimal } from '@/lib/decimal'

const PRESETS = [
  { factor: '0.001', label: 'mm → m' },
  { factor: '0.01', label: 'cm → m' },
  { factor: '1000', label: 'm → mm' },
]

function formatSize(size?: number[] | null): string | null {
  if (!size || size.length < 3) return null
  return size.slice(0, 3).map((value) => Number(value).toFixed(3)).join(' × ')
}

/** Riscala l'STL sul server (es. da millimetri a metri) conservando l'originale. */
export function GeometryScaleCard({ projectId }: { projectId: string }) {
  const { t } = useI18n()
  const { toast } = useToast()
  const queryClient = useQueryClient()
  const geometryFileName = useWizardStore((s) => s.geometryFileName)
  const geometryStats = useViewportStore((s) => s.geometryStats)
  const bumpGeometryRevision = useViewportStore((s) => s.bumpGeometryRevision)
  const [factor, setFactor] = useState('1')

  const value = parseDecimal(factor) ?? NaN
  const valid = Number.isFinite(value) && value > 0 && value < 1e9

  const currentSize = geometryStats
    ? formatSize([
        geometryStats.boundingBox.max[0] - geometryStats.boundingBox.min[0],
        geometryStats.boundingBox.max[1] - geometryStats.boundingBox.min[1],
        geometryStats.boundingBox.max[2] - geometryStats.boundingBox.min[2],
      ])
    : null

  const scaleMutation = useMutation({
    mutationFn: () => geometryApi.scale(projectId, { stl_file: geometryFileName!, factor: value }),
    onSuccess: (result) => {
      const newSize = formatSize(result.analysis?.size ?? result.size)
      toast({
        title: t('Scala applicata'),
        description: newSize ? t('Nuova dimensione: {size} m', { size: newSize }) : undefined,
      })
      setFactor('1')
      queryClient.invalidateQueries({ queryKey: ['geometryFiles', projectId] })
      queryClient.invalidateQueries({ queryKey: ['meshReport', projectId] })
      bumpGeometryRevision()
    },
    onError: (error: Error) => {
      toast({ title: t('Scala non applicata'), description: error.message, variant: 'destructive' })
    },
  })

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Ruler className="w-4 h-4 text-ok-strong" /> {t('Scala geometria')}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {!geometryFileName ? (
          <p className="text-sm text-muted-foreground">{t('Carica un file STL per cambiarne la scala.')}</p>
        ) : (
          <>
            <p className="text-xs text-muted-foreground">
              {t("Moltiplica le coordinate dell'STL. L'originale resta in constant/triSurface/.original/.")}
            </p>
            {currentSize && (
              <p className="text-xs text-muted-foreground">
                {t('Dimensione attuale: {size} m', { size: currentSize })}
              </p>
            )}
            <label className="block text-sm">
              {t('Fattore di scala')}
              <input
                type="text"
                inputMode="decimal"
                value={factor}
                onChange={(e) => setFactor(e.target.value)}
                onBlur={() => setFactor(formatDecimal(parseDecimal(factor) ?? 1))}
                className="mt-1 w-full px-3 py-1.5 rounded-md border bg-background font-mono"
              />
            </label>
            <div className="flex flex-wrap gap-2">
              {PRESETS.map((preset) => (
                <Button
                  key={preset.factor}
                  type="button"
                  variant={factor === preset.factor ? 'default' : 'outline'}
                  size="sm"
                  onClick={() => setFactor(preset.factor)}
                  aria-label={t('Fattore {factor}', { factor: preset.factor })}
                >
                  {preset.label}
                </Button>
              ))}
            </div>
            <Button
              onClick={() => scaleMutation.mutate()}
              disabled={scaleMutation.isPending || !valid}
              className="w-full gap-2"
            >
              {scaleMutation.isPending && <Loader className="w-4 h-4 animate-spin" />}
              {t('Applica scala')}
            </Button>
          </>
        )}
      </CardContent>
    </Card>
  )
}
