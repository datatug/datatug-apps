import { defineConfig, devices } from '@playwright/test';
if (!process.env['QUERYDOCK_E2E_ORIGIN'])
  throw new Error(
    'Run through querydock-app:e2e so the ephemeral server is owned and torn down.',
  );
export default defineConfig({
  testDir: './e2e',
  testMatch: '*.spec.ts',
  testIgnore: [
    '**/offline.spec.ts',
    ...(!process.env['DATATUG_HANDOFF_WORKER_ORIGIN']
      ? ['**/handoff.spec.ts']
      : []),
    ...(!process.env['QUERYDOCK_WORKER_PREVIEW']
      ? [
          '**/worker-csp.spec.ts',
          '**/homepage.spec.ts',
          '**/analytics.spec.ts',
          '**/safari.spec.ts',
          '**/theme.spec.ts',
        ]
      : []),
    ...(!process.env['QUERYDOCK_EMBED_PARENT'] ? ['**/embed.spec.ts'] : []),
  ],
  workers: 1,
  projects: [
    { name: 'chromium' },
    {
      name: 'webkit-mobile',
      testMatch: ['safari.spec.ts', 'theme.spec.ts'],
      use: { ...devices['iPhone 13'] },
    },
  ],
  fullyParallel: false,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 20_000 },
  outputDir:
    process.env['QUERYDOCK_E2E_ARTIFACTS'] ??
    '../../coverage/apps/querydock-app-e2e/results',
  reporter: [['list']],
  use: {
    ...devices['Desktop Chrome'],
    baseURL: process.env['QUERYDOCK_E2E_ORIGIN'],
    headless: true,
    actionTimeout: 15_000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    acceptDownloads: true,
    // Existing network/failed-asset assertions must exercise their real requests;
    // the separate offline target allows and proves the production service worker.
    serviceWorkers: 'block',
  },
});
