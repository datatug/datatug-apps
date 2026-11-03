# Query graph

Shared parser-only relationship analysis, checked graph protocol and leased
browser sender for DataTug and QueryDock. It has no dependency on either host's
workspace or query-execution UI.

`nx run query-graph:build` emits the ES library, its lazy analysis worker and SQL
parser chunks with Vite, then emits declarations with the installed TypeScript.
The existing `@datatug/query-graph/core`, `/browser` and `/sender` entrypoints are
preserved. `query-graph:test` owns the relocated graph regression suites;
`querydock:test` continues to own the execution/engine regressions.

## Building

Run `nx build query-graph` to build the library.
