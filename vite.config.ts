/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

const BRAND_BG = '#0b0a12' // --bg (dark, the default theme) from src/styles/tokens.css

// Relative base so the same build runs from file://, Capacitor, a sub-path, or the preview host.
export default defineConfig({
  base: './',
  plugins: [
    react(),
    VitePWA({
      // The service worker is registered by registerServiceWorker() in src/lib/platform.ts, which
      // skips Capacitor (pointless there, and it could serve stale files) and sandboxed iframes.
      injectRegister: false,
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'Igloo Eats',
        short_name: 'Igloo Eats',
        description:
          'Your recipe box: save recipes from any link or post, plan the week, build the shopping list and cook step by step.',
        lang: 'en',
        dir: 'ltr',
        display: 'standalone',
        start_url: './',
        scope: './',
        theme_color: BRAND_BG,
        background_color: BRAND_BG,
        categories: ['food', 'lifestyle'],
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
        // Puts the installed PWA in Android's share sheet. Shares open ./?title=&text=&url=,
        // which platform.onSharedContent() reads once and then strips from the address.
        share_target: {
          action: './',
          method: 'GET',
          params: { title: 'title', text: 'text', url: 'url' },
        },
      },
      workbox: {
        // App shell, bundled cover art and the Latin subsets of the two UI fonts. (Icons from
        // public/ are added via includeAssets and the manifest.)
        globPatterns: ['**/*.{js,css,html}', 'assets/**/*.{svg,png,webp,avif,jpg,jpeg}', 'assets/**/*-latin-*.woff2'],
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        navigateFallback: 'index.html',
        cleanupOutdatedCaches: true,
        runtimeCaching: [
          {
            // Any other font subsets (Cyrillic, Vietnamese...) are cached the first time they're used.
            urlPattern: ({ request }) => request.destination === 'font',
            handler: 'CacheFirst',
            options: {
              cacheName: 'mise-fonts',
              expiration: { maxEntries: 30, maxAgeSeconds: 60 * 60 * 24 * 365 },
            },
          },
        ],
      },
    }),
  ],
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.ts'],
  },
})
