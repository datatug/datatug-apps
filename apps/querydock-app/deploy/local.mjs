/** Pinned Wrangler owns Miniflare; no second simulator dependency/version. */
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
const require = createRequire(import.meta.url);
const { Miniflare, convertV4MiniflareOptions } = createRequire(
  require.resolve('wrangler'),
)('miniflare');
/** Pure options shared by single- and multi-worker acceptance owners. */
export function localWorkerOptions(directory, name) {
  const options = convertV4MiniflareOptions({
    name,
    modulesRoot: resolve(directory),
    modules: [
      { type: 'ESModule', path: resolve(directory, 'worker.mjs') },
      { type: 'ESModule', path: resolve(directory, 'serve.mjs') },
    ],
    compatibilityDate: '2026-10-26',
    compatibilityFlags: ['enable_request_signal'],
    host: '127.0.0.1',
    port: 0,
    assets: {
      directory: resolve(directory, 'assets'),
      binding: 'ASSETS',
      run_worker_first: true,
      assetConfig: { html_handling: 'none', not_found_handling: 'none' },
    },
  });
  // Miniflare 5 legacy conversion omits this new routing field. Match Wrangler's
  // user Worker + ASSETS setup explicitly; otherwise the assets router bypasses it.
  options.workers[0].config.assets.hasUserWorker = true;
  return options;
}
/** Owner: calling test/runner. Always await dispose() in finally, including signals. */
export function localWorker(directory) {
  return new Miniflare(localWorkerOptions(directory));
}
export { Miniflare, convertV4MiniflareOptions };
