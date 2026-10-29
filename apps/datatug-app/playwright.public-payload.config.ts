import { defineConfig, devices } from '@playwright/test';
import {
  demodbChromiumLaunch,
  demodbReporter,
  demodbServerEnv,
} from './e2e/helpers/demodb-config';

/**
 * PRODUCTION public-route payload gate.
 *
 * Serves the real `datatug-app:build:production` output (the Nx `e2e-public-payload` target depends on that
 * build, so it finishes before this Playwright process starts the preview) from the owned loopback preview on
 * its own port. The spec is the only file discovered here, so the generic offline suites never run it against
 * the unoptimized development/e2e-optimized build. A production budget comparison against a development
 * bundle would be meaningless.
 */
process.env['DEMODB_FIXTURE_SETUP'] ??= 'skip';
process.env['DEMODB_E2E_MODE'] ??= 'fixture';
process.env['GITHUB_E2E_MODE'] ??= 'checkout';

if (
  process.env['DEMODB_E2E_MODE'] !== 'fixture' ||
  process.env['GITHUB_E2E_MODE'] !== 'checkout'
) {
  throw new Error(
    'The public-route payload lane is fixture-only: it measures a local production build and never live traffic.',
  );
}

const port = process.env['DATATUG_PUBLIC_PAYLOAD_PORT'] ?? '19419';
process.env['DATATUG_PUBLIC_PAYLOAD_PORT'] = port;

export default defineConfig({
  testDir: './e2e',
  testMatch: 'public-route-payload.spec.ts',
  outputDir: '../../coverage/apps/datatug-app-e2e/public-payload-results',
  // One route at a time keeps every measurement attributable; a retry would hide a cold-transfer regression.
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 30_000 },
  globalSetup: './e2e/helpers/demodb-fixtures-setup.ts',
  reporter: [
    ['list'],
    demodbReporter,
    [
      'html',
      {
        outputFolder: '../../coverage/apps/datatug-app-e2e/public-payload-report',
        open: 'never',
      },
    ],
  ],
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    serviceWorkers: 'block',
    trace: 'off',
    video: 'off',
    screenshot: 'only-on-failure',
    launchOptions: demodbChromiumLaunch,
  },
  webServer: {
    // The production build already ran through the Nx target dependency. This owns only the foreground static
    // preview (Brotli/gzip negotiation, SPA fallback, OVDB refusal), never the dev server and never a reused one.
    command: 'node tools/serve-datatug-preview.mjs',
    cwd: '../..',
    url: `http://127.0.0.1:${port}/`,
    reuseExistingServer: false,
    timeout: 120_000,
    stdout: 'pipe',
    stderr: 'pipe',
    gracefulShutdown: { signal: 'SIGTERM' as const, timeout: 10_000 },
    env: {
      ...demodbServerEnv,
      DATATUG_E2E_PORT: port,
      DATATUG_E2E_PREVIEW_ROOT: 'dist/apps/datatug-app/browser',
    },
  },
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
