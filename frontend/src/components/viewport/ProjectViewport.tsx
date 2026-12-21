import { Suspense, useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { Canvas } from '@react-three/fiber'
import { OrbitControls, GizmoHelper } from '@react-three/drei'
import { useQuery } from '@tanstack/react-query'
import { Camera, Grid3x3, Maximize2, Scan } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { STLModel } from './STLModel'
import { GLTFModel } from './GLTFModel'
import { ResultsScene } from './ResultsScene'
import { DomainOverlay, FitCamera, PatchHighlight, ScreenshotBinder, ShadowFloor } from './SceneUtils'
import { AxisGizmo } from './AxisGizmo'
import { meshApi } from '@/api/mesh'
import { filesApi } from '@/api/files'
import { useWizardStore } from '@/stores/wizardStore'
import { useViewportStore } from '@/stores/viewportStore'
import { pollWhileVisible } from '@/lib/polling'
import { useI18n } from '@/i18n'

/** Viewport centrale PERSISTENTE (ROADMAP 2.1): resta montato mentre si
 * naviga fra i passi, e mostra cio' che e' pertinente al passo corrente:
 * geometria (+ dominio e seed di meshing), mesh generata, oppure risultati. */
export function ProjectViewport({ projectId }: { projectId: string }) {
  const { t } = useI18n()
  const { pathname } = useLocation()
  const section = pathname.split('/').pop() ?? 'geometry'
  const isResults = section === 'results'
  const isMesh = section === 'mesh'

  const { geometryFile, geometryFileName, meshSettings, setMeshSettings } = useWizardStore()
  const { wireframe, showDomain, pickMode, toggleWireframe, toggleDomain, togglePickMode, resetView, capture, setGeometryInfo, addSelection, geometryRevision, hoveredPatch } = useViewportStore()

  const meshReport = useQuery({
    queryKey: ['meshReport', projectId],
    queryFn: () => meshApi.report(projectId),
    enabled: isMesh,
  })

  // Stesso elenco che usa ProjectLayout (stessa queryKey, una sola richiesta):
  // ricontrollato periodicamente per accorgersi se l'STL viene cancellato
  // dalla pagina File mentre il progetto e' aperto. Senza questo controllo il
  // viewport continuava a chiedere il file e riceveva 404.
  const geometryFilesQ = useQuery({
    queryKey: ['geometryFiles', projectId],
    queryFn: () => filesApi.listFolder(projectId, 'constant/triSurface'),
    enabled: !!projectId,
    refetchInterval: pollWhileVisible(5000),
  })

  useEffect(() => () => setGeometryInfo(null, null), [setGeometryInfo])

  // Mentre l'elenco carica non si chiede l'STL; se l'elenco fallisce si
  // usa il nome salvato, come prima.
  const geometryAvailable = !geometryFileName
    ? true
    : geometryFilesQ.isPending
      ? false
      : Array.isArray(geometryFilesQ.data)
        ? geometryFilesQ.data.some((f) => f.path.split('/').pop() === geometryFileName)
        : true
  const geometryUrl = geometryFileName && geometryAvailable
    ? filesApi.downloadUrl(projectId, `constant/triSurface/${geometryFileName}`)
    : null
  const stlSource = geometryFile ?? (geometryUrl
    ? (geometryRevision > 0 ? `${geometryUrl}?v=${geometryRevision}` : geometryUrl)
    : null)
  const showMeshPreview = isMesh && meshReport.data?.hasPreview
  const bounds = [
    meshSettings.domainMin[0], meshSettings.domainMax[0],
    meshSettings.domainMin[1], meshSettings.domainMax[1],
    meshSettings.domainMin[2], meshSettings.domainMax[2],
  ]

  const screenshot = () => {
    const url = capture?.()
    if (!url) return
    const a = document.createElement('a')
    a.href = url
    a.download = `${projectId}-${section}.png`
    a.click()
  }

  return (
    <div className="relative h-full viewport-bg">
      {hoveredPatch && !isResults && (
        <div className="absolute top-3 left-3 z-10 rounded-md bg-black/60 px-2.5 py-1 text-xs text-amber-300 backdrop-blur" role="status">
          {t('Patch: {name}', { name: hoveredPatch })}
        </div>
      )}
      <div className="dark absolute top-3 right-3 z-10 flex gap-1 rounded-lg bg-black/50 p-1 text-slate-100 backdrop-blur">
        {!isResults && (
          <>
            <Button variant={wireframe ? 'default' : 'ghost'} size="icon" onClick={toggleWireframe} title={t('Wireframe')} aria-label={t('Wireframe')}><Grid3x3 className="w-4 h-4" /></Button>
            <Button variant={showDomain ? 'default' : 'ghost'} size="icon" onClick={toggleDomain} title={t('Mostra dominio e punto di seed')} aria-label={t('Mostra dominio e punto di seed')}><Scan className="w-4 h-4" /></Button>
            <Button variant={pickMode ? 'default' : 'ghost'} size="icon" onClick={togglePickMode} title={t('Seleziona regione (crea box di raffinamento)')} aria-label={t('Seleziona regione (crea box di raffinamento)')}><Scan className="w-4 h-4" /></Button>
          </>
        )}
        {isResults && (
          <Button variant={wireframe ? 'default' : 'ghost'} size="icon" onClick={toggleWireframe} title={t('Wireframe superficie')} aria-label={t('Wireframe superficie')}><Grid3x3 className="w-4 h-4" /></Button>
        )}
        <Button variant="ghost" size="icon" onClick={resetView} title={t('Reset vista')} aria-label={t('Reset vista')}><Maximize2 className="w-4 h-4" /></Button>
        <Button variant="ghost" size="icon" onClick={screenshot} title={t('Screenshot PNG')} aria-label={t('Screenshot PNG')}><Camera className="w-4 h-4" /></Button>
      </div>

      {isResults ? (
        <ResultsScene caseId={projectId} />
      ) : !stlSource && !showMeshPreview ? (
        <EmptyState
          title={t('Nessuna geometria')}
          description={t('Carica un file STL dal pannello Geometria: comparirà qui subito.')}
          className="h-full text-slate-400 dark"
        />
      ) : (
        <Canvas shadows camera={{ fov: 45 }} gl={{ preserveDrawingBuffer: true }}>
          <color attach="background" args={['#071013']} />
          <ambientLight intensity={0.45} />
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
          <gridHelper args={[20, 40, '#2a2f45', '#171a2a']} rotation={[Math.PI / 2, 0, 0]} />
          <ShadowFloor bounds={bounds} />
          <PatchHighlight patch={hoveredPatch} min={meshSettings.domainMin} max={meshSettings.domainMax} />
          <Suspense fallback={null}>
            {showMeshPreview ? (
              <GLTFModel url={meshApi.previewUrl(projectId, meshReport.data?.generatedAt)} wireframe color="#ccffdd" />
            ) : stlSource ? (
              <STLModel
                source={stlSource}
                wireframe={wireframe}
                color="#8fb4ff"
                onStats={(st) => setGeometryInfo(st, useViewportStore.getState().geometryValidation)}
                onValidation={(va) => setGeometryInfo(useViewportStore.getState().geometryStats, va)}
                onPick={pickMode ? (point) => {
                  // Il click resta anche come nome proprio (named selection):
                  // prima finiva solo in un box di raffinamento senza nome
                  // dell'utente, e si perdeva al cambio di passo.
                  addSelection([point[0], point[1], point[2]])
                  const n = meshSettings.refinementBoxes.length + 1
                  const s = 0.5
                  setMeshSettings({
                    refinementBoxes: [
                      ...meshSettings.refinementBoxes,
                      {
                        name: `region_${n}`,
                        min: [point[0] - s, point[1] - s, point[2] - s],
                        max: [point[0] + s, point[1] + s, point[2] + s],
                        level: 2,
                      },
                    ],
                  })
                } : undefined}
              />
            ) : null}
          </Suspense>
          {showDomain && (
            <DomainOverlay
              min={meshSettings.domainMin}
              max={meshSettings.domainMax}
              seed={meshSettings.meshType === 'snappyHexMesh' ? meshSettings.locationInMesh : undefined}
            />
          )}
          {!isResults && meshSettings.refinementBoxes.map((box) => {
            const size: [number, number, number] = [
              box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2],
            ]
            const center: [number, number, number] = [
              (box.min[0] + box.max[0]) / 2, (box.min[1] + box.max[1]) / 2, (box.min[2] + box.max[2]) / 2,
            ]
            return (
              <mesh key={box.name} position={center}>
                <boxGeometry args={size} />
                <meshBasicMaterial color="#f59e0b" wireframe transparent opacity={0.8} />
              </mesh>
            )
          })}
          <FitCamera bounds={bounds} />
          <ScreenshotBinder />
          <OrbitControls makeDefault />
          <GizmoHelper alignment="bottom-right" margin={[60, 60]}><AxisGizmo /></GizmoHelper>
        </Canvas>
      )}
    </div>
  )
}
