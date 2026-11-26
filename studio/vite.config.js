import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The backend (python run.py) serves the built app from dist/ at /.
// In `npm run dev` the API and analysed videos are proxied to it.
const BACKEND = process.env.ELITE159_BACKEND || 'http://127.0.0.1:8000';

export default defineConfig({
  base: './',
  plugins: [react()],
  server: {
    proxy: {
      '/api': BACKEND,
      '/media': BACKEND,
    },
    watch: {
      ignored: ['**/dist/**', '**/release/**'],
    },
  },
});
