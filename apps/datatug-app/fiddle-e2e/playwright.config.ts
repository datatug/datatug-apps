import { defineConfig, devices } from '@playwright/test';
if (!process.env['DATATUG_FIDDLE_E2E_ORIGIN'])
  throw new Error('Use datatug-app:e2e-fiddle for owned Worker teardown.');
export default defineConfig({
  testDir: '.',
  testMatch: '*.spec.ts',
  workers: 1,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 20_000 },
  outputDir:
    process.env['DATATUG_FIDDLE_E2E_ARTIFACTS'] ??
    '../../../coverage/apps/datatug-fiddle-e2e/results',
  reporter: [['list']],
  use: {
    ...devices['Desktop Chrome'],
    baseURL: process.env['DATATUG_FIDDLE_E2E_ORIGIN'],
    headless: true,
    acceptDownloads: true,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
});
