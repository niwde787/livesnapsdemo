import path from 'path';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite'; // CRITICAL: Mandatory for Tailwind CSS v4 support

export default defineConfig(({ mode }) => {
    const env = loadEnv(mode, '.', '');
    
    return {
      base: './',
      server: {
        port: 3000,
        host: '0.0.0.0',
      },
      plugins: [
        react(),
        tailwindcss(),
        {
          name: 'remove-crossorigin',
          transformIndexHtml(html) {
            // Only replace crossorigin on script and link tags that point to our own assets
            return html.replace(/<script type="module" crossorigin src=/g, '<script type="module" crossorigin="use-credentials" src=')
                       .replace(/<link rel="stylesheet" crossorigin href=/g, '<link rel="stylesheet" crossorigin="use-credentials" href=');
          }
        }
      ],
      define: {
        'process.env.API_KEY': JSON.stringify("") // Removed to prevent client-side injection
      },
      resolve: {
        alias: {
          '@': path.resolve(__dirname, '.'),
        }
      }
    };
});
