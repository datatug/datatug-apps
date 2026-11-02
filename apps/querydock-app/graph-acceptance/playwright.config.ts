import { defineConfig, devices } from '@playwright/test';
export default defineConfig({
  testDir: '.',
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 20_000 },
  reporter: [['list']],
  outputDir:
    process.env['QUERY_GRAPH_ACCEPTANCE_OUTPUT'] ??
    '../../../coverage/query-graph-acceptance',
  projects: [
    {
      name: 'querydock-webkit-mobile',
      testMatch: 'querydock.spec.ts',
      use: { ...devices['iPhone 13'] },
    },
    {
      name: 'datatug-chromium',
      testMatch: 'datatug.spec.ts',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1280, height: 900 },
      },
    },
  ],
  use: {
    headless: true,
    actionTimeout: 15_000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    acceptDownloads: true,
    serviceWorkers: 'block',
  },
});
