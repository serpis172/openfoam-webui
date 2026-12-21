/** Logo: server rack + monitor con streamlines CFD e simbolo Nabla. */
export function Logo({ className = 'w-20 h-11' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 112 62"
      role="img"
      aria-label="OpenFOAM Web UI"
      className={className}
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <defs>
        {/* Gradiente flussi in ingresso dal server rack */}
        <linearGradient id="ofw-inlet-flow" x1="34" y1="30" x2="54" y2="30" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#06b6d4" />
          <stop offset="100%" stopColor="#1d4ed8" />
        </linearGradient>

        {/* Gradiente streamlines CFD (blu -> ciano -> verde -> giallo -> rosso -> blu) */}
        <linearGradient id="ofw-cfd-stream" x1="54" y1="30" x2="104" y2="30" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#1d4ed8" />
          <stop offset="22%" stopColor="#06b6d4" />
          <stop offset="40%" stopColor="#22c55e" />
          <stop offset="50%" stopColor="#ef4444" />
          <stop offset="60%" stopColor="#eab308" />
          <stop offset="78%" stopColor="#22c55e" />
          <stop offset="100%" stopColor="#1d4ed8" />
        </linearGradient>

        {/* Clip interno per contenere le streamlines nello schermo */}
        <clipPath id="ofw-screen-clip">
          <rect x="54.5" y="13.5" width="46.5" height="27.5" rx="1.5" />
        </clipPath>
      </defs>

      {/* Server Rack a sinistra (3 unità stilizzate) */}
      <g stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round">
        {/* Unità 1 */}
        <rect x="6" y="18" width="28" height="8" rx="2" fill="none" />
        {/* Unità 2 */}
        <rect x="6" y="27.5" width="28" height="8" rx="2" fill="none" />
        {/* Unità 3 */}
        <rect x="6" y="37" width="28" height="8" rx="2" fill="none" />
        {/* Base rack */}
        <path d="M9 45 V46.8 H31 V45" strokeWidth="1.6" />
      </g>

      {/* Connettori tra le unità */}
      <g stroke="currentColor" strokeWidth="1.6">
        <line x1="9" y1="26" x2="9" y2="27.5" />
        <line x1="31" y1="26" x2="31" y2="27.5" />
        <line x1="9" y1="35.5" x2="9" y2="37" />
        <line x1="31" y1="35.5" x2="31" y2="37" />
      </g>

      {/* LED e slot server */}
      <g fill="currentColor">
        <circle cx="10.5" cy="22" r="1" />
        <circle cx="13.5" cy="22" r="1" />
        <circle cx="16.5" cy="22" r="1" />
        <circle cx="10.5" cy="31.5" r="1" />
        <circle cx="13.5" cy="31.5" r="1" />
        <circle cx="16.5" cy="31.5" r="1" />
        <circle cx="10.5" cy="41" r="1" />
        <circle cx="13.5" cy="41" r="1" />
        <circle cx="16.5" cy="41" r="1" />
      </g>
      <g stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
        <line x1="23" y1="22" x2="27.5" y2="22" />
        <line x1="29.5" y1="22" x2="30.8" y2="22" />
        <line x1="23" y1="31.5" x2="27.5" y2="31.5" />
        <line x1="29.5" y1="31.5" x2="30.8" y2="31.5" />
        <line x1="23" y1="41" x2="27.5" y2="41" />
        <line x1="29.5" y1="41" x2="30.8" y2="41" />
      </g>

      {/* Flussi ciano-blu dal server rack al monitor */}
      <g stroke="url(#ofw-inlet-flow)" strokeWidth="1.35" strokeLinecap="round" fill="none">
        <path d="M34 22 C 41 22, 43 18.5, 52 18.5" />
        <path d="M34 22 C 41 22, 43 23.5, 52 23.5" />
        <path d="M34 31.5 C 41 31.5, 43 20.5, 52 20.5" />
        <path d="M34 31.5 C 41 31.5, 44 27.5, 52 27.5" />
        <path d="M34 31.5 H 52" />
        <path d="M34 41 C 41 41, 43 34.5, 52 34.5" />
      </g>

      {/* Monitor PC stilizzato */}
      <rect
        x="52"
        y="10.5"
        width="51.5"
        height="36.5"
        rx="3.2"
        stroke="currentColor"
        strokeWidth="2.1"
      />
      {/* Cornice schermo interno */}
      <rect
        x="54.5"
        y="13.5"
        width="46.5"
        height="27.5"
        rx="1.2"
        stroke="currentColor"
        strokeWidth="1.3"
      />
      {/* Linea inferiore schermo */}
      <line x1="52" y1="43" x2="103.5" y2="43" stroke="currentColor" strokeWidth="1.6" />
      {/* Piedistallo moderno */}
      <path
        d="M72.5 47 C 72.5 51.5, 71.5 53, 67.5 54.5 V55.5 H88 V54.5 C 84 53, 83 51.5, 83 47"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinejoin="round"
        strokeLinecap="round"
      />

      {/* Streamlines CFD e simbolo Nabla blu */}
      <g clipPath="url(#ofw-screen-clip)">
        {/* Streamlines superiori che deviano sopra il nabla */}
        <path
          d="M54 18.5 C 64 18.5, 68 15.2, 77.8 15.2 C 87.6 15.2, 91.5 18.5, 102 18.5"
          stroke="url(#ofw-cfd-stream)"
          strokeWidth="1.25"
          strokeLinecap="round"
        />
        <path
          d="M54 20.8 C 64.5 20.8, 68.5 17.2, 77.8 17.2 C 87.1 17.2, 91 20.8, 102 20.8"
          stroke="url(#ofw-cfd-stream)"
          strokeWidth="1.25"
          strokeLinecap="round"
        />
        <path
          d="M54 23.2 C 62 23.2, 65.5 21.8, 68.5 20.2"
          stroke="url(#ofw-cfd-stream)"
          strokeWidth="1.15"
          strokeLinecap="round"
          opacity="0.7"
        />

        {/* Streamlines inferiori che deviano sotto la punta del nabla */}
        <path
          d="M54 34.8 C 64 34.8, 68 38.6, 77.8 38.6 C 87.6 38.6, 91.5 34.8, 102 34.8"
          stroke="url(#ofw-cfd-stream)"
          strokeWidth="1.25"
          strokeLinecap="round"
        />
        <path
          d="M54 32.5 C 64.5 32.5, 68.5 36.6, 77.8 36.6 C 87.1 36.6, 91 32.5, 102 32.5"
          stroke="url(#ofw-cfd-stream)"
          strokeWidth="1.25"
          strokeLinecap="round"
        />
        <path
          d="M54 30.2 C 62 30.2, 66 31.8, 70 33.8"
          stroke="url(#ofw-cfd-stream)"
          strokeWidth="1.15"
          strokeLinecap="round"
          opacity="0.7"
        />
        <path
          d="M85.5 33.8 C 89.5 31.8, 93.5 30.2, 102 30.2"
          stroke="url(#ofw-cfd-stream)"
          strokeWidth="1.15"
          strokeLinecap="round"
          opacity="0.7"
        />

        {/* Simbolo Nabla OpenFOAM in blu cobalto */}
        <path
          d="M70.5 21.2 H 85.1 L 77.8 34.2 Z"
          stroke="#1d4ed8"
          strokeWidth="2.4"
          strokeLinejoin="round"
          fill="none"
        />
      </g>

      {/* Brevi code delle streamlines in uscita a destra del monitor */}
      <g stroke="#1d4ed8" strokeWidth="1.2" strokeLinecap="round">
        <line x1="103.5" y1="18.5" x2="107.5" y2="18.5" />
        <line x1="103.5" y1="20.8" x2="107.5" y2="20.8" />
        <line x1="103.5" y1="30.2" x2="107.5" y2="30.2" />
        <line x1="103.5" y1="32.5" x2="107.5" y2="32.5" />
        <line x1="103.5" y1="34.8" x2="107.5" y2="34.8" />
      </g>
    </svg>
  )
}
