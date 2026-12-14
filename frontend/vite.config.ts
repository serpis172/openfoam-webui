/// <reference types="vitest" />
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'

import pkg from './package.json'

export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  base: '/',
  build: {
    outDir: 'dist',
    assetsDir: 'assets',
    rollupOptions: {
      output: {
        // vite 8 (rolldown) accetta solo una funzione: i chunk restano gli
        // stessi di prima (three, react-three, charts)
        manualChunks: (id: string) => {
          if (!id.includes('node_modules')) return undefined
          if (id.includes('node_modules/three/')) return 'three'
          if (id.includes('@react-three/')) return 'react-three'
          if (id.includes('/echarts')) return 'charts'
          return undefined
        },
      },
    },
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
    proxy: {
      // ws: true serve alla WebSocket degli eventi live (/api/jobs/case/<id>/ws)
      '/api': {
        target: 'http://localhost:8000',
        changeOrigin: true,
        ws: true,
      },
    },
  },
  preview: {
    host: '0.0.0.0',
    port: 4173,
    proxy: { '/api': { target: 'http://localhost:8000', changeOrigin: true, ws: true } },
  },
  test: {
    exclude: ['e2e/**', 'node_modules/**'],
    // `npm run test:coverage`: report testuale in CI e lcov per gli editor
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
      include: ['src/**/*.{ts,tsx}'],
      // src/types/ contiene solo type e interface: non c'è codice da eseguire,
      // quindi confrontarlo in percentuale non ha senso.
      exclude: ['src/types/**'],
      // Soglie: valori misurati il 2026-12-14 meno circa un punto e mezzo
      // (statements 91,3 / branches 82,3 / functions 89,7 / lines 92,8).
      // Servono a impedire che la copertura scenda senza che nessuno lo
      // veda: prima non c'era nessun limite e il numero calava in silenzio.
      thresholds: {
        statements: 89,
        branches: 80,
        functions: 88,
        lines: 91,
      },
    },
  },
})