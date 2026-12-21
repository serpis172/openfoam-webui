import { Suspense } from 'react'
import { Canvas } from '@react-three/fiber'
import { OrbitControls, GizmoHelper } from '@react-three/drei'
import { useQuery } from '@tanstack/react-query'
import { Loader, AlertTriangle } from 'lucide-react'
import { resultsApi } from '@/api/results'
import { useResultsStore } from '@/stores/resultsStore'
import { useViewportStore } from '@/stores/viewportStore'
import { colormapGradientCss } from '@/lib/colormaps'
import { OfbLines, OfbSurface } from './OfbLayers'
import { FitCamera, ScreenshotBinder, ShadowFloor } from './SceneUtils'
import { AxisGizmo } from './AxisGizmo'
import { fieldLabel } from '@/lib/resultFields'
import { EmptyState } from '@/components/ui/EmptyState'
import { useI18n } from '@/i18n'

/** Viewer risultati (ROADMAP 4): il server (PyVista) calcola superficie,
 * piano di taglio, clip, linee di flusso e isosuperfici; qui si disegna e
 * si colora. Le query stanno FUORI dal Canvas perche' react-query non
 * attraversa il reconciler di R3F. */
export function ResultsScene({ caseId }: { caseId: string }) {
  const { t } = useI18n()
  const v = useResultsStore()
  const wireframe = useViewportStore((s) => s.wireframe)
  const time = v.timeIndex ?? undefined

  const fieldsQ = useQuery({
    queryKey: ['res-fields', caseId, time],
    queryFn: () => resultsApi.fields(caseId, time),
    retry: false,
  })
  const ready = fieldsQ.isSuccess
  const info = fieldsQ.data?.fields.find((f) => f.name === v.field)
  const min = v.rangeMode === 'auto' ? info?.min ?? 0 : v.min
  const max = v.rangeMode === 'auto' ? info?.max ?? 1 : v.max
  const spec = { field: info ? v.field : null, min, max, colormap: v.colormap, fallback: '#9aa5b8' }

  const surfaceQ = useQuery({
    queryKey: ['res-surface', caseId, time], queryFn: () => resultsApi.surface(caseId, time),
    enabled: ready && v.surface.enabled, retry: false,
  })
  const sliceQ = useQuery({
    queryKey: ['res-slice', caseId, time, v.slice.normal, v.slice.position],
    queryFn: () => resultsApi.slice(caseId, { normal: v.slice.normal, position: v.slice.position, time }),
    enabled: ready && v.slice.enabled, retry: false,
  })
  const clipQ = useQuery({
    queryKey: ['res-clip', caseId, time, v.clip.normal, v.clip.position, v.clip.invert],
    queryFn: () => resultsApi.clip(caseId, { normal: v.clip.normal, position: v.clip.position, invert: v.clip.invert, time }),
    enabled: ready && v.clip.enabled, retry: false,
  })
  const linesQ = useQuery({
    queryKey: ['res-lines', caseId, time, v.streamlines.seeds],
    queryFn: () => resultsApi.streamlines(caseId, { seeds: v.streamlines.seeds, time }),
    enabled: ready && v.streamlines.enabled, retry: false,
  })
  const isoQ = useQuery({
    queryKey: ['res-iso', caseId, time, v.iso.field, v.iso.value],
    queryFn: () => resultsApi.isosurface(caseId, { field: v.iso.field, value: v.iso.value ?? undefined, time }),
    enabled: ready && v.iso.enabled, retry: false,
  })

  if (fieldsQ.isError) {
    return (
      <EmptyState
        title={t('Nessun risultato da mostrare')}
        description={(fieldsQ.error as Error).message}
        className="h-full text-slate-400 dark"
      />
    )
  }
  if (fieldsQ.isLoading) {
    return <div className="h-full flex items-center justify-center gap-2 text-slate-400"><Loader className="w-4 h-4 animate-spin" /> {t('Lettura risultati…')}</div>
  }

  const queries = [
    [t('Superficie'), surfaceQ, v.surface.enabled], [t('Piano di taglio'), sliceQ, v.slice.enabled],
    [t('Clip'), clipQ, v.clip.enabled], [t('Linee di flusso'), linesQ, v.streamlines.enabled],
    [t('Isosuperficie'), isoQ, v.iso.enabled],
  ] as const
  const busy = queries.some(([, q, on]) => on && q.isFetching)
  const errors = queries.filter(([, q, on]) => on && q.isError).map(([n, q]) => `${n}: ${(q.error as Error).message}`)

  return (
    <div className="relative h-full">
      <Canvas shadows camera={{ fov: 45 }} gl={{ preserveDrawingBuffer: true }}>
        <color attach="background" args={['#071013']} />
        <ambientLight intensity={0.5} />
        <directionalLight
          position={[10, -10, 15]}
          intensity={1.15}
          castShadow
          shadow-mapSize-width={2048}
          shadow-mapSize-height={2048}
          shadow-camera-left={-15}
          shadow-camera-right={15}
          shadow-camera-top={15}
          shadow-camera-bottom={-15}
          shadow-camera-near={0.1}
          shadow-camera-far={80}
          shadow-bias={-0.0005}
        />
        <Suspense fallback={null}>
          {surfaceQ.data && v.surface.enabled && (
            <OfbSurface data={surfaceQ.data} spec={spec} opacity={v.surface.opacity} wireframe={wireframe} />
          )}
          {sliceQ.data && v.slice.enabled && <OfbSurface data={sliceQ.data} spec={spec} />}
          {clipQ.data && v.clip.enabled && <OfbSurface data={clipQ.data} spec={spec} />}
          {isoQ.data && v.iso.enabled && <OfbSurface data={isoQ.data} spec={{ ...spec, field: isoQ.data.fields[v.field] ? v.field : null }} />}
          {linesQ.data && v.streamlines.enabled && (
            <OfbLines data={linesQ.data} spec={{ ...spec, field: 'U', min: fieldsQ.data!.fields.find((f) => f.name === 'U')?.min ?? 0, max: fieldsQ.data!.fields.find((f) => f.name === 'U')?.max ?? 1 }} />
          )}
        </Suspense>
        <FitCamera bounds={fieldsQ.data?.bounds ?? null} />
        <ShadowFloor bounds={fieldsQ.data?.bounds ?? null} />
        <ScreenshotBinder />
        <OrbitControls makeDefault />
        <GizmoHelper alignment="bottom-right" margin={[60, 60]}><AxisGizmo /></GizmoHelper>
      </Canvas>

      {busy && <div className="absolute top-3 left-3 flex items-center gap-2 text-xs text-ok bg-black/50 px-2 py-1 rounded"><Loader className="w-3 h-3 animate-spin" /> {t('Calcolo sul server…')}</div>}
      {errors.length > 0 && (
        <div className="absolute top-3 left-3 max-w-sm text-xs text-bad bg-black/60 px-3 py-2 rounded space-y-1">
          {errors.map((e) => <div key={e} className="flex gap-1.5"><AlertTriangle className="w-3.5 h-3.5 shrink-0" />{e}</div>)}
        </div>
      )}
      {info && (
        <div className="absolute bottom-3 left-3 w-56 text-[11px] text-slate-200 bg-black/50 rounded p-2">
          <div className="mb-1 font-medium">{fieldLabel(v.field, t)}{info.type === 'vector' ? ` ${t('(modulo)')}` : ''}</div>
          <div className="h-2.5 rounded" style={{ background: colormapGradientCss(v.colormap) }} />
          <div className="flex justify-between mt-1 font-mono"><span>{min.toPrecision(3)}</span><span>{max.toPrecision(3)}</span></div>
        </div>
      )}
    </div>
  )
}
