import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  base: '/',
  server: {
    proxy: {
      '/api/upload-freeimage': {
        target: 'https://freeimage.host',
        changeOrigin: true,
        rewrite: () => '/api/1/upload'
      },
      '/api/upload-catbox': {
        target: 'https://catbox.moe',
        changeOrigin: true,
        rewrite: () => '/user/api.php'
      },
      '/api/shorten-link4m': {
        target: 'https://link4m.co',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/shorten-link4m/, '/api-shorten/v2')
      },
      '/api/steam-store': {
        target: 'https://store.steampowered.com',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/steam-store/, '')
      }
    }
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/react/') || id.includes('node_modules/react-dom/') || id.includes('node_modules/react-router-dom/')) {
            return 'vendor-react';
          }
          if (id.includes('node_modules/firebase/')) {
            return 'vendor-firebase';
          }
          if (id.includes('node_modules/lucide-react/')) {
            return 'vendor-icons';
          }
        }
      }
    },
    chunkSizeWarningLimit: 1000
  }
})
