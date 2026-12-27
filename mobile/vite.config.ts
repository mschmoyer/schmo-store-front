import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/** Where the browser preview finds the API. The app on a phone calls `VITE_API_ORIGIN` directly. */
const SERVER = process.env.REBELSHOPS_SERVER ?? 'http://localhost:3000';
const proxy = Object.fromEntries(['/api', '/demo', '/store'].map((path) => [path, { target: SERVER, changeOrigin: false }]));

export default defineConfig({
  plugins: [react()],
  // Capacitor serves the bundle from its own origin's root.
  base: './',
  build: { target: 'safari15', outDir: 'dist', emptyOutDir: true },
  server: {
    port: 5199, strictPort: true, proxy,
    // The app and the system sign-in sheet share the generated brand assets.
    fs: { allow: ['.', fileURLToPath(new URL('../public/brand', import.meta.url))] },
  },
  preview: { port: 5199, strictPort: true, proxy },
});
