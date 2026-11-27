import { createHash } from 'node:crypto';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// The editor is served by MyShelf at the root, next to the addon routes. In development Vite forwards the API to the server (default :7000).
const server = process.env.MYSHELF_URL || 'http://localhost:7000';

// /version.json: an id that changes only when the built code changes (hash of the emitted file names, which
// already carry content hashes). update.ts compares it to reload an open editor after an upgrade.
function version(): Plugin {
  return {
    name: 'myshelf-version',
    apply: 'build',
    generateBundle(_opts, bundle) {
      const id = createHash('sha256').update(Object.keys(bundle).sort().join('|')).digest('hex').slice(0, 12);
      this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ version: id }) });
    },
  };
}

export default defineConfig({
  base: '/',
  plugins: [react(), tailwindcss(), version()],
  server: {
    proxy: { '/api': server, '/covers': server },
  },
  build: { outDir: 'dist', emptyOutDir: true },
});
