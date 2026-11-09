# QueryDock dependency versions

Checked against official npm, Go, Node.js and GitHub publisher metadata on
2026-10-27. Use current compatible published releases, pin browser engine assets,
and repeat the engine and application checks when updating them.

| Component | Selected version |
| --- | --- |
| Angular framework | 22.2.3 |
| Angular CLI and build tools | 22.2.4 |
| Ionic | 9.0.9 |
| Nx | 24.0.2 |
| CodeMirror SQL / view | 6.10.0 / 6.43.15 |
| PGlite / PostgreSQL | 0.5.15 / 18.6 |
| SQLite WASM | 3.54.1-build1 |
| DuckDB WASM package | 1.33.1-dev57.0 |
| Shared Sneat packages | 0.27.44 |
| Sentry | 11.9.0 |
| Wrangler | 4.154.0 |
| Node.js build runtime | 24.22.1, current Node 24 LTS patch |

Angular and Ionic already match their publishers' current releases. DuckDB's
official npm `latest` tag is `1.33.1-dev57.0`; its `next` channel is separate.
The versioned public DuckDB WASM URL and its verified digest stay paired with
that package.

The following constraints determine the newest usable versions:

- TypeScript stays at 6.0.3. Angular 22 requires TypeScript below 6.1, while
  the landing's Astro checker supports TypeScript 5 or 6. TypeScript 7 is
  outside these supported ranges.
- Apache Arrow stays at 17.0.0, matching the selected DuckDB WASM package's
  `^17.0.0` dependency and its exported Arrow types.
- Both the shared Angular workspace and standalone landing use pnpm 12.15.0.
  The workspace retains the current main branch's pnpm 12 lockfile bootstrap
  metadata; frozen installation verifies the combined pinned dependency graph.
  A fresh dependency resolution still encounters published `workspace:` peer
  references in existing Sneat packages; it is separate from a frozen install.
- Existing Git dependency revisions remain pinned integration inputs; an
  unreleased repository tip is not automatically a replacement for them.

The standalone landing uses Astro 7.4.2, `@astrojs/check` 0.9.12,
TypeScript 6.0.3 and Wrangler 4.154.0. Backend updates are maintained in
`datatug/querydock-go`, including Go 1.27.3 and a digest-pinned Debian 13
nonroot image.

These are source dependency selections. A successful build or dependency audit
does not establish that a version has been deployed.

Sentry 11 replaces `sendDefaultPii` with category-specific `dataCollection`
controls. The DataTug privacy wrapper explicitly disables automatic user,
cookie, HTTP, query, AI/MCP, database, queue and stack-context content collection;
its existing event, breadcrumb and span scrubbers still run before caller hooks.

Happy DOM 21.0.4 is patched only in the Node test environment to queue and
coalesce automatic `selectionchange` notifications as required by the
[Selection API](https://www.w3.org/TR/selection-api/#selectionchange-event).
The tracked native task supports cancellation on reset, abort and close;
explicit DOM event dispatch stays synchronous. This avoids reentering
CodeMirror 6.43.15 while it updates a selection. Production browser code is
unchanged. `selection-events.spec.ts` covers task timing, reentrancy, independent
documents, cancellation, fake timers and closed/replaced selections.

All CodeMirror consumers share the exact `@codemirror/view` module through a
workspace override. A mixed graph (editor wrapper at 6.43.15, `codemirror` basic
setup at 6.43.13) creates different keymap and gutter facets: mobile WebKit then
loses the default keyboard bindings and line-number setup. The singleton graph
regression checks both view and state across the actual wrapper, basic setup,
commands, language, lint, search, merge and theme packages. The original mobile
browser assertions remain unchanged.
