# QueryDock app

> **Web UI:** follow the [Sneat web UI bible](https://github.com/sneat-co/sneat-specs/blob/main/standards/frontend-ux/README.md).

Independent Angular/Ionic zoneless SQL workspace at `/sql/`, with first-party bundles and engine assets beneath `/_querydock/`. PostgreSQL/PGlite is the initial engine; SQLite and DuckDB load only when selected for a run. Every Run/Explain creates a dedicated worker and a fresh fixture. The engine asset preparation target runs before `pnpm nx build querydock-app --configuration=production` and copies pinned WASM/data/licenses into `dist/apps/querydock-app/browser`. Domain routing remains owned by the later edge dispatcher.

The workspace reuses the shared DataTug SQL source editor and results grid through narrow `@datatug/query-ui/*` entries, with no authentication, billing or telemetry providers. SQL editing retains its shared defaults; JSON/CSV use the same lossless editor in plain-text mode. Local category charts reuse neutral category-bar preparation without hosted rights receipts. Charts admit complete results with distinct text categories and exact nonnegative safe integer counts; other shapes explain their limitation.

Fiddles/query tabs, complete snapshots and active selection autosave atomically to IndexedDB. Storage failure keeps edits in memory and offers JSON recovery; corrupt/unsupported storage is never replaced by a silent default. Cross-tab revision conflicts require an explicit reload after downloading edits. Invalid editor/parameter/mapping input remains visibly unsaved and blocks runs or selections that could discard it. Snapshot JSON import/export uses the strict shared codec; recovery JSON can additionally include unsaved editor buffers and the full local workspace.

Schema, SQL/JSON/CSV seed/table mapping, named parameters and results have English/Russian controls. Multi-table JSON import keeps original per-table source substrings. Grid/CSV display retains numeric text, bigint decimal digits, temporal text and binary hex. CSV uses full quoting and defaults to spreadsheet-safe formula-like text; raw text export is an explicit option.

Explain is runtime-only: native parser/tokenizer boundaries admit one supported statement before execution, and the adapter issues EXPLAIN without ANALYZE. Scripts are refused before any query statement executes. Results, Chart, Plan and Messages stay on this page; Cmd/Ctrl+Enter runs and Escape cancels. Fixture edits, selection changes and engine switches terminate/fence the old run. Responsive CSS stacks panels below 700px and keeps editor/result scrolling inside their panes.

Node WASM, DOM component and production build checks complement the local Chromium journey below, which exercises asset loading, network isolation, cancellation and 390px layout. Hosted routing/CSP, Firefox/WebKit and final brand review remain unverified; local checks do not establish hosted acceptance.

## Permanent browser journey

Run `pnpm nx run querydock-app:e2e` with Node 24.20.0 and the installed
Playwright Chromium (`pnpm exec playwright install chromium` on a fresh CI host).
The target builds the production app and pinned first-party engine assets first.
It runs one headless worker in fresh browser contexts, with the actual shared
CodeMirror editor, AG Grid and native PostgreSQL/SQLite/DuckDB workers.

The runner owns a temporary HTTP server bound only to `127.0.0.1` with port `0`.
It prints its PID/origin and closes the listener/connections in `finally` after
Playwright exits; SIGINT/SIGTERM are forwarded to Playwright so teardown runs.
No existing browser profiles, accounts or external service are used. Browser
request assertions include worker requests and reject external origins and
non-GET requests. The storage-failure test deliberately throws only from
IndexedDB `put`; query engines and their results are never replaced.
Passive `Worker.prototype` receipts delegate native messages/termination
unchanged, observing dispatch, cancellation and the actual 10-second deadline.
They do not change clocks or inject worker replies.

Artifacts default to `coverage/apps/querydock-app-e2e/results`; set
`QUERYDOCK_E2E_ARTIFACTS` to a retained CI artifact directory. Failures include
traces/screenshots; layout tests record desktop/mobile English/Russian images.
Run `tsc -p apps/querydock-app/tsconfig.e2e.json` for the browser test source check.
This local production-preview test establishes browser behavior, not deployed
routing, hosted CSP, cross-browser acceptance or a total browser memory ceiling.

The existing CI `nx affected --target=e2e` lane discovers this target. The runner
always appends `--workers=1`, preserving serial engine contexts even when a fleet
caller forwards a larger worker count. The named `chromium` project accepts the
existing CI browser selection. Retain `coverage/apps/querydock-app-e2e` as a CI
artifact for screenshots and failure traces.

## QueryDock Worker deployment package

`pnpm nx run querydock-app:package-deploy` builds the original Angular output,
then prepares **separate** `dist/apps/querydock-deploy/{assets,worker.mjs,serve.mjs,manifest.json}`.
The original `dist/apps/querydock-app/browser` and native conformance assets remain
intact. Normal files are copied to `assets/_querydock/`; the shell is placed at
`assets/sql/index.html`. Only files at or above the static-asset cap are replaced
by ordered, SHA256-addressed chunks of at most 8 MiB. Packaging verifies every
copy and reconstructed original, each chunk length/hash, bounded manifest size,
and every deploy file being strictly below 25 MiB. The pinned DuckDB EH WASM is
35,913,747 bytes and produces five chunks; its browser URL remains unchanged.

`apps/querydock-app/wrangler.jsonc` binds only these local assets. It declares no
routes, account, secrets, external origin or bucket, and disables workers.dev and
preview URLs. The Worker serves `/sql/` and extensionless `/sql/...` shell routes,
normal `/_querydock/...` assets, and exactly the oversized URLs in the generated
manifest. Chunk paths are internal to the binding and return 404 externally.
All requests invoke the Worker (`run_worker_first`); other methods return 405.

Reconstruction opens one chunk reader at a time, awaits bounded 64 KiB writes,
and hashes each chunk and the complete stream with native `crypto.DigestStream`.
It does not clone/tee or buffer a whole file. `FixedLengthStream` carries the full
length; one final byte is withheld until every digest and length verifies.
Missing, short, extra, corrupt or reordered content therefore errors the body
instead of successfully completing a truncated download. Only full-asset MIME,
length, digest ETag and immutable cache headers are emitted. GET/HEAD,
If-Match/If-None-Match are supported; Range deliberately returns the full 200
without advertising range support. Reader cancellation propagates upstream.

Focused local checks:

- `pnpm nx run querydock-app:test-deploy`: deterministic packaging plus real
  workerd HTTP, full pinned WASM download, fault, cancellation/backpressure and
  concurrent-stream checks. Fault tests intentionally produce workerd body-error
  diagnostics and assert that clients cannot complete those bodies.
- `pnpm nx run querydock-app:typecheck-deploy`: strict JS typecheck using current
  Wrangler-generated binding/runtime declarations in a removed temporary folder.
- `pnpm nx run querydock-app:e2e-deploy`: existing real DuckDB browser journey,
  through the production Worker and ASSETS, serial fresh headless Chromium.
  Owned loopback listener uses port 0; `finally` disposes workerd and signal
  handlers forward termination to Playwright. The pinned Wrangler supplies
  Miniflare; no second simulator dependency is installed.

This resolves the individual static-file size constraint, not all hosting
limits. Per request the complete oversized payload is hashed twice (chunk and
whole), so CPU work scales with bytes; local wall timings do not establish edge
CPU consumption or Free-plan suitability. Before promotion, the deployment
owner must assess the actual account's CPU budget, traffic/billing, isolate
memory under concurrency, cache behavior and hosted CSP/routing. No total
browser-memory ceiling or hosted acceptance follows from these local checks.
Current platform limits and stream APIs are documented at
[Worker limits](https://developers.cloudflare.com/workers/platform/limits/),
[DigestStream](https://developers.cloudflare.com/workers/runtime-apis/web-crypto/)
and [FixedLengthStream](https://developers.cloudflare.com/workers/runtime-apis/streams/transformstream/).
Engine pinning, the DataTug host and deployment workflows are unchanged. Final
promotion/routing and authenticated publishing retain their approved gates.
