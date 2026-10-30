import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vitest/config';
import { createBaseViteConfig } from '../../vite.config.base';
const base = createBaseViteConfig({
  dirname: import.meta.dirname,
  name: 'querydock-app',
});
const root = resolve(import.meta.dirname, '../..');
const paths = JSON.parse(
  readFileSync(resolve(root, 'tsconfig.base.json'), 'utf8'),
).compilerOptions.paths as Record<string, string[]>;
const aliases = Object.entries(paths).map(([find, targets]) => ({
  find: new RegExp('^' + find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$'),
  replacement: resolve(root, targets[0]),
}));
export default defineConfig({
  ...base,
  resolve: { ...base.resolve, alias: aliases },
  test: { ...base.test, coverage: { ...base.test?.coverage, enabled: false } },
});
