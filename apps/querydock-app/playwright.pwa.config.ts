import { defineConfig, devices } from '@playwright/test';
if (!process.env['QUERYDOCK_E2E_ORIGIN'])
  throw new Error('Use the owned querydock-app:e2e-offline runner.');
export default defineConfig({
  testDir: './e2e',
  testMatch: 'offline.spec.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 20_000 },
  reporter: [['list']],
  outputDir:
    process.env['QUERYDOCK_E2E_ARTIFACTS'] ??
    '../../coverage/apps/querydock-app-pwa/results',
  use: {
    baseURL: process.env['QUERYDOCK_E2E_ORIGIN'],
    headless: true,
    actionTimeout: 15_000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    acceptDownloads: true,
    serviceWorkers: 'allow',
  },
  projects: [
    { name: 'chromium', use: devices['Desktop Chrome'] },
    { name: 'webkit-mobile', use: devices['iPhone 13'] },
  ],
});
