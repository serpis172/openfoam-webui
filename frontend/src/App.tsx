import React from 'react'
import { Routes, Route, Navigate } from 'react-router-dom'
import { AppShell } from '@/components/layout/AppShell'
import { ProjectLayout } from '@/components/layout/ProjectLayout'
import { ToastProvider } from '@/hooks/useToast'
import { Dashboard } from '@/features/projects/Dashboard'
import { GeometryPage } from '@/features/geometry/GeometryPage'
import { MeshPage } from '@/features/mesh/MeshPage'
import { PhysicsPage } from '@/features/physics/PhysicsPage'
import { BoundaryConditionsPage } from '@/features/boundaryConditions/BoundaryConditionsPage'
import { RunsPage } from '@/features/simulation/RunsPage'
import { FilesPage } from '@/features/files/FilesPage'
import { ResultsPage } from '@/features/results/ResultsPage'

export default function App() {
  return (
    <ToastProvider>
      <AppShell>
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/projects" element={<Dashboard />} />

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
      </AppShell>
    </ToastProvider>
  )
}