import { defineConfig, devices } from '@playwright/test';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { APP_ORIGIN } from './e2e/browser-providers/state';

/**
 * Focused real-service acceptance for the production DataTug web UI's CouchDB
 * and PostgREST browser providers. Owned Firebase Auth/Firestore ports, an
 * owned app server, and owned CouchDB/PostgreSQL/PostgREST containers; no
 * shared local-stack port and no third-party host.
 */
const port = new URL(APP_ORIGIN).port;

/**
 * The Firestore emulator needs a real Java runtime. `/usr/bin/java` is a stub
 * on a machine without one, so prefer an explicit JAVA_HOME or Homebrew's
 * OpenJDK 21 (the same prerequisite the checkout lane documents).
 */
const javaHome =
  process.env['JAVA_HOME'] ||
  (existsSync('/opt/homebrew/opt/openjdk@21/bin/java')
    ? '/opt/homebrew/opt/openjdk@21'
    : undefined);
/** webServer.env is a plain string map; never hand it undefined entries. */
const inheritedEnv: Record<string, string> = Object.fromEntries(
  Object.entries(process.env).filter(
    (entry): entry is [string, string] => entry[1] !== undefined,
  ),
);
const emulatorEnv: Record<string, string> = javaHome
  ? {
      ...inheritedEnv,
      JAVA_HOME: javaHome,
      PATH: `${javaHome}/bin:${process.env['PATH'] ?? ''}`,
    }
  : inheritedEnv;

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
    actionTimeout: 20_000,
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
      env: emulatorEnv,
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
