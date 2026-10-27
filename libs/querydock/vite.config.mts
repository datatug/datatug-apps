import { defineConfig } from 'vitest/config';
export default defineConfig({
  root: import.meta.dirname,
  cacheDir: '../../node_modules/.vite/libs/querydock',
  test: {
    name: 'querydock',
    watch: false,
    environment: 'node',
    // Native WASM engines compile and allocate private databases in these files.
    // Run files serially so separate engine suites do not compete for the same
    // small CI runner's CPU and memory while their test deadlines are running.
    fileParallelism: false,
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
