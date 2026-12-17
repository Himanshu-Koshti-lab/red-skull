import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// In dev, the Spring Boot backend runs on :8090 and Vite proxies /api to it.
// Point it elsewhere with API_TARGET, e.g. API_TARGET=http://localhost:8091 for the kind deployment.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': { target: process.env.API_TARGET ?? 'http://localhost:8090', changeOrigin: true },
      // Sign in with Heimdall: the start and the callback are server routes, not React ones.
      '/oauth2': { target: process.env.API_TARGET ?? 'http://localhost:8090' },
      '/login/oauth2': { target: process.env.API_TARGET ?? 'http://localhost:8090' },
    },
  },
})
