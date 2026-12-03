import { defineConfig, devices } from '@playwright/test';
import {
  demodbChromiumLaunch,
  demodbServerEnv,
} from './e2e/helpers/demodb-config';

// OpenFlange pipelines through a real `datatug serve` (DATATUG_BIN). With DATATUG_E2E_BASE_URL the journey
// runs against an app that is already served (a local preview), and nothing is built or started here.
const port = process.env['DATATUG_E2E_PORT'] || '14331';
const external = process.env['DATATUG_E2E_BASE_URL'];
export default defineConfig({
  testDir: './e2e',
  testMatch: 'pipelines-real.spec.ts',
  workers: 1,
  fullyParallel: false,
  retries: 0,
  outputDir: '../../coverage/apps/datatug-app-pipelines-e2e',
  reporter: 'list',
  timeout: 180_000,
  use: {
    baseURL: external || `http://datatug.localhost:${port}`,
    ...devices['Desktop Chrome'],
    launchOptions: demodbChromiumLaunch,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    actionTimeout: 10000,
  },
  webServer: external
    ? undefined
    : {
        command: `${process.env['DATATUG_E2E_PREBUILT'] ? '' : 'pnpm nx run datatug-app:build:e2e-optimized && '}node tools/serve-datatug-preview.mjs`,
        cwd: '../..',
        url: `http://127.0.0.1:${port}`,
        reuseExistingServer: false,
        env: { ...demodbServerEnv, DATATUG_E2E_PORT: port },
        timeout: 180_000,
      },
});
