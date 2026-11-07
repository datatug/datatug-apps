import { defineConfig, devices } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  demodbChromiumLaunch,
  demodbReporter,
} from './e2e/helpers/demodb-config';

/**
 * The first DataTug Cloud project, end to end (first-cloud-project-journey AC whole-journey-e2e): the real
 * datatug-cloud HTTP service (`DATATUG_CLOUD_BIN`, built from datatug/datatug-cloud) against the Firebase Auth and
 * Firestore emulators, and the app's `first-cloud-project-e2e` build (an Overview film configured through the
 * environment token). The primary journey uses the real DataTug API; the lifecycle contract matrix uses persistent
 * API fixtures with real emulator auth and is not live-provider evidence. The Chinook file comes from the app's own bundled,
 * hash-pinned asset; DemoDB.dev and GitHub are guarded as in every other lane.
 *
 * Ports: Auth 9099 and Firestore 8180 (firebase.json), datatug-cloud 8090 (the app's Sneat and DataTug API base on
 * an emulator build served from 127.0.0.1), the app on DATATUG_E2E_FCP_PORT (4390). Outside CI, servers that are
 * already up are reused; in CI each one must start fresh.
 *
 * Without DATATUG_CLOUD_BIN the spec skips with that reason: no server is started and no fixture is fetched.
 */
const port = process.env['DATATUG_E2E_FCP_PORT'] || '4390';
const cloudBin = process.env['DATATUG_CLOUD_BIN'];
const reuse = !process.env['CI'];
const root = resolve(__dirname, '../..');
const planSettings = JSON.stringify(
  JSON.parse(
    readFileSync(
      resolve(__dirname, 'e2e/fixtures/first-cloud-project/plan-settings.json'),
      'utf8',
    ),
  ),
);

export default defineConfig({
  testDir: './e2e',
  testMatch: 'first-cloud-project-journey.spec.ts',
  workers: 1,
  retries: 0,
  timeout: 300_000,
  outputDir: '../../coverage/apps/datatug-first-cloud-project/results',
  // Browse opens the Chinook file through the demo's OVDB reader (chinook.demodb.dev), answered from the
  // pinned local fixture (scripts/fetch-demodb-fixtures.mjs); Run uses the app's bundled browserFixture.
  // Without DATATUG_CLOUD_BIN the spec skips, so nothing is fetched: no DemoDB fixtures and no GitHub pins.
  globalSetup: cloudBin ? './e2e/helpers/demodb-fixtures-setup.ts' : undefined,
  // The JSON report is what CI's lane reads: Playwright exits 0 when the spec skips itself (tools/assert-playwright-report.mjs).
  reporter: [
    ['list'],
    [
      'json',
      {
        outputFile:
          '../../coverage/apps/datatug-first-cloud-project/report.json',
      },
    ],
    demodbReporter,
  ],
  use: {
    // localhost, not 127.0.0.1: datatug-cloud admits any http://localhost:<port> origin (sneat-go-core
    // security.VerifyOrigin), and the emulator build still sends Sneat and DataTug calls to 127.0.0.1:8090.
    baseURL: `http://localhost:${port}`,
    actionTimeout: 15_000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
  },
  webServer: cloudBin
    ? [
        {
          cwd: root,
          command:
            'env -u FORCE_COLOR pnpm exec firebase emulators:start --only auth,firestore --project demo-local-sneat-app',
          url: 'http://127.0.0.1:8180',
          reuseExistingServer: reuse,
          timeout: 120_000,
          gracefulShutdown: { signal: 'SIGTERM', timeout: 10_000 },
        },
        {
          cwd: root,
          command: cloudBin,
          url: 'http://127.0.0.1:8090/health-check',
          env: {
            PORT: '8090',
            GOOGLE_CLOUD_PROJECT: 'demo-local-sneat-app',
            GCLOUD_PROJECT: 'demo-local-sneat-app',
            FIRESTORE_EMULATOR_HOST: '127.0.0.1:8180',
            FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
            DATATUG_PERSONAL_PLAN_SETTINGS_JSON: planSettings,
          },
          reuseExistingServer: reuse,
          timeout: 60_000,
          gracefulShutdown: { signal: 'SIGTERM', timeout: 10_000 },
        },
        {
          cwd: root,
          command: `pnpm nx run datatug-app:serve:first-cloud-project-e2e --host 127.0.0.1 --port ${port}`,
          url: `http://127.0.0.1:${port}`,
          reuseExistingServer: reuse,
          timeout: 240_000,
          gracefulShutdown: { signal: 'SIGTERM', timeout: 10_000 },
        },
      ]
    : [],
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        launchOptions: demodbChromiumLaunch,
      },
    },
  ],
});
