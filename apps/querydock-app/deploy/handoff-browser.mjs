/** Owner: this runner. Two actual Workers, two browser origins; always disposed. */
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { localWorker, Miniflare, convertV4MiniflareOptions } from './local.mjs';
const config = JSON.parse(await readFile('wrangler.jsonc', 'utf8'));
const { directory, binding, run_worker_first, ...assetConfig } = config.assets;
const options = convertV4MiniflareOptions({
  modules: [{ type: 'ESModule', path: resolve(config.main) }],
  compatibilityDate: config.compatibility_date,
  compatibilityFlags: config.compatibility_flags ?? [],
  host: '127.0.0.1',
  port: 0,
  assets: {
    directory: resolve(directory),
    binding,
    run_worker_first,
    assetConfig,
  },
});
options.workers[0].config.assets.hasUserWorker = true;
const querydock = localWorker('dist/apps/querydock-deploy');
const datatug = new Miniflare(options);
let child;
const stop = () => child?.kill('SIGTERM');
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
try {
  const queryOrigin = (await querydock.ready).origin,
    dataOrigin = (await datatug.ready).origin;
  for (const url of [queryOrigin + '/en/', dataOrigin + '/fiddle/import']) {
    const response = await fetch(url, { redirect: 'manual' });
    await response.body?.cancel();
    if (response.status !== 200)
      throw new Error(
        `Owned handoff Worker health check returned ${response.status}`,
      );
  }
  child = spawn(
    process.execPath,
    [
      'node_modules/@playwright/test/cli.js',
      'test',
      '-c',
      'apps/querydock-app/playwright.config.ts',
      '--grep',
      'handoff:',
      ...process.argv.slice(2),
      '--workers=1',
    ],
    {
      stdio: 'inherit',
      env: {
        ...process.env,
        QUERYDOCK_E2E_ORIGIN: queryOrigin,
        QUERYDOCK_WORKER_PREVIEW: '1',
        DATATUG_HANDOFF_WORKER_ORIGIN: dataOrigin,
      },
    },
  );
  process.exitCode = await new Promise((yes, no) => {
    child.once('error', no);
    child.once('exit', (code) => yes(code ?? 1));
  });
} finally {
  process.removeListener('SIGINT', stop);
  process.removeListener('SIGTERM', stop);
  const closed = await Promise.allSettled([
    querydock.dispose(),
    datatug.dispose(),
  ]);
  for (const result of closed) {
    if (result.status === 'rejected') {
      console.error('Owned handoff Worker disposal failed:', result.reason);
      process.exitCode = 1;
    }
  }
}
