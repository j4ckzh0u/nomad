import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://127.0.0.1:8080',
    },
  },
  build: {
    outDir: '../internal/web/dist',
    emptyOutDir: true,
    // The core vendor chunk (react + antd + rc-*) is intentionally single
    // (~1.1M raw / ~350K gzip); finer splits cause circular-init failures.
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      output: {
        // Only isolate truly independent, lazily-loaded vendor code (xterm).
        // react/antd/rc-* must share one chunk: any finer manual split
        // creates cross-chunk circular initialization at runtime
        // (undefined theme token / createContext).
        manualChunks(id) {
          if (id.includes('node_modules') && id.includes('@xterm')) return 'vendor-xterm'
          return undefined
        },
      },
    },
  },
})
