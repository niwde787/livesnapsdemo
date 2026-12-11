import path from 'path';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite'; // CRITICAL: Mandatory for Tailwind CSS v4 support
import { readFileSync } from 'fs';

// The version shown in the app footer comes from metadata.json at build time. HLT-13
const APP_VERSION = (() => {
  try { return JSON.parse(readFileSync('./metadata.json', 'utf8')).name || 'LiveSnaps'; } catch { return 'LiveSnaps'; }
})();

export default defineConfig(({ mode }) => {
    const env = loadEnv(mode, '.', '');
    
    return {
      base: './',
      define: {
        __APP_VERSION__: JSON.stringify(APP_VERSION),
      },
      server: {
        port: 3000,
        host: '0.0.0.0',
      },
      plugins: [
        react(),
        tailwindcss()
      ],
      resolve: {
        alias: {
          '@': path.resolve(__dirname, '.'),
        }
      }
    };
});
