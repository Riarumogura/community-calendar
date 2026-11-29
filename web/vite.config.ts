import { defineConfig } from 'vitest/config';
import solid from 'vite-plugin-solid';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  base: '/community-calendar/',
  build: {
    rollupOptions: {
      input: {
        main: 'index.html',
        spike: 'spike/index.html',
      },
    },
  },
  plugins: [
    solid(),
    VitePWA({
      registerType: 'autoUpdate',
      workbox: { navigateFallbackDenylist: [/\/spike\//] },
      manifest: {
        name: 'コミュニティカレンダー',
        short_name: 'カレンダー',
        display: 'standalone',
        start_url: '/community-calendar/',
        scope: '/community-calendar/',
        lang: 'ja',
        theme_color: '#e5484d',
        background_color: '#ffffff',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
        ],
      },
    }),
  ],
  test: {
    environment: 'jsdom',
    globals: true,
    env: {
      VITE_GOOGLE_CLIENT_ID: 'test-client-id',
      VITE_RELAY_URL: 'https://relay.example.test',
      VITE_APP_URL: 'https://app.example.test',
    },
  },
});
