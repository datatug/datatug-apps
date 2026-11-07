# Query relationship analysis

The independent buildable `query-graph` library exposes the shared core through
`@datatug/query-graph/core`, `/browser` and `/sender`. DataTug imports these entry
points directly, without the execution/engine index. The shared Angular panel is
`@datatug/query-graph-ui`, owned by the independent buildable `query-graph-ui` library.

| Profile                        | Scope                                                                                                                                                  |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| SQLite / PostgreSQL            | Individual `node-sql-parser` 5.4.0 builds; qualified SELECT, JOIN, CTE and subquery fixtures. This does not promise full native grammar compatibility. |
| TugQL text                     | Public `@dalgo/core` syntax tree, without bound values or schema resolution.                                                                           |
| TugQL YAML                     | Checked public YAML-to-text conversion, then the same syntax tree. Flat legacy queries receive a validated authoring envelope.                         |
| DuckDB / unknown native engine | Explicit unsupported-target diagnostic. No other-dialect fallback.                                                                                     |

The parser-only feasibility probe passed 23 of 24 cases. Its SQLite mixed
bracket/backtick quoting case is a known rejection. A parser rejection means
invalid or unsupported syntax; it does not establish that the native engine
would reject the query. PostgreSQL identifiers whose quote/case meaning the AST
does not retain remain unresolved. The core regression suite covers these
boundaries separately from product/browser acceptance.

Graphs contain scoped occurrences, CTE/derived dependencies, join types and
optional declared-FK provenance. Predicates, literals, values, column lineage and
source highlighting are excluded. Missing metadata produces explicit partial
output; supplied relation metadata may retain an unknown table/view kind.
Analysis never executes source/schema/seed/EXPLAIN or requests metadata/imports.

Each explicit operation gets one lazy worker and a ten-second termination
deadline. Source/query/authorization changes cancel pending work and revoke live
views. The checked sender transfers one bounded graph, then only lifecycle
messages; it stops five-second heartbeats on reverse revoke. CodeGrapher owns the
renderer and fifteen-second receiver lease. An explicitly downloaded/imported
file is a separate offline snapshot, with no connection or session authority.

The conformance vectors have identical canonical JSON values and array order
with CodeGrapher; JSON whitespace follows each repository's formatter. Validator
logic and exports match while each repository uses its canonical TypeScript format.
Source/unit checks, cross-origin candidate acceptance and hosted release proof
are distinct evidence.
