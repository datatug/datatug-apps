import { defineConfig } from '@playwright/test';
import appConfig from './playwright.config';

const chromium = appConfig.projects?.find((project) => project.name === 'chromium');
if (!chromium || !appConfig.webServer || Array.isArray(appConfig.webServer)) {
  throw new Error('Startup diagnostic needs the existing Chromium app configuration');
}

export default defineConfig({
  ...appConfig,
  testDir: './diagnostics',
  testMatch: 'startup-cpu.spec.ts',
  testIgnore: [],
  fullyParallel: false,
  workers: 1,
  retries: 0,
  globalTimeout: 105_000,
  outputDir: '../../coverage/apps/datatug-startup-cpu/results',
  reporter: [['list']],
  use: { ...appConfig.use, trace: 'off', screenshot: 'off', video: 'off' },
  projects: [{ ...chromium, testIgnore: [], testMatch: 'startup-cpu.spec.ts' }],
  webServer: {
    ...appConfig.webServer,
    timeout: 45_000,
    gracefulShutdown: { signal: 'SIGTERM', timeout: 5_000 },
  },
});
