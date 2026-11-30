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
    // Hostname extra ammessi dal dev server, separati da virgola. Serve alle
    // anteprime su host pubblici (proxy/container): senza, Vite risponde
    // "Blocked request. This host is not allowed" e la pagina non si apre.
    // Vuoto = solo localhost, come prima; niente wildcard.
    allowedHosts: process.env.VITE_ALLOWED_HOSTS
      ?.split(',')
      .map(host => host.trim())
      .filter(Boolean),
    proxy: {
      '/api': {
        target: 'http://localhost:8000',
        changeOrigin: true,
        // Il live dei log e' un WebSocket su /api/live/case/{id}: senza ws
        // il proxy rifiuta l'upgrade e la UI resta in polling (il badge
        // "live" non compare mai in sviluppo).
        ws: true,
      },
      '/ws': {
        target: 'ws://localhost:8000',
        ws: true,
      },
    },
  },
})