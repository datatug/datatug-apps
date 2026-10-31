/// <reference types='vitest' />
import { defineConfig } from 'vitest/config';
import { createDatatugMainViteConfig } from './vite.config.mts';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// The `test-isolated` target: the spec files that mock modules, each in a module graph of its own.
export default defineConfig(() => {
  const config = createDatatugMainViteConfig(true, 'mocking-only');
  if (process.env['CI'] !== 'true') return config;
  const diagnostics = createRequire(import.meta.url)(resolve(import.meta.dirname, '../../../tools/testing/isolated-heap-diagnostics.cjs'));
  const previousSetup = config.test?.setupFiles ?? [];
  const previousReporters = config.test?.reporters ?? ['default'];
  return {
    ...config,
    plugins: [...diagnostics.startupPlugins(), ...(config.plugins ?? [])],
    test: {
      ...config.test,
      logHeapUsage: true,
      execArgv: [...(config.test?.execArgv ?? []), '--require', resolve(import.meta.dirname, '../../../tools/testing/isolated-heap-worker.cjs')],
      setupFiles: [resolve(import.meta.dirname, '../../../tools/testing/isolated-heap-setup.mjs'), ...(Array.isArray(previousSetup) ? previousSetup : [previousSetup])],
      reporters: [
        ...(Array.isArray(previousReporters) ? previousReporters : [previousReporters]),
        diagnostics.reporter(config.test?.include ?? [], import.meta.dirname),
      ],
    },
  };
});
