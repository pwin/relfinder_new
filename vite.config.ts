/// <reference types="vitest/config" />
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'path'

export default defineConfig({
  plugins: [react()],
  // Relative, so the build runs from any folder on any static host.
  base: './',
  resolve: {
    alias: { '@': resolve(__dirname, 'src') },
  },
  server: { port: 5173 },
  // The local store runs in a module worker, which imports the semops-wasm glue.
  worker: { format: 'es' },
  build: {
    outDir: 'dist',
    sourcemap: true,
    target: 'es2022',
    rollupOptions: {
      output: {
        manualChunks: {
          vendor: ['react', 'react-dom', 'react-dom/client'],
          layout: ['d3-force'],
        },
      },
    },
  },
  optimizeDeps: {
    // Not pre-bundled: the wasm-bindgen glue resolves its .wasm relative to itself, and
    // esbuild's optimiser rewrites that path. The worker instantiates the binary by hand
    // from a `?url` asset instead (see src/sources/store.worker.ts).
    exclude: ['semops-wasm'],
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
})
