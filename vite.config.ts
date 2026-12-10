import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

// Static, local-first build: no backend. The simulation runs in a module Web Worker.
// `npm run serve` builds and serves it on the LAN for phones and TVs, with offline caching.
export default defineConfig({
  plugins: [
    react(),
    // Offline play once installed: the production build ships a service worker that precaches every
    // built file (the three.js bundle, the simulation worker, preset images, icons) and serves them
    // cache-first, updating in the background when a new build is deployed. The manifest is the
    // static public/manifest.webmanifest, so the page is installable from the dev server as well.
    VitePWA({
      registerType: 'autoUpdate',
      manifest: false,
      workbox: {
        globPatterns: ['**/*.{js,css,html,jpg,png,svg,webmanifest,woff2}'],
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        navigateFallback: 'index.html',
      },
    }),
  ],
  base: './',
  worker: { format: 'es' },
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
  test: { environment: 'node', include: ['tests/**/*.test.ts'], testTimeout: 60000 },
});
