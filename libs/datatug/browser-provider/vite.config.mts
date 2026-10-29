/// <reference types='vitest' />
import { join } from 'node:path';
import { defineConfig } from 'vitest/config';

const dirname = new URL('.', import.meta.url).pathname;
const rootPath = process.cwd();
const coverageDir = join(
  dirname,
  Array(dirname.replace(rootPath, '').split('/').filter(Boolean).length)
    .fill('..')
    .join('/'),
  'coverage',
  dirname.replace(rootPath, ''),
);

export default defineConfig({
  root: dirname,
  resolve: { tsconfigPaths: true },
  test: {
    name: 'datatug-browser-provider',
    watch: false,
    globals: true,
    environment: 'node',
    include: ['src/**/*.spec.ts'],
    reporters: ['default'],
    coverage: {
      enabled: true,
      reportsDirectory: coverageDir,
      provider: 'v8',
      reporter: ['text', 'json', 'json-summary', 'html', 'lcov'],
      all: true,
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.spec.ts', 'src/**/index.ts'],
    },
  },
});
