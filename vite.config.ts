import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const branchId = process.env.NEON_BRANCH_ID || env.NEON_BRANCH_ID || '';
  const hostSuffix = process.env.NEON_FUNCTION_HOST_SUFFIX || env.NEON_FUNCTION_HOST_SUFFIX || '';
  const derivedApiUrl =
    process.env.VITE_NEON_API_URL ||
    env.VITE_NEON_API_URL ||
    (branchId && hostSuffix ? `https://${branchId}-posapi${hostSuffix}` : '');
  const realtimeUrl =
    process.env.VITE_NEON_REALTIME_URL ||
    env.VITE_NEON_REALTIME_URL ||
    process.env.NEON_REALTIME_URL ||
    env.NEON_REALTIME_URL ||
    '';

  return {
    define: {
      'import.meta.env.VITE_NEON_API_URL': JSON.stringify(derivedApiUrl),
      'import.meta.env.VITE_NEON_REALTIME_URL': JSON.stringify(realtimeUrl),
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks: {
            'react-vendor': ['react', 'react-dom', 'react-router-dom', 'zustand'],
            'charts-vendor': ['recharts'],
            'dexie-vendor': ['dexie', 'dexie-react-hooks'],
            'neon-vendor': ['@neon/realtime', '@neon/realtime-react'],
            'icons-vendor': ['lucide-react'],
          },
        },
      },
    },
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['logo-hone.png', 'logo-hone-icon.png'],
        manifest: {
          name: 'H One POS — Sistem Kasir HORECA',
          short_name: 'H One POS',
          description: 'Multi-Outlet Offline-First Cloud POS untuk Hotel, Restoran, dan Kafe Indonesia',
          theme_color: '#F7FFFD',
          background_color: '#F7FFFD',
          display: 'standalone',
          orientation: 'any',
          icons: [
            {
              src: 'logo-hone-icon.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any maskable',
            },
          ],
        },
        workbox: {
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
        },
      }),
    ],
    server: {
      port: 5173,
      host: true,
    },
  };
});
