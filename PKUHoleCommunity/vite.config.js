import { defineConfig } from 'vite';
import { splitVendorChunkPlugin } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { version } from './package.json';

process.env.REACT_APP_VERSION = version;
const buildId = new Date().toISOString();

export default defineConfig({
  plugins: [
    react(),
    splitVendorChunkPlugin(),
    {
      name: 'melboard-build-version',
      generateBundle() {
        this.emitFile({
          type: 'asset',
          fileName: 'version.json',
          source: JSON.stringify({ buildId }),
        });
      },
    },
    VitePWA({
      registerType: 'autoUpdate',
      strategies: 'injectManifest',
      filename: 'service-worker.js',
      injectManifest: {
        globIgnores: ['**/version.json'],
      },
      manifest: {
        short_name: '墨大树洞',
        name: '墨大树洞',
        icons: [
          {
            src: 'static/favicon/melboard-v3-256.png',
            sizes: '256x256',
            type: 'image/png',
          },
          {
            src: 'static/favicon/melboard-v3-192.png',
            sizes: '192x192',
            type: 'image/png',
          },
          {
            src: 'static/favicon/melboard-v3-512.png',
            sizes: '512x512',
            type: 'image/png',
          },
          {
            src: 'static/favicon/melboard-v3-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
        start_url: '.',
        display: 'standalone',
        theme_color: '#333333',
        background_color: '#333333',
      },
    }),
  ],
  define: {
    __APP_BUILD_ID__: JSON.stringify(buildId),
  },
  envPrefix: ['VITE_', 'REACT_APP_'],
  build: {
    outDir: 'build',
  },
});
