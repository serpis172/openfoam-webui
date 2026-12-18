/** Solver ammessi, allineati a backend/app/constants.py (esposti anche da
 * GET /api/meta). Prima la Dashboard ne aveva 8 e mancava interFoam. */
export const SOLVERS = [
  'simpleFoam',
  'pimpleFoam',
  'interFoam',
  'pisoFoam',
  'icoFoam',
  'rhoSimpleFoam',
  'rhoPimpleFoam',
  'buoyantSimpleFoam',
  'buoyantPimpleFoam',
] as const

export type SolverName = (typeof SOLVERS)[number]
