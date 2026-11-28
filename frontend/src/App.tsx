import React, { Suspense, lazy } from 'react'
import { Routes, Route, Navigate } from 'react-router-dom'
import { AppShell } from '@/components/layout/AppShell'
import { ProjectLayout } from '@/components/layout/ProjectLayout'
import { ToastProvider } from '@/hooks/useToast'
import { AuthGate } from '@/features/auth/AuthGate'
import { Dashboard } from '@/features/projects/Dashboard'
import { GeometryPage } from '@/features/geometry/GeometryPage'
import { MeshPage } from '@/features/mesh/MeshPage'
import { PhysicsPage } from '@/features/physics/PhysicsPage'
import { BoundaryConditionsPage } from '@/features/boundaryConditions/BoundaryConditionsPage'
import { RunsPage } from '@/features/simulation/RunsPage'

// La pagina risultati (viewport e controlli 3D) e' la piu' pesante e si
// visita dopo aver girato un caso: si carica su richiesta invece che
// all'avvio dell'app.
const ResultsPage = lazy(() =>
  import('@/features/results/ResultsPage').then((module) => ({
    default: module.ResultsPage,
  })),
)

export default function App() {
  return (
    <ToastProvider>
      <AuthGate>
        <AppShell>
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/projects" element={<Dashboard />} />

          {/* ProjectLayout fa il fetch del progetto UNA volta e popola
              projectStore.currentProject per tutte le rotte figlie -
              prima ogni pagina leggeva un currentProject sempre null.
              ProjectWorkspace (viewport unico + pannelli laterali)
              esiste ancora nel codebase ma non e' collegato a dati
              reali (Viewport3D mostra un cubo fisso) - le rotte
              figlie qui sono quelle effettivamente cablate al backend. */}
          <Route path="/projects/:projectId" element={<ProjectLayout />}>
            <Route index element={<Navigate to="geometry" replace />} />
            <Route path="geometry" element={<GeometryPage />} />
            <Route path="mesh" element={<MeshPage />} />
            <Route path="physics" element={<PhysicsPage />} />
            <Route path="boundary-conditions" element={<BoundaryConditionsPage />} />
            <Route path="runs" element={<RunsPage />} />
            <Route
              path="results"
              element={
                <Suspense
                  fallback={
                    <div className="p-6 text-sm text-muted-foreground">Caricamento risultati…</div>
                  }
                >
                  <ResultsPage />
                </Suspense>
              }
            />
          </Route>

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        </AppShell>
      </AuthGate>
    </ToastProvider>
  )
}