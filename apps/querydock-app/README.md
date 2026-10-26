# QueryDock app

> **Web UI:** follow the [Sneat web UI bible](https://github.com/sneat-co/sneat-specs/blob/main/standards/frontend-ux/README.md).

Independent Angular/Ionic zoneless app: `pnpm nx build querydock-app --configuration=production`. Build output is `dist/apps/querydock-app/browser`; all bundle URLs use `/_querydock/` and the app base is `/sql/`. The later edge dispatcher owns `/sql/*` and maps `/_querydock/*` to this build's asset root. This scaffold does not deploy routes or alter DataTug hostnames.

Task 1 entry is a cold `/sql/` page load; query selection stays on the same page and updates its active snapshot ID. It displays a SQLite 3.54.1 sample matching the existing installed WASM package. There are no writes, submit action or execution spinner at this stage. The real SQLite adapter is available as a lazy worker factory in the shared library. Workspace execution controls, PostgreSQL default/DuckDB adapters, IndexedDB drafts and full workspace tools arrive in later approved tasks. The preview makes those limits visible.

The portable contract comes from `@datatug/querydock`. The later workspace composition reuses DataTug's SQL editor and result grid through shared libraries, rather than copying its project query page. No authentication, billing or tracking providers are bootstrapped here.
