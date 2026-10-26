import { defineConfig } from 'vitest/config';
export default defineConfig({
  root: import.meta.dirname,
  cacheDir: '../../node_modules/.vite/libs/querydock',
  test: {
    name: 'querydock',
    watch: false,
    environment: 'node',
    include: ['src/**/*.spec.ts'],
    coverage: {
      provider: 'v8',
      reportsDirectory: '../../coverage/libs/querydock',
      include: ['src/lib/**/*.ts'],
      exclude: ['src/**/*.spec.ts'],
      reporter: ['text', 'lcov'],
    },
  },
});
