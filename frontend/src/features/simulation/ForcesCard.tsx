import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card'
import { ForcesChart } from '@/components/charts/ForcesChart'
import { runsApi } from '@/api/runs'
import { projectsApi } from '@/api/projects'
import { geometryApi } from '@/api/geometry'
import { pollWhileVisible } from '@/lib/polling'
import { useWizardStore } from '@/stores/wizardStore'
import { useI18n } from '@/i18n'

function num(value: number | null | undefined, digits = 4): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  return value.toFixed(digits)
}

interface Reference {
  velocity: string
  area: string
  rho: string
  chord: string
}

/** Cd/Cl/Cm, centro di pressione e bilanciamento della run corrente.
 * I riferimenti (V, A, rho, corda) vengono dal caso (configurazione e STL)
 * ma restano modificabili: senza dire "rispetto a cosa", un Cd non
 * significa nulla. */
export function ForcesCard({ projectId }: { projectId: string }) {
  const { t } = useI18n()
  const runSettings = useWizardStore((s) => s.runSettings)
  const [reference, setReference] = useState<Reference>({
    velocity: String(runSettings.velocity || 10),
    area: '1',
    rho: '1.225',
    chord: '1',
  })
  const initialized = useRef(false)

  const caseQ = useQuery({
    queryKey: ['case', projectId],
    queryFn: () => projectsApi.get(projectId),
    enabled: !!projectId,
    staleTime: 30000,
  })
  const stlFile = ((caseQ.data?.config as { mesh?: { stl_file?: string } } | null | undefined)?.mesh?.stl_file) || ''
  const geometryQ = useQuery({
    queryKey: ['geometryStats', projectId, stlFile],
    queryFn: () => geometryApi.stats(projectId, stlFile || undefined),
    enabled: !!projectId,
    retry: false,
  })

  // Inizializza una sola volta dai dati del caso; poi valgono le modifiche
  // dell'utente (anche se la query del caso si aggiorna).
  useEffect(() => {
    if (initialized.current || !caseQ.isSuccess || !geometryQ.isFetched) return
    const physics = (caseQ.data?.config as { physics?: { velocity?: number[]; rho?: number } } | undefined)?.physics ?? {}
    const speed = Math.hypot(...(physics.velocity ?? []).slice(0, 3))
    const area = geometryQ.data?.frontal_area ?? 0
    const chord = geometryQ.data?.characteristic_length ?? 0
    initialized.current = true
    setReference({
      velocity: String(speed > 0 ? speed : runSettings.velocity || 10),
      area: String(area > 0 ? area : 1),
      rho: String(physics.rho && physics.rho > 0 ? physics.rho : 1.225),
      chord: String(chord > 0 ? chord : 1),
    })
  }, [caseQ.isSuccess, caseQ.data, geometryQ.isFetched, geometryQ.data, runSettings.velocity])

  const params = {
    velocity: Number(reference.velocity),
    area: Number(reference.area),
    rho: Number(reference.rho),
    chord: Number(reference.chord),
  }
  const valid = ['velocity', 'area', 'rho', 'chord'].every(
    (k) => Number.isFinite(Number(reference[k as keyof Reference])) && Number(reference[k as keyof Reference]) > 0,
  )

  const forcesQ = useQuery({
    queryKey: ['forces', projectId, params],
    queryFn: () => runsApi.forces(projectId, params),
    enabled: !!projectId && valid,
    retry: false,
    refetchInterval: pollWhileVisible(10000),
  })

  const data = forcesQ.data
  const last = data?.series?.length ? data.series[data.series.length - 1] : null
  const cp = data?.center_of_pressure ?? null

  return (
    <Card>
      <CardHeader><CardTitle>{t('Forze e coefficienti')}</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {([
            ['velocity', t('Velocità V [m/s]')],
            ['area', t('Area A [m²]')],
            ['rho', t('Densità ρ [kg/m³]')],
            ['chord', t('Corda [m]')],
          ] as const).map(([key, label]) => (
            <label key={key} className="text-xs block">
              {label}
              <input
                type="number"
                step="any"
                min="0"
                className="mt-1 w-full px-2 py-1.5 rounded-md border bg-background text-sm"
                value={reference[key]}
                onChange={(e) => setReference({ ...reference, [key]: e.target.value })}
              />
            </label>
          ))}
        </div>

        {!valid && (
          <p className="text-xs text-bad-strong">{t('Velocità, area, densità e corda devono essere maggiori di zero.')}</p>
        )}

        {forcesQ.isError && (
          <p className="text-xs text-muted-foreground">
            {t('Nessun dato di forze disponibile: serve una run con la funzione «forces» completata.')}
          </p>
        )}

        <ForcesChart series={data?.series ?? []} />

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-lg border p-2">
            <div className="text-[10px] text-muted-foreground">{t('Cd (ultimo)')}</div>
            <div className="font-mono text-sm">{num(last?.cd)}</div>
          </div>
          <div className="rounded-lg border p-2">
            <div className="text-[10px] text-muted-foreground">{t('Cl (ultimo)')}</div>
            <div className="font-mono text-sm">{num(last?.cl)}</div>
          </div>
          <div className="rounded-lg border p-2">
            <div className="text-[10px] text-muted-foreground">{t('Cm (ultimo)')}</div>
            <div className="font-mono text-sm">{num(last?.cm)}</div>
          </div>
          <div className="rounded-lg border p-2">
            <div className="text-[10px] text-muted-foreground">{t('Campioni')}</div>
            <div className="font-mono text-sm">{data?.samples ?? 0}</div>
          </div>
        </div>

        <div className="rounded-lg border p-3 text-sm space-y-1">
          <div className="font-medium text-xs text-muted-foreground">{t('Centro di pressione')}</div>
          {cp ? (
            <div className="font-mono text-xs">
              x = {num(cp[0], 5)} · y = {num(cp[1], 5)} · z = {num(cp[2], 5)}
            </div>
          ) : (
            <div className="text-xs text-muted-foreground">
              {t('Non calcolabile: forza risultante nulla (o nessuna run).')}
            </div>
          )}
          <div className="font-medium text-xs text-muted-foreground pt-2">{t('Bilanciamento')}</div>
          {data?.balance ? (
            <div className="text-xs space-y-0.5">
              <div className="font-mono">
                momento residuo = [ {data.balance.moment.map((m) => num(m, 5)).join(' , ')} ] N·m
              </div>
              <div className="text-muted-foreground">
                {t('Coefficiente {value} · il residuo è il rollio attorno all\'asse della forza e deve restare piccolo.', { value: num(data.balance.coefficient, 6) })}
              </div>
            </div>
          ) : (
            <div className="text-xs text-muted-foreground">{t('Nessun campione.')}</div>
          )}
        </div>
      </CardContent>
    </Card>
  )
}
