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
| PGlite / PostgreSQL | 0.5.12 / 18.6 |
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
- The shared Angular workspace uses pnpm 11.28.8, the latest pnpm 11 release.
  A pnpm 12.15.0 resolution attempt rejects the existing
  `@sneat/extension-contactus-contract@0.12.11` workspace peer reference.
  pnpm 11 resolves and installs the current shared packages. The standalone
  landing uses pnpm 12.15.0 successfully.
- Existing Git dependency revisions remain pinned integration inputs; an
  unreleased repository tip is not automatically a replacement for them.

The standalone landing uses Astro 7.4.2, `@astrojs/check` 0.9.12,
TypeScript 6.0.3 and Wrangler 4.154.0. Backend updates are maintained in
`datatug/querydock-go`, including Go 1.27.3 and a digest-pinned Debian 13
nonroot image.

These are source dependency selections. A successful build or dependency audit
does not establish that a version has been deployed.
