import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { copyFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';

/** GitHub Pages answers unknown addresses with 404.html. A copy of the app there makes deep links work. */
const deepLinks: Plugin = {
  name: 'deep-links',
  writeBundle: ({ dir }) => copyFileSync(`${dir}/index.html`, `${dir}/404.html`),
};

export default defineConfig(({ mode }) => ({
  // GitHub Pages serves the demo below the repository name.
  base: mode === 'demo' ? '/PromptBuilder/' : '/',
  plugins: [react(), tailwindcss(), ...(mode === 'demo' ? [deepLinks] : [])],
  build: { outDir: mode === 'demo' ? 'dist/demo' : 'dist/client', emptyOutDir: true },
  server: { port: 5173, strictPort: true, proxy: { '/api': 'http://127.0.0.1:8080' } },
}));
