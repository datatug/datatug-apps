# QueryDock app

> **Web UI:** follow the [Sneat web UI bible](https://github.com/sneat-co/sneat-specs/blob/main/standards/frontend-ux/README.md).

Independent Angular/Ionic zoneless SQL workspace at `/sql/`, with first-party bundles and most engine assets beneath `/_querydock/`. PostgreSQL/PGlite is the initial engine; SQLite and DuckDB load only when selected for a run. Every Run/Explain creates a dedicated worker and a fresh fixture. The engine asset preparation target runs before `pnpm nx build querydock-app --configuration=production` and copies pinned WASM/data/licenses into `dist/apps/querydock-app/browser`. Domain routing remains owned by the later edge dispatcher.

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
No existing browser profiles or accounts are used. Browser request assertions
include worker requests and admit only first-party assets plus the exact pinned
DuckDB CDN URL, with no credentials/referrer; other origins and non-GET requests
are rejected. The storage-failure test deliberately throws only from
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

DuckDB lazily downloads only its pinned engine WASM from
`https://cdn.jsdelivr.net/npm/@duckdb/duckdb-wasm@1.33.1-dev57.0/dist/duckdb-eh.wasm`.
The download omits credentials and referrer, rejects redirects, and bounds the
decoded body to 35,913,747 bytes. Web Crypto verifies SHA256
`3abdec74989dcc54d2f2ea5621f611f3c45db1e7dff2f408476014d82beb2029`
before compilation or instantiation. A failed download or integrity check ends
that run; Run explicitly retries with a fresh worker. Initialization requires
network availability; there is no offline guarantee. jsDelivr receives IP and
asset-request metadata, never query text, seed data or parameters. SQL executes
locally after the worker network seal and independent engine I/O restrictions.
Application JavaScript, the blocking SDK and dedicated worker remain first-party.

`pnpm nx run querydock-app:package-deploy` creates separate
`dist/apps/querydock-deploy` output. It verifies the original local WASM fixture
against the same pin, excludes only that file from deployment, and preserves all
other engine assets. The Angular output and native conformance fixture remain
unchanged. Every deployed static asset must remain below Cloudflare's 25 MiB
limit. No chunk reconstruction remains. The app Worker serves GET/HEAD SPA and
asset routes; missing assets return 404 and other methods return 405.

Focused checks: `querydock-app:test-deploy`, `querydock-app:typecheck-deploy` and
`querydock-app:e2e-deploy`. They use owned ephemeral loopback workerd/Chromium
processes and dispose them on exit. Browser CDN checks require public network
access. Local evidence does not establish hosted routing, CSP, cache, billing or
browser-memory acceptance. Final promotion and authenticated publishing retain
their approved gates.

The deployment CSP separates document and dedicated-worker policies. Workers
allow only first-party scripts and first-party/the pinned CDN origin for trusted
bootstrap fetches, and prohibit nested workers; the runtime still pins the full
URL and seals network after initialization. Document scripts use exact generated
inline-script hashes. This anonymous-workspace base has no Firebase allowlist:
Task 4 integration must verify its exact auth script/frame/connect origins in
the document policy before enabling Save/login, without widening engine-worker
policy. No authenticated browser acceptance is claimed here.
