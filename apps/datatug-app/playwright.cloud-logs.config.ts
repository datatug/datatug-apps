import { defineConfig, devices } from '@playwright/test';
import { demodbChromiumLaunch, demodbReporter, flakyReporter } from './e2e/helpers/demodb-config';

const port = process.env.DATATUG_E2E_PORT || '18789';

export default defineConfig({
  testDir: './e2e',
  testMatch: 'hosted-cloud-logs.spec.ts',
  workers: 1,
  outputDir: '../../coverage/apps/datatug-cloud-logs/results',
  globalSetup: './e2e/helpers/demodb-state-setup.ts',
  // One retry in CI: a timing hiccup must not turn a whole run red. flakyReporter keeps every such test visible.
  retries: process.env['CI'] ? 1 : 0,
  reporter: [['list'], demodbReporter, flakyReporter],
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    trace: 'retain-on-failure',
    screenshot: 'off',
    video: 'off',
  },
  webServer: [
    {
      command:
        'pnpm exec firebase emulators:start --only auth,firestore --project demo-local-sneat-app',
      url: 'http://127.0.0.1:8180',
      reuseExistingServer: false,
      timeout: 120_000,
      gracefulShutdown: { signal: 'SIGTERM', timeout: 10_000 },
    },
    {
      // Keep the same SSO environment, but finish bundling before the first cold
      // browser visit instead of spending its assertion window on Vite modules.
      command:
        'pnpm nx run datatug-app:build:sso-e2e && node tools/serve-datatug-preview.mjs',
      cwd: '../..',
      env: { DATATUG_E2E_PORT: port },
      url: `http://127.0.0.1:${port}`,
      reuseExistingServer: false,
      timeout: 120_000,
      gracefulShutdown: { signal: 'SIGTERM', timeout: 10_000 },
    },
  ],
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], launchOptions: demodbChromiumLaunch } }],
});
