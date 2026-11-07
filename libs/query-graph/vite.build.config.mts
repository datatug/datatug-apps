import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig({
  root: import.meta.dirname,
  base: './',
  publicDir: false,
  resolve: { tsconfigPaths: true },
  // The worker's lazy SQL dialect imports must also be emitted as ES modules.
  worker: { format: 'es' },
  plugins: [
    {
      name: 'query-graph-package',
      generateBundle() {
        this.emitFile({
          type: 'asset',
          fileName: 'package.json',
          source: readFileSync(
            new URL('./package.json', import.meta.url),
            'utf8',
          ),
        });
      },
    },
  ],
  build: {
    outDir: '../../dist/libs/query-graph',
    emptyOutDir: true,
    lib: {
      entry: Object.fromEntries(
        ['index', 'core', 'browser', 'sender'].map((name) => [
          name,
          resolve(import.meta.dirname, `src/${name}.ts`),
        ]),
      ),
      formats: ['es'],
      fileName: (_format, name) => `${name}.js`,
    },
  },
});
