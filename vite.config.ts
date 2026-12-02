import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig(({ mode }) => {
  // Load .env and .env.local (populated by `neon deploy` / `neon env pull`)
  // Expose ONLY safe public endpoints to the browser bundle — never secrets!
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
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['logo-hone.png', 'logo-hone-icon.png'],
        manifest: {
          name: 'H One POS — Cafe & Resto',
          short_name: 'H One POS',
          description: 'Multi-Tenant Offline-First Cloud POS untuk Cafe & Resto (Mobile, Tablet, Desktop)',
          theme_color: '#2B1D14',
          background_color: '#F7F3EC',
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
