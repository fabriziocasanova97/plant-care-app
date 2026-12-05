import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  base: '/plant-care-app/',
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'Plant Pal',
        short_name: 'Plant Pal',
        description: 'Watering reminders and plant care from NC State Extension',
        theme_color: '#eef1e7',
        background_color: '#eef1e7',
        display: 'standalone',
        start_url: '/plant-care-app/',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
        ],
      },
      // push-sw.js adds the reminder notifications (see src/reminders.ts).
      workbox: { maximumFileSizeToCacheInBytes: 6 * 1024 * 1024, importScripts: ['push-sw.js'] },
      // Lets the service worker (and so reminders) be tested with the dev server.
      devOptions: { enabled: true },
    }),
  ],
})
