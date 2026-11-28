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
        // Nessun manualChunks: con un nome forzato il chunk resta legato
        // all'entry anche quando il componente che lo usa e' lazy (three,
        // @react-three ed ECharts finivano nel caricamento iniziale).
        // Lasciando fare a Rollup, ogni libreria pesante finisce nel chunk
        // dell'import dinamico che la usa.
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