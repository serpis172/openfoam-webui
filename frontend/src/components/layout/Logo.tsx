/** Logo: un monitor stilizzato (rettangolo con bordo) che contiene il
 * simbolo gradiente di OpenFOAM, investito da linee di flusso come in una
 * simulazione CFD. SVG inline: nitido a ogni dimensione e dipende dal tema. */
export function Logo({ className = 'w-8 h-7' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 64 48"
      role="img"
      aria-label="OpenFOAM Web UI"
      className={className}
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <defs>
        {/* Gradiente CFD classico (blu -> ciano -> verde -> giallo -> arancio/rosso) */}
        <linearGradient id="ofw-cfd-streamlines" x1="2" y1="24" x2="62" y2="24" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#1d4ed8" />
          <stop offset="28%" stopColor="#06b6d4" />
          <stop offset="52%" stopColor="#22c55e" />
          <stop offset="76%" stopColor="#eab308" />
          <stop offset="100%" stopColor="#ef4444" />
        </linearGradient>

        {/* Gradiente per l'emblema interno */}
        <linearGradient id="ofw-foam-core" x1="24" y1="12" x2="44" y2="34" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#38bdf8" />
          <stop offset="55%" stopColor="#22c55e" />
          <stop offset="100%" stopColor="#f59e0b" />
        </linearGradient>

        {/* Clip per contenere il flusso esterno all'interno dello schermo */}
        <clipPath id="ofw-screen-clip">
          <rect x="15.5" y="6.5" width="41" height="27" rx="2.5" />
        </clipPath>
      </defs>

      {/* Monitor stilizzato (PC) */}
      <rect
        x="13"
        y="4"
        width="46"
        height="32"
        rx="4"
        stroke="currentColor"
        strokeWidth="2.4"
      />
      <rect
        x="15.5"
        y="6.5"
        width="41"
        height="27"
        rx="2.5"
        fill="currentColor"
        fillOpacity="0.06"
      />

      {/* Simulazione CFD esterna con streamlines attorno al logo OpenFOAM */}
      <g clipPath="url(#ofw-screen-clip)">
        {/* Streamlines superiori che deviano attorno all'emblema */}
        <path
          d="M10 13.5 C 21 13.5, 22 8.5, 36 8.5 C 49 8.5, 51 14, 62 14.5"
          stroke="url(#ofw-cfd-streamlines)"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
        <path
          d="M10 17.5 C 20 17.5, 23 11.5, 36 11.5 C 48 11.5, 52 17.5, 62 18"
          stroke="url(#ofw-cfd-streamlines)"
          strokeWidth="1.3"
          strokeLinecap="round"
          opacity="0.85"
        />

        {/* Streamlines inferiori che deviano attorno all'emblema */}
        <path
          d="M10 26.5 C 21 26.5, 22 31.5, 36 31.5 C 49 31.5, 51 26, 62 25.5"
          stroke="url(#ofw-cfd-streamlines)"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
        <path
          d="M10 22.5 C 20 22.5, 23 28.5, 36 28.5 C 48 28.5, 52 22.5, 62 22"
          stroke="url(#ofw-cfd-streamlines)"
          strokeWidth="1.3"
          strokeLinecap="round"
          opacity="0.85"
        />

        {/* Piccola scia vorticosa a valle */}
        <path
          d="M47 18.5 C 51 18.5, 52 20, 55 20"
          stroke="#f59e0b"
          strokeWidth="1.2"
          strokeLinecap="round"
          opacity="0.9"
        />
        <path
          d="M47 21.5 C 51 21.5, 52 20, 55 20"
          stroke="#38bdf8"
          strokeWidth="1.2"
          strokeLinecap="round"
          opacity="0.9"
        />

        {/* Emblema stilizzato ispirato ad OpenFOAM (anello/ingranaggio con apertura a vortice) */}
        <g transform="translate(36 20)">
          <circle
            r="7.4"
            stroke="url(#ofw-foam-core)"
            strokeWidth="2.4"
            strokeDasharray="11 3.5"
            strokeLinecap="round"
          />
          {/* Denti/frecce essenziali */}
          <path
            d="M0 -10.2 V-7.6 M0 7.6 V10.2 M-10.2 0 H-7.6 M7.6 0 H10.2 M-7.2 -7.2 L-5.4 -5.4 M5.4 5.4 L7.2 7.2 M7.2 -7.2 L5.4 -5.4 M-5.4 5.4 L-7.2 7.2"
            stroke="url(#ofw-foam-core)"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
          {/* Nucleo */}
          <circle r="2.3" fill="url(#ofw-foam-core)" />
        </g>
      </g>

      {/* Frecce di ingresso sul bordo sinistro (richiamo al logo precedente) */}
      <g stroke="#38bdf8" strokeWidth="1.5" strokeLinecap="round" opacity="0.9">
        <path d="M2 15.5 H10.5" />
        <path d="M1 20 H10.5" />
        <path d="M2 24.5 H10.5" />
      </g>
      <g fill="#38bdf8">
        <path d="M12.5 15.5 l-2.8 -1.7 v3.4 z" />
        <path d="M12.5 20 l-2.8 -1.7 v3.4 z" />
        <path d="M12.5 24.5 l-2.8 -1.7 v3.4 z" />
      </g>

      {/* Piede e base del monitor */}
      <path
        d="M30.5 36 L 28.8 42 H 43.2 L 41.5 36"
        stroke="currentColor"
        strokeWidth="2.3"
        strokeLinejoin="round"
      />
      <path
        d="M23.5 42.5 H 48.5"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
    </svg>
  )
}
