import { defineConfig, devices } from '@playwright/test';

// The native host fixture owner starts and stops every service. This config never
// races another lane by opening emulators or binding a host/API port itself.
const origin = process.env['DATATUG_SPACE_ACCESS_UI_ORIGIN'];
if (!origin || !process.env['DATATUG_SPACE_ACCESS_FIXTURE']) {
  throw new Error(
    'Space access browser proof requires an owned native emulator fixture and UI origin.',
  );
}
const parsed = new URL(origin);
if (
  parsed.protocol !== 'http:' ||
  !['localhost', '127.0.0.1'].includes(parsed.hostname)
) {
  throw new Error(
    'Space access browser proof only runs against the owned loopback fixture.',
  );
}
export default defineConfig({
  testDir: './e2e',
  testMatch: 'space-access-real.spec.ts',
  workers: 1,
  retries: 0,
  timeout: 180_000,
  outputDir: '../../coverage/apps/datatug-space-access-real/results',
  reporter: [
    ['list'],
    [
      'json',
      {
        outputFile: '../../coverage/apps/datatug-space-access-real/report.json',
      },
    ],
  ],
  use: {
    baseURL: parsed.origin,
    actionTimeout: 15_000,
    trace: 'off',
    screenshot: 'off',
    video: 'off',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
