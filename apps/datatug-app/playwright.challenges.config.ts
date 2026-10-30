import { defineConfig, devices } from '@playwright/test';

/**
 * Challenge Execution Task 4 acceptance lane.
 *
 * Focused: only `e2e/challenges/`. It serves the real production build (the bundled challenge worker and
 * @sqlite.org/sqlite-wasm) from its own foreground preview on a private port, with no shared server, no
 * production credentials and no connector traffic. GitHub is answered from the exact pinned commits by the
 * e2e guard's checkout fake; a spec's own route is only used for controlled negative bytes, never grading.
 *
 * Pins are selected here (not by bumping the demo-browser baseline): `demo-challenges` answers this lane's
 * HEAD/main at the QA project commit, `demo-challenges-public` serves the public delete-duplicates challenge
 * at its exact older commit. Both are in the same datatug-demo-project repository; the fake serves each SHA
 * from its own shallow checkout.
 */
process.env['DEMODB_FIXTURE_SETUP'] ??= 'skip';
if (process.env['DEMODB_E2E_MODE'] === undefined) process.env['DEMODB_E2E_MODE'] = 'fixture';
if (process.env['GITHUB_E2E_MODE'] === undefined) process.env['GITHUB_E2E_MODE'] = 'checkout';
process.env['DATATUG_E2E_GITHUB_PINS'] ??= 'demo-challenges';
// CI runs the long replay story in its own job (`replay`) beside everything else (`core`); unset runs the whole lane.
const suite = process.env['DATATUG_CHALLENGE_SUITE'];
const REPLAY_SPEC = 'incident-replay-story.spec.ts';
const port = process.env['DATATUG_CHALLENGE_E2E_PORT'] ?? '19377';
process.env['DATATUG_CHALLENGE_E2E_PORT'] = port;

if (
  process.env['DEMODB_E2E_MODE'] !== 'fixture' ||
  process.env['GITHUB_E2E_MODE'] !== 'checkout'
) {
  throw new Error(
    'The challenges lane is fixture-only: live DemoDB/GitHub transport is refused.',
  );
}

export default defineConfig({
  testDir: './e2e/challenges',
  testMatch: suite === 'replay' ? [REPLAY_SPEC] : ['*.spec.ts'],
  testIgnore: suite === 'core' ? [REPLAY_SPEC] : [],
  outputDir: '../../coverage/apps/datatug-app-challenges-e2e/results',
  fullyParallel: false,
  // Real WASM workers and deadline tests are CPU-bound; one worker per project keeps evidence attributable.
  workers: 1,
  retries: 0,
  maxFailures: 0,
  timeout: 240_000,
  expect: { timeout: 20_000 },
  globalSetup: './e2e/challenges/challenges-setup.ts',
  reporter: [
    ['list'],
    ['json', { outputFile: '../../coverage/apps/datatug-app-challenges-e2e/report.json' }],
    [
      'html',
      {
        outputFolder: '../../coverage/apps/datatug-app-challenges-e2e/report',
        open: 'never',
      },
    ],
  ],
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
  },
  webServer: {
    command: `node tools/serve-challenges-preview.mjs`,
    cwd: '../..',
    url: `http://127.0.0.1:${port}/`,
    reuseExistingServer: false,
    timeout: 120_000,
    stdout: 'pipe',
    stderr: 'pipe',
    env: {
      DATATUG_CHALLENGE_E2E_PORT: port,
    },
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    ...(suite === 'replay'
      ? []
      : [
        // The challenge logic is browser-independent; the other engines prove the journey, not every rule again.
        { name: 'firefox', testMatch: ['challenge-journey.spec.ts'], use: { ...devices['Desktop Firefox'] } },
        { name: 'webkit', testMatch: ['challenge-journey.spec.ts'], use: { ...devices['Desktop Safari'] } },
        ]),
  ],
});
