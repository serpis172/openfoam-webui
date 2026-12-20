/** Polling che si ferma quando la scheda non è visibile (Fase 3.4).
 *
 * `refetchInterval` di TanStack Query accetta una funzione: con
 * `document.hidden` vero restituiamo `false` e nessuna richiesta parte.
 * Quando la scheda torna visibile, `refetchOnWindowFocus` (attivo di
 * default) riprende subito gli aggiornamenti. */
/** Forma minima di una query usata dal polling: compatibile con qualsiasi
 *  Query<Data> di TanStack senza rendere la funzione invariante sul tipo. */
export interface PollingQuery {
  state: { data?: unknown }
}

export function pollWhileVisible(
  interval: number | ((query: PollingQuery) => number | false),
): (query: PollingQuery) => number | false {
  return (query) => (document.hidden ? false : typeof interval === 'function' ? interval(query) : interval)
}
