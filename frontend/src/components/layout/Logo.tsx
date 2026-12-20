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
        <linearGradient id="ofw-logo-gradient" x1="26" y1="12" x2="48" y2="32" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#38bdf8" />
          <stop offset="0.5" stopColor="#22c55e" />
          <stop offset="1" stopColor="#f59e0b" />
        </linearGradient>
      </defs>

      {/* Streamlines che colpiscono lo schermo da sinistra */}
      <g stroke="#38bdf8" strokeWidth="1.6" strokeLinecap="round" opacity="0.9">
        <path d="M2 13 C 8 13, 9 17, 15 17" />
        <path d="M1 22 C 8 22, 9 22, 15 22" />
        <path d="M2 31 C 8 31, 9 27, 15 27" />
      </g>
      <g fill="#38bdf8">
        <path d="M14 17 l-3.2 -2 v4 z" />
        <path d="M14 22 l-3.2 -2 v4 z" />
        <path d="M14 27 l-3.2 -2 v4 z" />
      </g>

      {/* Monitor: bordo rettangolare, base e piede */}
      <rect x="15" y="5" width="44" height="31" rx="4" stroke="currentColor" strokeWidth="2.6" />
      <rect x="18.5" y="8.5" width="37" height="24" rx="2" fill="currentColor" opacity="0.08" />
      <path d="M30 36 L 28 42 L 46 42 L 44 36" stroke="currentColor" strokeWidth="2.4" strokeLinejoin="round" />
      <path d="M23 42.5 H 51" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />

      {/* Simbolo gradiente (nabla) con gradiente di colore CFD */}
      <path
        d="M29 13 H 45 L 37 30 Z"
        stroke="url(#ofw-logo-gradient)"
        strokeWidth="2.6"
        strokeLinejoin="round"
        fill="url(#ofw-logo-gradient)"
        fillOpacity="0.18"
      />
      <path d="M33.5 17 H 40.5" stroke="url(#ofw-logo-gradient)" strokeWidth="2" strokeLinecap="round" />
    </svg>
  )
}
