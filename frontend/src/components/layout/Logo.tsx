import { useId } from 'react'

/** Logo: server rack, monitor con streamlines CFD e simbolo Nabla. */
export function Logo({ className = 'w-20 h-11' }: { className?: string }) {
  const uid = useId().replace(/:/g, '')
  const inletId = `ofw-inlet-${uid}`
  const streamId = `ofw-stream-${uid}`
  const clipId = `ofw-clip-${uid}`

  const topStreamlines = [
    'M54 16.5 C 64 16.5, 68 14.0, 77.8 14.0 C 87.6 14.0, 91.5 16.5, 102 16.5',
    'M54 18.2 C 64.5 18.2, 68.5 15.3, 77.8 15.3 C 87.1 15.3, 91 18.2, 102 18.2',
    'M54 19.9 C 65 19.9, 69 16.7, 77.8 16.7 C 86.6 16.7, 90.5 19.9, 102 19.9',
    'M54 21.6 C 65.5 21.6, 69.5 18.2, 77.8 18.2 C 86.1 18.2, 90 21.6, 102 21.6',
    'M54 23.3 C 64.5 23.3, 68.5 19.8, 71.2 21.2',
    'M54 25.0 C 63.5 25.0, 67.2 23.8, 69.5 25.2',
  ]

  const bottomStreamlines = [
    'M54 27.2 C 62 27.2, 65.8 29.0, 71.8 34.8',
    'M54 29.0 C 62.5 29.0, 66.5 31.4, 74.2 37.8',
    'M54 30.8 C 63.5 30.8, 67.5 35.8, 77.8 39.2 C 88 35.8, 92 30.8, 102 30.8',
    'M54 32.6 C 64 32.6, 68 37.6, 77.8 40.5 C 87.6 37.6, 91.5 32.6, 102 32.6',
    'M54 34.4 C 64.5 34.4, 68.5 39.1, 77.8 41.3 C 87.1 39.1, 91 34.4, 102 34.4',
    'M54 36.2 C 65 36.2, 68.8 40.2, 77.8 41.6 C 86.8 40.2, 90.5 36.2, 102 36.2',
  ]

  const wakeStreamlines = [
    'M85.2 21.6 C 90 20.5, 95 21.6, 102 21.6',
    'M86.5 24.4 C 91.5 23.0, 94.5 26.8, 91.2 29.2 C 89.2 30.5, 87.8 28.4, 89.5 26.8',
    'M91.5 25.2 C 95.5 25.2, 98 23.8, 102 23.8',
    'M88.5 27.6 C 93.5 27.6, 97 26.2, 102 26.2',
    'M86.8 29.2 C 92.5 29.2, 96.5 28.8, 102 28.8',
  ]

  return (
    <svg
      viewBox="0 0 110 62"
      role="img"
      aria-label="OpenFOAM Web UI"
      className={className}
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <defs>
        <linearGradient id={inletId} x1="34" y1="30" x2="54" y2="30" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#06b6d4" />
          <stop offset="100%" stopColor="#1d4ed8" />
        </linearGradient>

        <linearGradient id={streamId} x1="54" y1="27" x2="102" y2="27" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#1d4ed8" />
          <stop offset="18%" stopColor="#06b6d4" />
          <stop offset="35%" stopColor="#22c55e" />
          <stop offset="48%" stopColor="#eab308" />
          <stop offset="56%" stopColor="#ef4444" />
          <stop offset="72%" stopColor="#eab308" />
          <stop offset="86%" stopColor="#06b6d4" />
          <stop offset="100%" stopColor="#1d4ed8" />
        </linearGradient>

        <clipPath id={clipId}>
          <rect x="54.5" y="13.5" width="46.5" height="27.5" rx="1.2" />
        </clipPath>
      </defs>

      {/* Server Rack a sinistra (3 unità) */}
      <g stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round">
        <rect x="6" y="18" width="28" height="8" rx="2" />
        <rect x="6" y="27.5" width="28" height="8" rx="2" />
        <rect x="6" y="37" width="28" height="8" rx="2" />
        <path d="M9 45 V46.8 H31 V45" strokeWidth="1.6" />
      </g>

      <g stroke="currentColor" strokeWidth="1.6">
        <line x1="9" y1="26" x2="9" y2="27.5" />
        <line x1="31" y1="26" x2="31" y2="27.5" />
        <line x1="9" y1="35.5" x2="9" y2="37" />
        <line x1="31" y1="35.5" x2="31" y2="37" />
      </g>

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

      {/* Flussi ciano-blu in ingresso */}
      <g stroke={`url(#${inletId})`} strokeWidth="1.35" strokeLinecap="round">
        <path d="M34 22 C 41 22, 43 18.5, 52 18.5" />
        <path d="M34 22 C 41 22, 43 23.5, 52 23.5" />
        <path d="M34 31.5 C 41 31.5, 43 20.5, 52 20.5" />
        <path d="M34 31.5 C 41 31.5, 44 27.5, 52 27.5" />
        <path d="M34 31.5 H 52" />
        <path d="M34 41 C 41 41, 43 34.5, 52 34.5" />
      </g>

      {/* Monitor stilizzato (senza uscite a destra) */}
      <rect x="52" y="10.5" width="51.5" height="36.5" rx="3.2" stroke="currentColor" strokeWidth="2.1" />
      <rect x="54.5" y="13.5" width="46.5" height="27.5" rx="1.2" stroke="currentColor" strokeWidth="1.3" />
      <line x1="52" y1="43" x2="103.5" y2="43" stroke="currentColor" strokeWidth="1.6" />
      <path
        d="M72.5 47 C 72.5 51.5, 71.5 53, 67.5 54.5 V55.5 H88 V54.5 C 84 53, 83 51.5, 83 47"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinejoin="round"
        strokeLinecap="round"
      />

      {/* Streamlines CFD dense e simbolo Nabla blu */}
      <g clipPath={`url(#${clipId})`}>
        <g stroke={`url(#${streamId})`} strokeWidth="0.95" strokeLinecap="round">
          {topStreamlines.map((d, i) => (
            <path key={`top-${i}`} d={d} />
          ))}
          {bottomStreamlines.map((d, i) => (
            <path key={`bot-${i}`} d={d} />
          ))}
          {wakeStreamlines.map((d, i) => (
            <path key={`wake-${i}`} d={d} opacity="0.9" />
          ))}
        </g>

        <path
          d="M70.2 21.6 H 85.4 L 77.8 34.6 Z"
          stroke="#1d4ed8"
          strokeWidth="2.5"
          strokeLinejoin="round"
        />
      </g>
    </svg>
  )
}
