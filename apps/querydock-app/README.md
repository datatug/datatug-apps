# QueryDock app

> **Web UI:** follow the [Sneat web UI bible](https://github.com/sneat-co/sneat-specs/blob/main/standards/frontend-ux/README.md).

Independent Angular/Ionic zoneless SQL workspace at `/sql/`, with first-party bundles and engine assets beneath `/_querydock/`. PostgreSQL/PGlite is the initial engine; SQLite and DuckDB load only when selected for a run. Every Run/Explain creates a dedicated worker and a fresh fixture. The engine asset preparation target runs before `pnpm nx build querydock-app --configuration=production` and copies pinned WASM/data/licenses into `dist/apps/querydock-app/browser`. Domain routing remains owned by the later edge dispatcher.

The workspace reuses the shared DataTug SQL source editor and results grid through narrow `@datatug/query-ui/*` entries, with no authentication, billing or telemetry providers. SQL editing retains its shared defaults; JSON/CSV use the same lossless editor in plain-text mode. Local category charts reuse neutral category-bar preparation without hosted rights receipts. Charts admit complete results with distinct text categories and exact nonnegative safe integer counts; other shapes explain their limitation.

Fiddles/query tabs, complete snapshots and active selection autosave atomically to IndexedDB. Storage failure keeps edits in memory and offers JSON recovery; corrupt/unsupported storage is never replaced by a silent default. Cross-tab revision conflicts require an explicit reload after downloading edits. Invalid editor/parameter/mapping input remains visibly unsaved and blocks runs or selections that could discard it. Snapshot JSON import/export uses the strict shared codec; recovery JSON can additionally include unsaved editor buffers and the full local workspace.

Schema, SQL/JSON/CSV seed/table mapping, named parameters and results have English/Russian controls. Multi-table JSON import keeps original per-table source substrings. Grid/CSV display retains numeric text, bigint decimal digits, temporal text and binary hex. CSV uses full quoting and defaults to spreadsheet-safe formula-like text; raw text export is an explicit option.

Explain is runtime-only: native parser/tokenizer boundaries admit one supported statement before execution, and the adapter issues EXPLAIN without ANALYZE. Scripts are refused before any query statement executes. Results, Chart, Plan and Messages stay on this page; Cmd/Ctrl+Enter runs and Escape cancels. Fixture edits, selection changes and engine switches terminate/fence the old run. Responsive CSS stacks panels below 700px and keeps editor/result scrolling inside their panes.

Node WASM, DOM component and production build checks are separate from browser acceptance. Browser asset loading/CSP/network isolation, real-browser cancellation, 390px layout and visual brand review remain to be exercised when a browser is available; no hosted acceptance is claimed by these checks.
