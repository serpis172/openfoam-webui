import React from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card'
import { EmptyState } from '@/components/ui/EmptyState'
import type { GeometryStats as GeometryStatsType } from '@/types/geometry'
import { useI18n } from '@/i18n'

export function GeometryStats({ stats }: { stats: GeometryStatsType | null }) {
  const { t } = useI18n()
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('Statistiche Geometria')}</CardTitle>
      </CardHeader>
      <CardContent>
        {!stats ? (
          <EmptyState
            title={t('In attesa di una geometria')}
            description={t('Le statistiche appaiono qui appena carichi un file.')}
          />
        ) : (
          <>
            <div className="grid grid-cols-2 gap-4">
              <div className="p-3 rounded-lg bg-muted">
                <p className="text-xs text-muted-foreground">{t('Vertici')}</p>
                <p className="text-lg font-semibold">{stats.vertices.toLocaleString()}</p>
              </div>
              <div className="p-3 rounded-lg bg-muted">
                <p className="text-xs text-muted-foreground">{t('Facce')}</p>
                <p className="text-lg font-semibold">{stats.faces.toLocaleString()}</p>
              </div>
              <div className="p-3 rounded-lg bg-muted">
                <p className="text-xs text-muted-foreground">{t('Spigoli (stima)')}</p>
                <p className="text-lg font-semibold">{stats.edges.toLocaleString()}</p>
              </div>
              <div className="p-3 rounded-lg bg-muted">
                <p className="text-xs text-muted-foreground">{t('Area Superficiale')}</p>
                <p className="text-lg font-semibold">{(stats.surfaceArea ?? 0).toFixed(3)} m²</p>
              </div>
            </div>

            <div className="mt-4 p-3 rounded-lg bg-muted">
              <p className="text-xs text-muted-foreground mb-2">{t('Bounding Box')}</p>
              <div className="grid grid-cols-2 gap-2 text-sm">
                <div>
                  <span className="text-muted-foreground">{t('Min: ')}</span>
                  <span className="font-mono">
                    [{stats.boundingBox.min.map(v => v.toFixed(2)).join(', ')}]
                  </span>
                </div>
                <div>
                  <span className="text-muted-foreground">{t('Max: ')}</span>
                  <span className="font-mono">
                    [{stats.boundingBox.max.map(v => v.toFixed(2)).join(', ')}]
                  </span>
                </div>
              </div>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  )
}