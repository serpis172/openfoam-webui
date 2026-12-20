import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Download, Search } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { runsApi } from '@/api/runs'
import { useI18n } from '@/i18n'
import { pollWhileVisible } from '@/lib/polling'

const TAIL_OPTIONS = [100, 500, 2000]

interface LogViewerProps {
  projectId: string
  /** righe live dalla WebSocket (vuote se la socket non è connessa) */
  liveLines: string[]
  connected: boolean
}

/** Viewer dei log: scelta del file, ricerca nel testo, download del file
 * intero. Il server manda solo la coda (i log del solver pesano GB) e la
 * ricerca la fa lui sulla coda, quindi il browser non scarica tutto. */
export function LogViewer({ projectId, liveLines, connected }: LogViewerProps) {
  const { t } = useI18n()
  const [selected, setSelected] = useState<string>('')
  const [query, setQuery] = useState('')
  const [appliedQuery, setAppliedQuery] = useState('')
  const [tail, setTail] = useState(100)
  const [autoScroll, setAutoScroll] = useState(true)
  const boxRef = useRef<HTMLDivElement>(null)

  const logsQ = useQuery({
    queryKey: ['logs', projectId, tail],
    queryFn: () => runsApi.logs(projectId, tail),
    enabled: !!projectId,
    refetchInterval: connected ? false : pollWhileVisible(5000),
  })

  // useMemo: senza, l'array vuoto di fallback è un oggetto nuovo a ogni
  // render e l'effetto qui sotto ripartirebbe sempre (exhaustive-deps).
  const files = useMemo(() => logsQ.data?.logs ?? [], [logsQ.data])

  // il primo file diventa la selezione di default, e una selezione sparita
  // (clean_case cancella log.* a ogni run) torna sul primo disponibile
  useEffect(() => {
    if (files.length === 0) {
      if (selected) setSelected('')
      return
    }
    if (!selected || !files.some((f) => f.name === selected)) setSelected(files[0].name)
  }, [files, selected])

  const showLive = connected && !appliedQuery

  const contentQ = useQuery({
    queryKey: ['logContent', projectId, selected, appliedQuery, tail],
    queryFn: () => runsApi.logContent(projectId, selected, { tail, q: appliedQuery || undefined }),
    enabled: !!projectId && !!selected && !showLive,
    retry: false,
    refetchInterval: appliedQuery ? false : pollWhileVisible(4000),
  })

  const lines = useMemo(() => {
    if (showLive) return liveLines
    return contentQ.data?.tail ?? []
  }, [showLive, liveLines, contentQ.data])

  useEffect(() => {
    if (autoScroll && boxRef.current) boxRef.current.scrollTop = boxRef.current.scrollHeight
  }, [lines, autoScroll])

  const matches = contentQ.data?.matches

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label={t('File di log')}
          className="px-2 py-1.5 rounded-md border bg-background text-xs font-mono max-w-[220px]"
          value={showLive ? '__live__' : selected}
          onChange={(e) => {
            const value = e.target.value
            setAppliedQuery('')
            setQuery('')
            if (value === '__live__') return
            setSelected(value)
          }}
        >
          {connected && <option value="__live__">{t('Live (eventi WebSocket)')}</option>}
          {files.length === 0 && <option value="">{t('Nessun log disponibile')}</option>}
          {files.map((f) => (
            <option key={f.name} value={f.name}>
              {f.name} ({Math.max(1, Math.round(f.size / 1024))} kB)
            </option>
          ))}
        </select>

        <select
          aria-label={t('Righe da mostrare')}
          className="px-2 py-1.5 rounded-md border bg-background text-xs"
          value={tail}
          onChange={(e) => setTail(Number(e.target.value))}
        >
          {TAIL_OPTIONS.map((n) => <option key={n} value={n}>{t('ultime {n} righe', { n })}</option>)}
        </select>

        <form
          className="flex items-center gap-1"
          onSubmit={(e) => { e.preventDefault(); setAppliedQuery(query.trim()) }}
        >
          <input
            aria-label={t('Cerca nei log')}
            placeholder={t('cerca nel log…')}
            className="px-2 py-1.5 rounded-md border bg-background text-xs w-40"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <Button type="submit" variant="outline" size="icon" title={t('Cerca')}><Search className="w-3.5 h-3.5" /></Button>
        </form>

        {appliedQuery && (
          <Button variant="ghost" size="sm" onClick={() => { setAppliedQuery(''); setQuery('') }}>
            {t('Togli filtro')}
          </Button>
        )}

        <Button
          variant="outline"
          size="sm"
          className="gap-1 ml-auto"
          disabled={!selected}
          onClick={() => selected && runsApi.downloadLog(projectId, selected)}
          title={t('Scarica il file di log completo')}
        >
          <Download className="w-3.5 h-3.5" /> {t('Scarica')}
        </Button>

        <label className="flex items-center gap-1 text-xs text-muted-foreground">
          <input type="checkbox" checked={autoScroll} onChange={(e) => setAutoScroll(e.target.checked)} />
          {t('segui')}
        </label>
      </div>

      {appliedQuery && (
        <p className="text-[11px] text-muted-foreground">
          {matches === undefined ? t('Ricerca…') : t('{n} righe trovate', { n: matches })}
          {contentQ.data?.scanned ? ` ${t('su {n} esaminate', { n: contentQ.data.scanned })}` : ''}
          {' '}— {t('la ricerca guarda la coda del file, non tutto lo storico.')}
        </p>
      )}

      <div
        ref={boxRef}
        role="log"
        aria-label={t('Contenuto del log')}
        className="h-64 overflow-y-auto bg-viewport rounded-lg p-3 font-mono text-xs"
      >
        {lines.length === 0 ? (
          <p className="text-muted-foreground">
            {logsQ.isLoading || contentQ.isLoading
              ? t('Caricamento…')
              : appliedQuery
                ? t('Nessuna riga contiene questa stringa.')
                : t('Nessun log disponibile')}
          </p>
        ) : (
          <pre className="text-ok whitespace-pre-wrap break-all">{lines.join('\n')}</pre>
        )}
      </div>
    </div>
  )
}