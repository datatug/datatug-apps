import { defineConfig, devices } from '@playwright/test';
import { resolve } from 'node:path';
import { APP_ORIGIN } from './e2e/browser-providers/state';

/**
 * Focused real-service acceptance for the production DataTug web UI's CouchDB
 * and PostgREST browser providers. Owned Firebase Auth/Firestore ports, an
 * owned app server, and owned CouchDB/PostgreSQL/PostgREST containers; no
 * shared local-stack port and no third-party host.
 */
const port = new URL(APP_ORIGIN).port;

export default defineConfig({
  testDir: './e2e/browser-providers',
  testMatch: '*.spec.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 180_000,
  expect: { timeout: 20_000 },
  outputDir: '../../coverage/apps/datatug-browser-providers-e2e/results',
  globalSetup: './e2e/browser-providers/global-setup.ts',
  globalTeardown: './e2e/browser-providers/global-teardown.ts',
  reporter: [
    ['list'],
    [
      'html',
      {
        outputFolder: '../../coverage/apps/datatug-browser-providers-e2e/report',
        open: 'never',
      },
    ],
  ],
  use: {
    baseURL: APP_ORIGIN,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: [
    {
      cwd: resolve(__dirname, '../..'),
      command:
        'pnpm exec firebase emulators:start --config firebase.browser-provider.json --only auth,firestore --project demo-local-sneat-app',
      url: 'http://127.0.0.1:19180',
      reuseExistingServer: false,
      timeout: 120_000,
      gracefulShutdown: { signal: 'SIGTERM' as const, timeout: 10_000 },
    },
    {
      cwd: resolve(__dirname, '../..'),
      command: `pnpm nx run datatug-app:serve:browser-provider-e2e --host 127.0.0.1 --port ${port}`,
      url: APP_ORIGIN,
      reuseExistingServer: false,
      timeout: 240_000,
      gracefulShutdown: { signal: 'SIGTERM' as const, timeout: 10_000 },
    },
  ],
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
});
