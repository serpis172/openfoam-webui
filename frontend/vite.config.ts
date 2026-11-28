import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'

export default defineConfig({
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
        // three e react-three sono importati staticamente dal viewport:
        // chunk separati per la cache. ECharts invece NON va forzato qui:
        // un manualChunk lo lega all'entry anche quando il componente e'
        // lazy, e il grafico tornerebbe nel caricamento iniziale. Lo lascia
        // dividere a Rollup, che lo isola nel chunk dell'import dinamico.
        manualChunks(id: string) {
          if (!id.includes('node_modules')) return
          if (id.includes('node_modules/@react-three/')) return 'react-three'
          if (id.includes('node_modules/three/')) return 'three'
        },
      },
    },
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:8000',
        changeOrigin: true,
      },
      '/ws': {
        target: 'ws://localhost:8000',
        ws: true,
      },
    },
  },
})