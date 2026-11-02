import { defineConfig, devices } from '@playwright/test';
import {
  demodbChromiumLaunch,
  demodbServerEnv,
} from './e2e/helpers/demodb-config';

const port = process.env['DATATUG_E2E_PORT'] || '14321';
export default defineConfig({
  testDir: './e2e',
  testMatch: 'project-meanings-real.spec.ts',
  workers: 1,
  fullyParallel: false,
  outputDir: '../../coverage/apps/datatug-app-meanings-e2e',
  reporter: 'list',
  timeout: 90_000,
  use: {
    baseURL: `http://datatug.localhost:${port}`,
    ...devices['Desktop Chrome'],
    launchOptions: demodbChromiumLaunch,
    trace: 'retain-on-failure',
    actionTimeout: 10000,
  },
  webServer: {
    // Reuse CI's exact optimized bundle, matching the other offline native
    // journeys. Local runs build it once when no prebuilt artifact is supplied.
    command: `${process.env['DATATUG_E2E_PREBUILT'] ? '' : 'pnpm nx run datatug-app:build:e2e-optimized && '}node tools/serve-datatug-preview.mjs`,
    cwd: '../..',
    url: `http://127.0.0.1:${port}`,
    reuseExistingServer: false,
    env: { ...demodbServerEnv, DATATUG_E2E_PORT: port },
    timeout: 180_000,
  },
});
