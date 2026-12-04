import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// In dev, the Spring Boot backend runs on :8090 and Vite proxies /api to it.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': { target: 'http://localhost:8090', changeOrigin: true },
    },
  },
})
