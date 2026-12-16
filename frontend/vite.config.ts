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
      // Soglie: valori misurati il 2026-12-16 meno circa un punto e mezzo
      // (statements 97,5 / branches 88,5 / functions 97,5 / lines 98,3).
      // Servono a impedire che la copertura scenda senza che nessuno lo
      // veda: prima non c'era nessun limite e il numero calava in silenzio.
      thresholds: {
        statements: 96,
        branches: 87,
        functions: 96,
        lines: 97,
      },
    },
  },
})