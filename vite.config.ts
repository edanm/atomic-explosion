import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// Everything (fonts, worker, three.js) is inlined, so dist/index.html can be
// opened by double-clicking it, with no server.
export default defineConfig({
  base: './',
  plugins: [viteSingleFile()],
  server: { port: 5188 },
  build: { chunkSizeWarningLimit: 4000 },
});
