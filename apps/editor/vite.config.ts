import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { extraLicenses, packs, pdfAssets } from '../../tools/vite-plugins.ts';

export default defineConfig({
  base: './',
  plugins: [react(), packs({ sample: true }), pdfAssets(), extraLicenses()],
  worker: { format: 'es' },
  build: { target: 'es2022', license: { fileName: 'licenses.md' }, chunkSizeWarningLimit: 2000 },
  server: { port: 5181, strictPort: true },
});
