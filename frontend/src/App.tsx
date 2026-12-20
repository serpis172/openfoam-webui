import React, { Suspense, lazy } from 'react'
import { Routes, Route, Navigate } from 'react-router-dom'
import { AppShell } from '@/components/layout/AppShell'
import { ToastProvider } from '@/hooks/useToast'
import { AuthGate } from '@/features/auth/AuthGate'
import { useI18n } from '@/i18n'
import { useMeta } from '@/hooks/useMeta'

// Route caricate su richiesta: three.js ed ECharts escono dal bundle
// iniziale e arrivano solo quando si apre un progetto o i risultati.
const Dashboard = lazy(() => import('@/features/projects/Dashboard').then((m) => ({ default: m.Dashboard })))
const ProjectLayout = lazy(() => import('@/components/layout/ProjectLayout').then((m) => ({ default: m.ProjectLayout })))
const GeometryPage = lazy(() => import('@/features/geometry/GeometryPage').then((m) => ({ default: m.GeometryPage })))
const MeshPage = lazy(() => import('@/features/mesh/MeshPage').then((m) => ({ default: m.MeshPage })))
const PhysicsPage = lazy(() => import('@/features/physics/PhysicsPage').then((m) => ({ default: m.PhysicsPage })))
const BoundaryConditionsPage = lazy(() => import('@/features/boundaryConditions/BoundaryConditionsPage').then((m) => ({ default: m.BoundaryConditionsPage })))
const RunsPage = lazy(() => import('@/features/simulation/RunsPage').then((m) => ({ default: m.RunsPage })))
const FilesPage = lazy(() => import('@/features/files/FilesPage').then((m) => ({ default: m.FilesPage })))
const ResultsPage = lazy(() => import('@/features/results/ResultsPage').then((m) => ({ default: m.ResultsPage })))
const SettingsPage = lazy(() => import('@/features/settings/SettingsPage').then((m) => ({ default: m.SettingsPage })))

export default function App() {
  const { t } = useI18n()
  // Prefetch del contratto /api/meta (solver, estensioni, patch_rules).
  useMeta()
  return (
    <ToastProvider>
      <AuthGate>
      <AppShell>
        <Suspense fallback={<div className="p-8 text-sm text-muted-foreground">{t('Caricamento…')}</div>}>
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/projects" element={<Dashboard />} />
          <Route path="/settings" element={<SettingsPage />} />

          {/* Workspace a tre pannelli (albero passi · viewport persistente · proprietà):
              ProjectLayout carica il progetto e lo stato UI una volta per tutte le rotte figlie. */}
          <Route path="/projects/:projectId" element={<ProjectLayout />}>
            <Route index element={<Navigate to="geometry" replace />} />
            <Route path="geometry" element={<GeometryPage />} />
            <Route path="mesh" element={<MeshPage />} />
            <Route path="physics" element={<PhysicsPage />} />
            <Route path="boundary-conditions" element={<BoundaryConditionsPage />} />
            <Route path="runs" element={<RunsPage />} />
            <Route path="results" element={<ResultsPage />} />
            <Route path="files" element={<FilesPage />} />
          </Route>

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        </Suspense>
      </AppShell>
      </AuthGate>
    </ToastProvider>
  )
}