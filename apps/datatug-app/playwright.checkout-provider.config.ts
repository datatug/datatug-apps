import { resolve } from 'node:path';
import { defineConfig, devices } from '@playwright/test';

import {
  assertPrivateProviderDebugOff,
  existingSetupOnly,
} from './e2e/fixtures/checkout-provider-mode';

assertPrivateProviderDebugOff();
process.env['PLAYWRIGHT_NO_COPY_PROMPT'] = '1';

// Deliberate opt-in: never let the hermetic CI suite reach a deployed payment
// service. This is the local origin already allowed by the fixed TEST host.
if (process.env['DATATUG_CHECKOUT_PROVIDER_TEST'] !== '1')
  throw new Error(
    'Set DATATUG_CHECKOUT_PROVIDER_TEST=1 for the isolated TEST smoke suite.',
  );

export default defineConfig({
  webServer:
    !existingSetupOnly && process.env['DATATUG_CHECKOUT_PROVIDER_SERVE'] === '1'
      ? {
          command: 'node tools/serve-checkout-provider.mjs',
          cwd: resolve(__dirname, '../..'),
          url: 'http://127.0.0.1:4328',
          reuseExistingServer: false,
          gracefulShutdown: { signal: 'SIGTERM', timeout: 5000 },
        }
      : undefined,
  testDir: './e2e',
  testMatch: ['checkout-provider.spec.ts', 'checkout-provider-guard.spec.ts'],
  workers: 1,
  retries: 0,
  outputDir: '../../coverage/apps/datatug-checkout-provider/results',
  reporter: 'list',
  preserveOutput: 'never',
  use: {
    baseURL: 'http://datatug.localhost:4328',
    storageState: existingSetupOnly
      ? undefined
      : process.env['DATATUG_CHECKOUT_TEST_STORAGE_STATE'],
    // Auth state and provider secrets must not enter traces or videos.
    serviceWorkers: 'block',
    trace: 'off',
    video: 'off',
    screenshot: 'off',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
