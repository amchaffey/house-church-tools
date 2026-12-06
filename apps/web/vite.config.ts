import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { helpPlugin } from './help-build/plugin.ts';

export default defineConfig({
  plugins: [
    helpPlugin(),
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      manifest: {
        name: 'House Church Tools',
        short_name: 'House Church',
        description: 'Tools for our house church',
        theme_color: '#24508F',
        background_color: '#FAFAF9',
        display: 'standalone',
        start_url: '/',
        icons: [{ src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any maskable' }],
      },
      workbox: { navigateFallbackDenylist: [/^\/api\//, /^\/internal\//, /^\/f\//] },
    }),
  ],
  server: {
    port: Number(process.env.WEB_PORT ?? 5173),
    proxy: {
      '/api': `http://localhost:${process.env.API_PORT ?? 3000}`,
      '/internal': `http://localhost:${process.env.API_PORT ?? 3000}`,
      '^/f/': `http://localhost:${process.env.API_PORT ?? 3000}`,
    },
  },
  build: { outDir: 'dist', sourcemap: false },
});
