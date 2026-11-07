import { defineConfig, devices } from '@playwright/test';

/**
 * Local web UI (spec datatug/backstage `local-frontend-distribution`): the PACKAGED archive, installed with
 * `datatug web-ui install` and served by `datatug serve --web-ui`, driven through the core journey. No dev server:
 * the CLI serves the app. Needs DATATUG_BIN (a datatug binary with `web-ui`) and DATATUG_FRONTEND_ARCHIVE (from
 * tools/package-frontend); skipped otherwise.
 *
 * Offline proof: run the whole command inside OS-level network isolation (macOS:
 * `sandbox-exec -f tools/package-frontend/offline.sb pnpm exec playwright test -c …`; Linux:
 * `sudo unshare --net -- …` after `ip link set lo up`). The spec itself also fails on any non-loopback request
 * and on any Content-Security-Policy violation, so it proves network silence even when not isolated.
 */
export default defineConfig({
  testDir: './e2e/local-web-ui',
  outputDir: '../../coverage/apps/datatug-app-local-web-ui-e2e/results',
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 120_000,
  reporter: [['list']],
  use: {
    trace: 'retain-on-failure',
    ...devices['Desktop Chrome'],
  },
});
