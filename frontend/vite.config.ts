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
    rolldownOptions: {
      output: {
        // Vite 8 usa Rolldown: gruppi espliciti per i pacchetti pesanti e
        // `maxSize` li spezza sotto i 500 kB. Prima restavano un chunk
        // react-three da 946 kB (three + fiber + drei) e uno charts da 542 kB.
        codeSplitting: {
          groups: [
            { name: 'three', test: /node_modules[\\/]three[\\/]/, maxSize: 450_000 },
            { name: 'react-three', test: /node_modules[\\/]@react-three[\\/]/ },
            { name: 'charts', test: /node_modules[\\/](echarts|echarts-for-react|zrender)[\\/]/, maxSize: 480_000 },
          ],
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
      // Soglie: valori misurati il 2026-12-18 (statements 93,48 /
      // branches 84,54 / functions 94,74 / lines 94,54) meno circa un punto
      // e mezzo. Servono a impedire che la copertura scenda senza che
      // nessuno lo veda: prima non c'era nessun limite e il numero calava in
      // silenzio. Le soglie precedenti (96/87/96/97) erano tarate su un
      // sottoinsieme di file e facevano fallire la CI.
      thresholds: {
        statements: 92,
        branches: 83,
        functions: 93,
        lines: 93,
      },
    },
  },
})