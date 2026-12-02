import { resolve } from 'node:path';
import { defineConfig } from 'vite';

// Zwei Einstiegsseiten: Elternansicht (/) und Admin (/admin/).
// base './' sorgt dafür, dass die Seiten unter jeder Adresse funktionieren
// (z. B. https://bolten-hub.github.io/tdot-anmeldung/ oder später eine eigene Subdomain).
export default defineConfig({
  base: './',
  build: {
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      input: {
        eltern: resolve(import.meta.dirname, 'index.html'),
        admin: resolve(import.meta.dirname, 'admin/index.html'),
      },
    },
  },
});
