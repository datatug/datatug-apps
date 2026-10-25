import { defineConfig, devices } from '@playwright/test';
export default defineConfig({
  testDir: '.',
  testMatch: 'journey.spec.ts',
  workers: 1,
  fullyParallel: false,
  timeout: 90000,
  globalTimeout: 300000,
  expect: { timeout: 15000 },
  retries: 0,
  outputDir: '../../coverage/check-summary-browser/results',
  reporter: [
    ['list'],
    ['json', { outputFile: '../../coverage/check-summary-browser/playwright.json' }],
  ],
  use: {
    ...devices['Desktop Chrome'],
    baseURL: 'http://localhost:18491',
    headless: true,
    trace: 'off',
    video: 'off',
    screenshot: 'only-on-failure',
  },
});
