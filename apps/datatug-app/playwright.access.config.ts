import { defineConfig, devices } from '@playwright/test';
import { resolve } from 'node:path';

// The Python owner starts the real pinned fixture and all emulators. No server
// reuse and no opt-in skip: missing prerequisites must fail this required lane.
const privateDir = process.env['DATATUG_ACCESS_PRIVATE_DIR'];
if (!privateDir) throw new Error('Owned access runner is required');

export default defineConfig({
  testDir: './e2e',
  testMatch: 'access-connection-journey.spec.ts',
  workers: 1,
  retries: 0,
  timeout: 270_000,
  globalTimeout: 300_000,
  outputDir: resolve(privateDir, 'playwright-results'),
  reporter: [['json', { outputFile: resolve(privateDir, 'playwright.json') }]],
  use: {
    baseURL: 'http://localhost:19000',
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
    // Consent may contain a one-time code. Never record it, even on failure.
    trace: 'off',
    screenshot: 'off',
    video: 'off',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], channel: 'chromium', headless: false } }],
});
