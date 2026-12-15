/** Polling che si ferma quando la scheda non è visibile (Fase 3.4).
 *
 * `refetchInterval` di TanStack Query accetta una funzione: con
 * `document.hidden` vero restituiamo `false` e nessuna richiesta parte.
 * Quando la scheda torna visibile, `refetchOnWindowFocus` (attivo di
 * default) riprende subito gli aggiornamenti. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function pollWhileVisible(
  interval: number | ((query: any) => number | false),
): (query: any) => number | false {
  return (query) => (document.hidden ? false : typeof interval === 'function' ? interval(query) : interval)
}
