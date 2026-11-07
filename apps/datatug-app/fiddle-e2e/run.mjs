/** Owner: DataTug fiddle E2E runner. Every listener/workerd is disposed in finally. */
import { resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { localWorker } from '../../querydock-app/deploy/local.mjs';
import { browserTelemetry } from './browser-telemetry.mjs';
import {
  Miniflare,
  convertV4MiniflareOptions,
} from '../../querydock-app/deploy/local.mjs';
const options = convertV4MiniflareOptions({
  modules: [{ type: 'ESModule', path: resolve('workers/datatug-fiddle.mjs') }],
  compatibilityDate: '2026-10-26',
  host: '127.0.0.1',
  port: 0,
  assets: {
    directory: resolve('dist/apps/datatug-app/browser'),
    binding: 'ASSETS',
    run_worker_first: true,
    assetConfig: {
      html_handling: 'none',
      not_found_handling: 'single-page-application',
    },
  },
});
options.workers[0].config.assets.hasUserWorker = true;
const worker = new Miniflare(options);
let child;
let querydock;
let finishTelemetry;
const stop = () => child?.kill('SIGTERM');
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
try {
  if (process.env.DATATUG_FIDDLE_FEEDBACK_LIVE === '1') {
    if (process.env.CI) {
      const source = (
        await readFile(
          'dist/apps/querydock-deploy/tested-source-sha.txt',
          'utf8',
        )
      ).trim();
      if (!/^[a-f0-9]{40}$/.test(source) || source !== process.env.GITHUB_SHA)
        throw new Error(
          'Feedback candidate must be the production package tested at this workflow SHA',
        );
      // Playwright clears its outputDir on startup. Keep the owner's start/final
      // observations in a sibling directory so its lifecycle cannot erase them.
      finishTelemetry = await browserTelemetry(
        (process.env.DATATUG_FIDDLE_E2E_ARTIFACTS ??
          'coverage/apps/datatug-fiddle-feedback-e2e/observations') +
          '-resources',
      );
    }
    querydock = localWorker('dist/apps/querydock-deploy');
  }
  const origin = (await worker.ready).origin;
  const querydockOrigin = querydock
    ? (await querydock.ready).origin
    : undefined;
  const ready = await fetch(origin + '/fiddle/import');
  if (!ready.ok) throw new Error('Fiddle Worker health check failed');
  console.log(
    `DataTug fiddle test owner pid=${process.pid} origin=${origin}; teardown=Miniflare.dispose`,
  );
  child = spawn(
    process.execPath,
    [
      'node_modules/@playwright/test/cli.js',
      'test',
      '-c',
      'apps/datatug-app/fiddle-e2e/playwright.config.ts',
      ...process.argv.slice(2),
    ],
    {
      stdio: 'inherit',
      env: {
        ...process.env,
        DATATUG_FIDDLE_E2E_ORIGIN: origin,
        ...(querydockOrigin
          ? { QUERYDOCK_FEEDBACK_E2E_ORIGIN: querydockOrigin }
          : {}),
        // Bound WebKit's native core-dependent pools without disabling JIT or Wasm.
        WTF_numberOfProcessorCores: '2',
      },
    },
  );
  process.exitCode = await new Promise((done, reject) => {
    child.once('error', reject);
    child.once('exit', (code) => done(code ?? 1));
  });
} finally {
  process.removeListener('SIGINT', stop);
  process.removeListener('SIGTERM', stop);
  try {
    await worker.dispose();
  } finally {
    try {
      await querydock?.dispose();
    } finally {
      await finishTelemetry?.(process.exitCode ?? 1);
    }
  }
  console.log(`DataTug fiddle workerd disposed pid=${process.pid}`);
}
