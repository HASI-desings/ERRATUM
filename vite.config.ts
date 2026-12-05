import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

const PRECACHED_FACES = /^vendor\/fonts\/(arimo|tinos|cousine|carlito|caladea|gelasio)-/;

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      registerType: 'autoUpdate',
      injectRegister: false,
      manifestFilename: 'manifest.webmanifest',
      includeAssets: ['favicon.svg', 'icons/*.png'],
      injectManifest: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2,woff,mjs,webmanifest}', 'vendor/pdfjs/standard_fonts/*'],
        globIgnores: ['vendor/tesseract/**', 'vendor/pdfjs/cmaps/**', 'assets/*.woff'],
        // Precache only the metric-compatible replacement faces; other faces are cached on first use.
        manifestTransforms: [
          async (entries) => ({
            manifest: entries.filter((e) => !e.url.startsWith('vendor/fonts/') || PRECACHED_FACES.test(e.url)),
            warnings: [],
          }),
        ],
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
        rollupFormat: 'iife',
      },
      manifest: {
        id: '/',
        name: 'Erratum — PDF text editor',
        short_name: 'Erratum',
        description: 'Find, replace and edit the text inside PDFs, privately, on your device.',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        display_override: ['window-controls-overlay', 'standalone'],
        orientation: 'any',
        background_color: '#F4F0E8',
        theme_color: '#F4F0E8',
        categories: ['productivity', 'utilities'],
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: '/favicon.svg', sizes: 'any', type: 'image/svg+xml' },
        ],
        share_target: {
          action: '/share-target',
          method: 'POST',
          enctype: 'multipart/form-data',
          params: { title: 'title', text: 'text', files: [{ name: 'file', accept: ['application/pdf', '.pdf'] }] },
        },
        file_handlers: [{ action: '/', accept: { 'application/pdf': ['.pdf'] } }],
      },
      devOptions: { enabled: false },
    }),
  ],
  worker: { format: 'es' },
  build: { target: 'es2022', sourcemap: false, chunkSizeWarningLimit: 2000 },
});
