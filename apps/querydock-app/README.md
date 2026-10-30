# QueryDock app

> **Web UI:** follow the [Sneat web UI bible](https://github.com/sneat-co/sneat-specs/blob/main/standards/frontend-ux/README.md).

Independent Angular/Ionic zoneless SQL workspace at `/sql/`, with first-party bundles and most engine assets beneath `/_querydock/`. PostgreSQL/PGlite is the initial engine; SQLite and DuckDB load only when selected for a run. Every Run/Explain creates a dedicated worker and a fresh fixture. The engine asset preparation target runs before `pnpm nx build querydock-app --configuration=production` and copies pinned WASM/data/licenses into `dist/apps/querydock-app/browser`. Domain routing remains owned by the later edge dispatcher.

The workspace reuses the shared DataTug SQL source editor and results grid through narrow `@datatug/query-ui/*` entries, with no billing or telemetry providers. Firebase authentication is loaded only after an explicit online save/delete intent; anonymous local work does not fetch its initializer chunk. SQL editing retains its shared defaults; JSON/CSV use the same lossless editor in plain-text mode. Local category charts reuse neutral category-bar preparation without hosted rights receipts. Charts admit complete results with distinct text categories and exact nonnegative safe integer counts; other shapes explain their limitation.

Fiddles/query tabs, complete snapshots and active selection autosave atomically to IndexedDB. Storage failure keeps edits in memory and offers JSON recovery; corrupt/unsupported storage is never replaced by a silent default. Cross-tab revision conflicts require an explicit reload after downloading edits. Invalid editor/parameter/mapping input remains visibly unsaved and blocks runs or selections that could discard it. Snapshot JSON import/export uses the strict shared codec; recovery JSON can additionally include unsaved editor buffers and the full local workspace.

Schema, SQL/JSON/CSV seed/table mapping, named parameters and results have English/Russian controls. Multi-table JSON import keeps original per-table source substrings. Grid/CSV display retains numeric text, bigint decimal digits, temporal text and binary hex. CSV uses full quoting and defaults to spreadsheet-safe formula-like text; raw text export is an explicit option.

Explain is runtime-only: native parser/tokenizer boundaries admit one supported statement before execution, and the adapter issues EXPLAIN without ANALYZE. Scripts are refused before any query statement executes. Results, Chart, Plan and Messages stay on this page; Cmd/Ctrl+Enter runs and Escape cancels. Fixture edits, selection changes and engine switches terminate/fence the old run. Responsive CSS stacks panels below 700px and keeps editor/result scrolling inside their panes.

Node WASM, DOM component and production build checks complement the local Chromium journey below, which exercises asset loading, network isolation, cancellation and 390px layout. Hosted routing/CSP, Firefox/WebKit and final brand review remain unverified; local checks do not establish hosted acceptance.

## Permanent browser journey

Run `pnpm nx run querydock-app:e2e` with Node 24.22.1 and the installed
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
inline-script hashes. Only the document admits the Firebase bootstrap origins:
`apis.google.com` for scripts, `auth.sneat.co` for frames, and
`identitytoolkit.googleapis.com` / `securetoken.googleapis.com` for connections.
A local production-Worker browser check loads the actual GAPI and auth helper,
stops handler navigation before account exchange, and checks CSP and private
editor canaries. The engine-worker policy retains only self and the pinned CDN
origin. No authenticated or hosted browser acceptance is claimed here.

## Authenticated publishing preparation

Save online opens a lazy Firebase-only Ionic modal using the published
`@sneat/auth-ui/provider-buttons` secondary entry from auth-ui 0.27.42. It does
not instantiate SneatAuthStateService, SneatUserService, Firestore or analytics.
SDK/provider code is loaded before provider buttons enable; the fresh click calls
Firebase directly. Cancel/error leaves the same editors and raw buffers mounted.
The explicit publication confirmation states that anyone with the unlisted link
can view the full schema, seed, queries and parameter values. Invalid editor,
parameter or mapping buffers block Save and Share.

The coordinator uses the fixed same-origin `/api/querydock/fiddles` HTTP API;
credentials are omitted, redirects are refused, and a freshly obtained Firebase
ID token belongs only to that mutation's Authorization header. User identity and
non-anonymous/captured-user authority are rechecked around token acquisition.
Local identity/digest/generation and account epoch checks fence suspended login,
hash, token and HTTP completions. Exact captured JSON bodies/idempotency keys
persist before sending and survive unknown outcomes; changed snapshots get new
keys without discarding earlier recovery attempts. Successful receipts are
validated against the sent digest, revision and canonical pinned URL.

Online metadata uses a separate IndexedDB database, outside portable snapshots.
It retains owner-bound receipts, uncertain attempts, recovered publication IDs,
local Fork provenance and pending deletions. A transaction compares the prior
metadata before replacing it, preventing stale tabs from erasing cleanup state.
Recovery storage failure stops mutations before losing their retry information.
A late recovered create cannot replace a newer active publication binding.

Public latest/pinned URLs open through credentialless no-store reads. The bounded
snapshot and canonical digest are verified before opening a local copy; refreshing
an unchanged pinned copy reuses it. Share copies only a receipt matching the
complete current canonical snapshot. Fork creates a separate local draft with
local provenance and performs no online write. Revision conflicts retain edits
and offer either a latest local copy or an explicitly confirmed append-base
refresh; a subsequent save gets a new key/expected revision.

Delete and cleanup retry require account authority but do not require a valid
runnable draft. Invalid raw buffers and removed local drafts therefore cannot
block an owner from retrying retained cleanup metadata. Public 404 is never
interpreted as physical-cleanup completion; only authenticated DELETE 204 clears
pending state. Interrupted cleanup can retain quota indefinitely without retry.

Local evidence is provided by the app/coordinator/metadata tests and permanent
`publishing.spec.ts` browser journeys: anonymous code/network isolation, mounted
buffer preservation, blocked provider initialization, credentialless pinned
reads/refresh, exact Share and local Fork. Public-read browser replies are offline
contract fixtures, not deployed storage acceptance. Popup cancellation and token
races use explicit unit seams; no live account publishing is claimed.

The shared Firebase project is sneat-eur3-1 and the existing shared helper domain
is auth.sneat.co. The owning DataTug auth-domain documentation records cross-site
storage/popup problems in some browsers. Adding querydock.run to authorized
domains alone does not prove provider login. Task 6 must verify actual provider
popups and the final same-origin API, live private rules and edge CSP. This batch
adds no auth bridge, provider configuration or COOP header. Local joined-Worker
checks cover real Firebase bootstrap and PostgreSQL empty-schema/empty-seed
SELECT plus nonempty-schema/empty-seed execution; blank queries still fail.
These checks do not establish live provider/account, API or rules acceptance.

Firebase popup navigation includes the current full URL. Sign-in therefore pauses
before its lazy import when the URL has a query or fragment, and rechecks before
a fresh provider selection. The original link (including a pending `#s` handoff)
is retained, with explicit original-link and local-JSON recovery guidance. Do not
remove a handoff before successful restoration and local persistence. This guard
does not control browser URL changes after an SDK popup request has begun.

## Actual engine-loading feedback

Run/Explain show an indeterminate toolbar indicator immediately while the selected
engine initializes, then a distinct running-query label after the worker's
validated initialized reply. The callback is runtime-only and carries no query,
seed or parameter values; snapshots and worker protocol messages are unchanged.
Generation fencing clears/ignores late phases on edits, cancellation, errors and
disposal. No percent or ETA is inferred. `loading.spec.ts` holds actual WASM
responses for all three engines, captures English desktop/Russian 390px loading
screenshots, then exercises running, cancellation and real recovery queries.

## Compact public embeds

`/sql/{id}/{revision}/embed` lazy-loads a separate read-only viewer, bypassing
workspace drafts, publication recovery storage and Firebase initialization.
It verifies the bounded public snapshot and digest with credentialless,
referrer-free, no-store reads; a missing/deleted/invalid revision shows unavailable
and never becomes a sample fixture. All saved source, seed descriptors, queries
and typed parameters are readable. Run executes only the saved active query,
using the same fresh-worker limits, loading/running phases, cancellation and
lossless result text. It never runs on load. Open in QueryDock pins the same
revision. This pinned route is the Embed dialog's short link form.

### Account-free embeds and the Embed dialog

`/sql/embed#…` lazy-loads a separate viewer whose whole example lives in the URL
fragment — no API call, no browser storage, no Firebase or sign-in, no analytics;
it is served `X-Robots-Tag: noindex`. A blogger can edit the SQL right in the
iframe `src`. Fields are form-urlencoded (`+` is a space, `%HH` a UTF-8 byte) and
each appears once (codec: `src/app/embed/fragment.ts`):

| Field                                   | Meaning                                                                                                               |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `engine`                                | `postgres`, `sqlite` or `duckdb` (required)                                                                           |
| `v`                                     | engine version; must equal the bundled pin when given                                                                 |
| `title`                                 | default `QueryDock example`                                                                                           |
| `schema`                                | schema SQL                                                                                                            |
| `seed` / `csv.<table>` / `json.<table>` | one seed kind: SQL, per-table CSV with header, or per-table JSON array of row objects                                 |
| `query`                                 | the SQL to show and run (required)                                                                                    |
| `p.<name>` / `p.<name>:<type>`          | named parameter; `string` (the default — never guessed), `number`, `boolean` (`true`/`false`) or `null` (empty value) |
| `theme`                                 | `light`, `dark` or `auto` (default)                                                                                   |
| `s`                                     | the compressed portable snapshot instead of the readable fields                                                       |

Example (`+` in SQL must be written `%2B`, `&` as `%26`, `#` as `%23`):

```html
<iframe src="https://querydock.run/sql/embed#engine=sqlite&title=Ships&schema=CREATE+TABLE+ship(name+TEXT,+tons+INTEGER);&seed=INSERT+INTO+ship+VALUES('Aurora',+7),('Brig',+3);&query=SELECT+name+FROM+ship+WHERE+tons+%3E+:min&p.min:number=5" title="QueryDock: Ships" width="100%" height="600" loading="lazy" referrerpolicy="no-referrer"></iframe>
```

The same limits as portable links apply (128 KiB encoded, 512 KiB decoded,
supported engine pins), checked before any engine exists; malformed input shows
a message naming the field or limit. The viewer shows collapsible schema, seed
and query, typed parameter inputs and Run (never on load or on a fragment
change), and Open in QueryDock opens `https://querydock.run/sql/#<same
fragment>`, which the workspace imports as a new local draft.

The workspace **Embed** button is always enabled. Its dialog has HTML, Markdown
and Link tabs for two forms: _Full link · no account_ (the readable fragment
carrying the active query and all of its inputs — other queries are left out,
with a quiet "Only the active query is included." line — when that round-trips
exactly within the link limit, else the complete snapshot as `s=`) and _Short
link · saved_ (the pinned revision, only when
the exact-digest check matches). Saved and unchanged opens on the short link;
signed in but unsaved shows a "Save first" suggestion running the normal Save
online flow; signed out never prompts sign-in.

`pnpm nx run querydock-app:e2e-embed` owns an app Worker, the actual edge Worker
artifact and a different-site parent (localhost versus 127.0.0.1), then disposes
all listeners/Workers/browser processes. Chromium third-party-cookie restriction
is explicitly enabled. The exact edge artifact/provenance/SHA256 is checked in
`e2e/fixtures/querydock-edge.mjs{,.json}`; it is a byte-identical copy of the owning
querydock-run source with the Task 5 route guard, not a header surrogate. Update
it only from a reviewed owning source. API payloads in these UI tests are contract
fixtures; SQL engines/results and both Workers are real. These checks do not
establish live API/account or hosted routing acceptance. Persisted-pageshow
revalidation is tested by dispatching that event; native bfcache selection is not
claimed. Normal workspace routes retain DENY/frame-ancestors protection; only
strict pinned embed routes and the exact `/sql/embed` path are frameable. The embed document omits auth origins,
while dedicated-engine Worker policy remains independent and narrow.

### Portable lesson links

A cold `/sql/#s=…` link imports the bounded `querydock-fiddle/1` gzip snapshot
into a new local draft. Schema, seed data, query tabs and typed parameters travel
together; the supported engine version is validated before import. Opening the
link never runs SQL. The existing drafts remain available in the local-fiddle
selector. Once the complete imported draft is saved locally, the fragment is
removed from the address. A failed local save keeps the recovery link and offers
JSON download. Changes made during decoding cancel the import.

The browser acceptance fixture is a derived Chinook Employee/Customer/Invoice
subset, retaining every row in those tables and its MIT notice. It is separate
from DataTug's complete downloadable database.

### Immutable article catalog

Article links use `/sql/example/<catalog-digest>/<example-id>/<snapshot-digest>/`.
The catalog pins a dataset identity plus dataset, query and complete snapshot
SHA-256 digests. The reader fetches only same-origin digest-named static assets,
checks their shared RFC 8785 canonical form, and applies the same snapshot bounds
and supported engine pins as file/fragment imports. Missing, altered, unknown or
unsupported examples show explicit Retry example and New query recovery controls;
existing local drafts remain intact and nothing runs automatically.

`node apps/querydock-app/tools/curate-lessons.mjs <websites-worktree>` generates
append-only assets and the website's catalog/source-signature mirror from the
reviewed lesson inventory. Both repositories must have writable WB markers. Keep
older digest assets; deploy the app catalog before publishing its article links.
The 45 current examples share a complete derived three-table Chinook input with
its MIT notice. Reader tests validate every retained catalog entry.
