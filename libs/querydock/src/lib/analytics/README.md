# QueryDock PostgreSQL and DuckDB adapters

Pins are separate from the actual engine versions:

| Dependency             | Exact package    | Actual engine                |
| ---------------------- | ---------------- | ---------------------------- |
| `@duckdb/duckdb-wasm`  | `1.33.1-dev57.0` | DuckDB `1.5.4`               |
| `@electric-sql/pglite` | `0.5.12`         | PostgreSQL `18.6`            |
| `@pgsql/parser`        | `1.6.2`          | PostgreSQL 18 native grammar |

PGlite 0.5.12 satisfies the existing dependency release-age policy. No policy
exclusion was added. Both adapters check actual engine versions and reject
unsupported snapshots instead of silently selecting another engine.

## Task 6 integration

Before Angular builds run:

```sh
node libs/querydock/src/lib/analytics/prepare-assets.mjs dist/querydock-engine-assets
```

The deterministic helper verifies exact dependency manifests, prebundles the
published official DuckDB browser-blocking entry and PostgreSQL parser as ESM,
copies only pinned WASM/data and license files, and writes SHA-256 manifests.
Its generated output is build data, not source to commit. Add an Angular asset
entry with input `dist/querydock-engine-assets`, glob `**/*`, output `.`. Existing
Angular deployment must expose this output beneath `/_querydock/`.

That produces `/_querydock/engines/duckdb/1.33.1-dev57.0/` and
`/_querydock/engines/pglite/0.5.12/`. Do not use unpinned/CDN URLs or copy arbitrary
extension tarballs. Configure JavaScript/WASM MIME types and CSP for first-party
module workers, dynamic module import and WASM compilation; preserve licenses.

Register these lazy module workers at the shared library boundary (adjust the
relative path for the actual factory location):

```ts
new Worker(new URL('./analytics/duckdb.worker', import.meta.url), { type: 'module' });
new Worker(new URL('./analytics/postgres.worker', import.meta.url), { type: 'module' });
```

The adapter factories are `createDuckDbAdapter` and `createPostgresAdapter`;
browser loaders are `createBrowserDuckDbAdapter` and
`createBrowserPostgresAdapter`. They execute in one dedicated QueryDock worker,
with no nested engine workers. Controller cancellation/deadline directly
terminates the engine computation. All trusted asset initialization, including
the PostgreSQL parser WASM, finishes before the worker's fetch/XHR/WebSocket/
WebTransport/EventSource/importScripts capabilities are sealed.

The standalone QueryDock app registers these entries through its selected-engine
executor. `pnpm nx run querydock-app:e2e` builds the production assets and runs
the real three-engine Chromium journey, including cancellation and deadlines.
The pinned PostgreSQL parser bundle resolves its WASM beside the imported module,
independently of the top-level Angular worker location. Node WASM and asset checks
alone do not prove browser loading; localhost browser journeys do not establish
hosted CSP, deployed routing, other browsers or a total browser memory ceiling.

## SQL and result behavior

DuckDB's native tokenizer supplies UTF-8 offsets for script splitting and binding
remapping. PostgreSQL uses the actual native parser's AST and statement offsets,
including SQL-standard function bodies; no semicolon-based splitting is used.
Named parameters enter engine APIs separately from SQL. Only the final statement's
result is displayed; native DML counts accumulate across all statements.

DML RETURNING counts use complete native results, never the displayed prefix.
PGlite materializes query results; DuckDB streams SELECT batches but materializes
DML RETURNING. The display sink enforces rows/columns/bytes. Exact BIGINT/NUMERIC
values are text with native column type metadata; PostgreSQL temporal text and
DuckDB decimal/timestamp values preserve precision rather than coercing through
floating-point conversion. Schema metadata limits are 100 tables, 100 columns per table, 4096 UTF-8 bytes
per text field and 1 MiB for the full serialized schema (including JSON escaping
and overhead). Oversized tables/columns are omitted whole with truncation reported
through the schema-aware worker protocol; identifier text is never shortened.
CSV files require a header exactly matching explicit columns; JSON is an array
of scalar-valued objects matching the mapping. No imported files become OS handles.

## Capability boundaries

Each DuckDB database is fresh memory. It disables external access, extension
autoload/install, community/unsigned extensions and persistent secrets; empties
path/config allowlists, disables spill, sets one thread and a **128 MiB native
buffer-manager limit**, then locks configuration and verifies settings. Explicit
external-I/O statements are also rejected using native tokens. The EH WASM bundle
is required: the pinned MVP bundle has a broken native exception path, so browsers
without WASM exception handling fail clearly rather than losing engine errors.

The founder permits disposable engine-private files. Each PGlite run gets a new
MemoryFS with no host/OPFS/IndexedDB mount, caller filesystem, data-directory
bundle or extension registry. Existing standard-I/O descriptors serve internal
engine operation; new device opens are denied at resolved MEMFS-node admission,
including symlink targets. Regular private files such as `PG_VERSION` are allowed.
The pinned module's native external-command callback returns failure without
throwing through WASM. Top-level extension loading is refused; hidden SQL remains
bounded by MEMFS/device/process and worker-network restrictions. No SQL role is
represented as a security boundary.

Native buffer limits are **not total WASM/Arrow/JS memory ceilings**. Large cells,
PGlite results, DML RETURNING and native allocations can consume additional memory.
The controller's initialization/execution deadlines and termination remain
mandatory. Browser memory measurements and end-to-end network/worker checks remain
part of integration acceptance.

Sources: [DuckDB security](https://duckdb.org/docs/1.5/operations_manual/securing_duckdb/overview),
[DuckDB APIs](https://github.com/duckdb/duckdb-wasm/blob/main/packages/duckdb-wasm/src/parallel/async_connection.ts),
[PGlite API](https://pglite.dev/docs/api),
[PostgreSQL parser](https://www.npmjs.com/package/@pgsql/parser).
Pinned behavior is verified with actual WASM tests, not assumed from upstream main.
