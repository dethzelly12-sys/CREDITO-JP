import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
const path = (p) => fileURLToPath(new URL(p, import.meta.url));
export default defineConfig({
  root: path('../..'),
  plugins: [react()],
  resolve: { alias: [{ find: /^\.{1,2}\/firebase\.js$/, replacement: path('./client.js') }] },
  build: { outDir: 'dist-test', emptyOutDir: true },
});
