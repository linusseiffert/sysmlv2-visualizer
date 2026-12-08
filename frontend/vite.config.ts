import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

// monaco-editor's package "exports" map does not expose its ESM deep files (CSS, contributions),
// so resolve them directly from the package folder.
const monacoEsm = fileURLToPath(new URL('../node_modules/monaco-editor/esm/', import.meta.url));

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: [{ find: /^monaco-editor\/esm\/(.*)$/, replacement: `${monacoEsm}$1` }],
  },
  server: {
    port: 5173,
    proxy: { '/api': 'http://localhost:8080' },
  },
  build: { outDir: 'dist', chunkSizeWarningLimit: 6000 },
});
