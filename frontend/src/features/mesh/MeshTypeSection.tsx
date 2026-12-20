import React from 'react'
import type { MeshSettings } from '@/types/mesh'
import { useI18n } from '@/i18n'

interface Props {
  settings: MeshSettings
  onChange: (settings: Partial<MeshSettings>) => void
}

/** Tipo mesh, dimensioni (3D/2D/wedge), dominio cfMesh e dimensione cella base. */
export function MeshTypeSection({ settings, onChange }: Props) {
  const { t } = useI18n()

  // ponytail: lo slider guida i conteggi (come SimFlow): la dimensione
  // scelta ricalcola quante celle riempiono il dominio.
  const applyGlobalSize = (size: number) => {
    const cells: [number, number, number] = [0, 1, 2].map(i => {
      const span = Math.abs(settings.domainMax[i] - settings.domainMin[i])
      return Math.max(1, Math.round(span / size))
    }) as [number, number, number]
    if ((settings.dimension ?? '3d') === '2d') cells[2] = 1
    onChange({ globalSize: size, cells })
  }

  const selectDimension = (dimension: '2d' | '3d' | 'wedge') => {
    const cells = [...settings.cells] as [number, number, number]
    const shape = settings.domainShape ?? 'box'
    // 2D e wedge usano il dominio rettangolare: le forme cilindro/condotto
    // sono solo 3D.
    const nextShape = dimension === '3d' ? shape : 'box'
    if (dimension === '2d') cells[2] = 1
    onChange({ dimension, cells, domainShape: nextShape })
  }

  const shape = settings.domainShape ?? 'box'
  const shapes = [
    { id: 'box', label: t('Rettangolo / Parallelepipedo'), hint: t('Dominio a scatola: rettangolo in 2D, parallelepipedo in 3D') },
    { id: 'cylinder', label: t('Cilindro (asse X)'), hint: t('Sezione circolare nel piano Y-Z, ingresso e uscita circolari') },
    { id: 'duct_circular_inlet', label: t('Condotto con inlet circolare'), hint: t('Ingresso circolare, uscita rettangolare, pareti di transizione') },
  ] as const

  return (
    <>
      <div>
        <label className="block text-sm font-medium mb-2">{t('Tipo Mesh')}</label>
        <div className="grid grid-cols-2 gap-3">
          <button
            onClick={() => onChange({ meshType: 'blockMesh' })}
            className={`p-4 rounded-lg border-2 text-left transition-all ${
              settings.meshType === 'blockMesh' ? 'border-primary bg-primary/5' : 'border-border hover:border-primary/50'
            }`}
          >
            <h3 className="font-medium text-sm mb-1">blockMesh</h3>
            <p className="text-xs text-muted-foreground">{t('Mesh strutturata uniforme, per domini semplici')}</p>
          </button>
          <button
            onClick={() => onChange({ meshType: 'snappyHexMesh', dimension: '3d', domainShape: 'box' })}
            className={`p-4 rounded-lg border-2 text-left transition-all ${
              settings.meshType === 'snappyHexMesh' ? 'border-primary bg-primary/5' : 'border-border hover:border-primary/50'
            }`}
          >
            <h3 className="font-medium text-sm mb-1">snappyHexMesh</h3>
            <p className="text-xs text-muted-foreground">{t('Mesh automatica da STL, con raffinamento locale')}</p>
          </button>
          <button
            onClick={() => onChange({ meshType: 'cfMesh', dimension: '3d', domainShape: 'box' })}
            className={`p-4 rounded-lg border-2 text-left transition-all ${
              settings.meshType === 'cfMesh' ? 'border-primary bg-primary/5' : 'border-border hover:border-primary/50'
            }`}
          >
            <h3 className="font-medium text-sm mb-1">cfMesh</h3>
            <p className="text-xs text-muted-foreground">{t('cartesianMesh: robusta su STL “sporchi” e geometrie complesse')}</p>
          </button>
        </div>

        {settings.meshType === 'blockMesh' && (
          <div className="mt-3 space-y-2">
            <label className="block text-sm font-medium">{t('Forma dominio')}</label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {shapes.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onChange(
                    item.id === 'box'
                      ? { domainShape: 'box' }
                      : { domainShape: item.id, dimension: '3d' },
                  )}
                  className={`p-3 rounded-lg border-2 text-left transition-all ${
                    shape === item.id
                      ? 'border-primary bg-primary/5'
                      : 'border-border hover:border-primary/50'
                  }`}
                >
                  <h3 className="font-medium text-sm mb-1">{item.label}</h3>
                  <p className="text-xs text-muted-foreground">{item.hint}</p>
                </button>
              ))}
            </div>
            <p className="text-[11px] text-muted-foreground">
              {t('Le forme cilindro e condotto generano una mesh O-grid a 5 blocchi con blockMesh in 3D.')}
            </p>

            <label className="block text-sm font-medium">{t('Dimensioni del caso')}</label>
            <div className="grid grid-cols-3 gap-3">
              <button
                onClick={() => selectDimension('3d')}
                className={`p-3 rounded-lg border-2 text-left transition-all ${
                  (settings.dimension ?? '3d') === '3d'
                    ? 'border-primary bg-primary/5'
                    : 'border-border hover:border-primary/50'
                }`}
              >
                <h3 className="font-medium text-sm mb-1">3D</h3>
                <p className="text-xs text-muted-foreground">{t('Volume completo')}</p>
              </button>
              <button
                onClick={() => selectDimension('2d')}
                disabled={shape !== 'box'}
                title={shape !== 'box' ? t('Disponibile solo con dominio a scatola') : undefined}
                className={`p-3 rounded-lg border-2 text-left transition-all disabled:opacity-50 disabled:cursor-not-allowed ${
                  settings.dimension === '2d'
                    ? 'border-primary bg-primary/5'
                    : 'border-border hover:border-primary/50'
                }`}
              >
                <h3 className="font-medium text-sm mb-1">2D</h3>
                <p className="text-xs text-muted-foreground">{t('Un solo strato di celle lungo z, dominio X-Y')}</p>
              </button>
              <button
                onClick={() => selectDimension('wedge')}
                disabled={shape !== 'box'}
                title={shape !== 'box' ? t('Disponibile solo con dominio a scatola') : undefined}
                className={`p-3 rounded-lg border-2 text-left transition-all disabled:opacity-50 disabled:cursor-not-allowed ${
                  settings.dimension === 'wedge'
                    ? 'border-primary bg-primary/5'
                    : 'border-border hover:border-primary/50'
                }`}
              >
                <h3 className="font-medium text-sm mb-1">Wedge</h3>
                <p className="text-xs text-muted-foreground">{t('Assialsimmetrico, settore di 5°')}</p>
              </button>
            </div>
            <p className="text-[11px] text-muted-foreground">
              {t('Con 2D la mesh ha i patch `front` e `back` di tipo empty: le boundary condition su quelle facce vengono create in automatico. Con Wedge la mesh è un settore assialsimmetrico di 5° attorno all\'asse x, con front/back di tipo wedge. Lo spessore del 2D è l\'estensione z del dominio. 2D e Wedge sono disponibili solo con blockMesh: snappyHexMesh e cfMesh non generano quei patch.')}
            </p>
          </div>
        )}

        {settings.meshType === 'cfMesh' && (
          <div className="mt-3 space-y-2">
            <label className="block text-sm font-medium">{t('Dominio cfMesh')}</label>
            <div className="grid grid-cols-2 gap-3">
              <button
                onClick={() => onChange({ cfmeshDomain: 'internal' })}
                className={`p-3 rounded-lg border-2 text-left transition-all ${
                  (settings.cfmeshDomain ?? 'internal') === 'internal'
                    ? 'border-primary bg-primary/5'
                    : 'border-border hover:border-primary/50'
                }`}
              >
                <h3 className="font-medium text-sm mb-1">{t('Interno')}</h3>
                <p className="text-xs text-muted-foreground">{t('Il volume racchiuso dallo STL (es. dentro un condotto)')}</p>
              </button>
              <button
                onClick={() => onChange({ cfmeshDomain: 'external' })}
                className={`p-3 rounded-lg border-2 text-left transition-all ${
                  settings.cfmeshDomain === 'external'
                    ? 'border-primary bg-primary/5'
                    : 'border-border hover:border-primary/50'
                }`}
              >
                <h3 className="font-medium text-sm mb-1">{t('Esterno')}</h3>
                <p className="text-xs text-muted-foreground">{t('Il fluido attorno all\'oggetto (aerodinamica)')}</p>
              </button>
            </div>
            <p className="text-[11px] text-muted-foreground">
              {t('`cartesianMesh` mescola il volume racchiuso dalla superficie. Con l\'esterno il backend costruisce un dominio box con l\'oggetto in cavità e le patch inlet/outlet/walls.')}
            </p>
          </div>
        )}
      </div>

      <div>
        <label htmlFor="mesh-global-size" className="block text-sm font-medium mb-2">
          {t('Dimensione Cella Base: {value} m', { value: settings.globalSize })}
        </label>
        <input
          id="mesh-global-size"
          type="range"
          min="0.01"
          max="1"
          step="0.01"
          value={settings.globalSize}
          onChange={(e) => applyGlobalSize(parseFloat(e.target.value))}
          className="w-full"
        />
        <div className="flex justify-between text-xs text-muted-foreground mt-1">
          <span>{t('Fine (0.01m)')}</span>
          <span>{t('Grossolana (1m)')}</span>
        </div>
        <p className="text-xs text-muted-foreground mt-2">
          {t('Celle calcolate sul dominio attuale: {cells} = {count} celle base', { cells: settings.cells.join(' × '), count: (settings.cells[0] * settings.cells[1] * settings.cells[2]).toLocaleString() })}
        </p>
      </div>
    </>
  )
}
