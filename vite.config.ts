import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  server: { open: false, port: 5173 },
  // three.js alone is ~560 kB minified (~145 kB gzip); budget is 400 kB gzip (SPEC 8.3)
  build: { target: 'es2022', chunkSizeWarningLimit: 800 },
});
