# Testing DataTug UI changes

Use focused unit tests and focused browser journeys while developing each behavior change. These must cover the changed path, including its loading, error, and navigation states where relevant.

When changing visible copy or selectors, search all browser and unit specs for the removed text or selectors. Update the affected assertions and run those focused specs before the final push.

Run lint through the owning Nx project target, such as `pnpm nx lint datatug-main` for library UI and `pnpm nx lint datatug-app` for app/E2E code. A direct ESLint command from the workspace root does not load every project's Angular rules and cannot substitute for these checks. For a file-only command, explicitly select that project's ESLint configuration.

For a group of related changes, keep them on one integration branch; lane branches merge into it locally without PRs, and only the one integration-to-main PR runs full CI (`rule:integration-branch-default-flow` in `sneat-co/backstage`). Run the required build and test checks against the final combined head before landing. Run focused browser and CLI journeys for the behavior changed by that branch. If the head changes after that run, rerun the affected focused checks against the new head.

There is no scheduled (nightly) CI run. Push, PR, and merge-group CI runs the offline browser and real-agent lanes and their deploy gate requires them together with build and unit tests; the optional live-API tests are the `e2e-postgres-ovdb` and `github-live-smoke` jobs of `ci.yml` (below). The read-only `e2e-fiddle-feedback` journey is a required live-service exception described below. Focused tests still run during development. Do not skip the required build and test gates.

## Keeping the suites fast

Unit tests (`datatug-main`, `datatug-semantic`) share one module graph per worker (`isolate: false`, `moduleSharing` in `vite.config.base.ts`): Angular, Ionic and the app's modules are evaluated once per worker instead of once per spec file, which used to be most of the suite's run time. Two consequences for spec authors:

- A spec file that calls `vi.mock`, `vi.doMock`, `vi.doUnmock` or `vi.resetModules` is found automatically and runs isolated, in the separate `test-isolated` target that `test` depends on. It is slower, so prefer TestBed providers, injected fakes and `vi.stubGlobal` over module mocks. `test-focused` runs any chosen files isolated, as before.
- A spec whose correctness depends on a stateful module singleton that an earlier file in the same worker could have changed declares that with a top-of-file `// @vitest-module-isolation` comment. It joins the same isolated run, exactly once, and the shared run excludes it; every other spec keeps sharing modules. Use this only for a real per-realm singleton, not as a general escape hatch. The challenge SQLite engine spec is the current case: `challenge-sqlite-engine.ts` caches one Emscripten module per JS realm by design, some grading specs grow that module's WASM memory, and the spec's first assertion pins a genuinely fresh 8 MiB cold start (`isolation` keeps the native 128 MiB growth ceiling, real 100 MiB allocation and 140 MiB refusal assertions unchanged). `libs/testing`'s `vite-config-base.spec.ts` guards the partition with generic fixtures and the real `datatug-main` files and target dependency.
- Every file starts from a clean set of shared globals: real timers, no stubbed globals or envs, no active spies, empty storage, the real `window.history` at `/`, and an empty body (`resetSharedGlobals` in `libs/testing`). Any other global a spec replaces (a `window` property, a prototype method) must be restored by that spec.

Shared test doubles live in `libs/datatug/main/src/lib/testing/` (for example `provideMockErrorLogger()`); reuse them instead of copying a mock into each spec. Domain fixtures stay in `*.spec-helper.ts` files next to the code they serve.

Most offline browser lanes retry a failed test once in CI. A test that passes on its retry is a flake to fix, not a pass to ignore: `flakyReporter` turns it into a warning on the run and a line in its summary. Lanes and tests that assert exact evidence (privacy, request budgets, negative controls) or talk to a live service keep `retries: 0`: a violation seen once must never pass on retry.

Browser lanes run their tests in parallel workers unless the tests share state that cannot be partitioned. Wait for the event an assertion depends on (a request, `networkidle`, a visible element) instead of `waitForTimeout`. Run a behaviour once in the browser where it can differ, and once elsewhere; for example, the per-dataset DemoDB matrix runs in Chromium only, while the OPFS and in-memory storage paths run in all three browsers.

## CI shape: one workflow on merge

A push to `main` starts `ci.yml` and nothing else (a contract test enforces this). Deployments are its `deploy-app`, `deploy-querydock` and `deploy-incidentius` jobs; `deploy*.yml` are their reusable bodies and the manual redeploy buttons. The optional live-API and path-conditional lanes are non-gating jobs, whose paths live in `.github/scripts/ci-path-lanes.py`; start one by hand with `gh workflow run ci.yml -f live_lane=<lane>`.

`e2e-fiddle-feedback` is a required read-only live-service exception. It reuses the same workflow's `datatug-app-production` artifact and the `querydock-candidate-production` artifact uploaded after QueryDock's deploy contract succeeds. The QueryDock candidate's tested source SHA must equal `GITHUB_SHA`; owned Workers serve both candidates. `feedback.spec.ts` with `DATATUG_FIDDLE_FEEDBACK_LIVE=1` covers QueryDock `/`, QueryDock `/sql/` and DataTug `/fiddle/import` in Chromium and WebKit: six required cases, one worker and zero retries.

The contract requires real PGlite execution and the real ImproveIt widget, message privacy and retained draft/theme assertions, native geometry checks, a native WebKit core-setting probe with JIT/Wasm enabled, and resource observations without added memory/PID pressure. Negative candidate controls must prevent fallback to healthy production. Each browser's JSON report must contain three executed cases with no skips, flakes or failures; `deploy-gate` requires the lane. It neither signs in nor submits feedback, and it retains existing deadlines and resource limits. Reports and traces support diagnosis; a live-service failure blocks the gate. These are required checks, not a claim of completed acceptance; execution on the combined candidate remains pending.

Rules that keep the run short:

- **One build per bundle.** `app-bundle-production` and `app-bundle-e2e-optimized` build the two shared bundles; lanes download them and serve them through the static preview (`DATATUG_E2E_PREBUILT`). A new lane reuses one of these unless it truly needs its own configuration.
- **One browser where behaviour cannot differ.** A suite runs in full in Chromium; other engines run a journey, unless the behaviour is engine-specific (OPFS and in-memory storage).
- **One provider in full.** Generic browser-provider behaviour runs in full on PostgREST; CouchDB, Supabase and libSQL get a smoke (configure, connect, read a page). Adapter semantics, including refusals, are tested in `dal-go/dalgo-http-adapters`.
- **Coverage only where it is read.** CI collects coverage only in `test-main-isolated`, for the compiler parity check; there are no thresholds. Run `pnpm nx test <project>` locally for a report.
- **One setup, many assertions.** Prefer a single journey test with `test.step` over a table of tests that each repeat sign-in and navigation.

## When CI does less

CI starts with a dependency-free classifier and its fixture tests. Three cases skip the application checks; the `build`, `test` and `deploy-gate` jobs still run and report that the checks are not applicable, and `deploy-gate` still requires them:

- **Documentation only.** Every changed path is a regular Markdown file under `docs/` or `spec/`, or at the repository root. Nothing builds, ships or tests from these files. `specscore spec lint` still runs. Any other path, a mode change or a symlink takes the full path. For a pull request the classifier covers the complete base-to-head change; for a push to `main` it starts at the last verified push.
- **Incidentius landing only.** Every changed path is under `landings/incidentius/`, optionally with documentation as above. No app project imports, builds or tests those files, so the `test` job runs only `nx run incidentius-landing:test` and `incidentius-landing:lint`, and on `main` the `deploy-incidentius` job deploys the landing while `deploy-app` skips: the app is neither rebuilt nor redeployed. The landing's shared inputs (`package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `nx.json`, the root ESLint config) are outside that directory, so a change to any of them takes the full path.
- **Verdict reused on merge.** A push to `main` whose parent's own push run went green, and whose tree a pull request run tested on top of that same parent tree, with `deploy-gate` and the bundle build passed (a job outside the gate may still be running or red: it is not re-run on `main`) (`.github/scripts/pr-verdict.py`). Pull request runs test GitHub's merge commit, so preflight records that tree and its base tree as the `tested-tree-<tree>-base-<base tree>` artifact, and both must match the merge. If `main` moved to another tree after that run, the parent has no green push run of its own (it failed, is still running, or was not the tip of its push), or the verdict lookup fails, the push is not reused and goes on to the docs-only check or a full run.

Deployment compares against the last **actual successful application deploy** receipt, uploaded only after the deploy job succeeds. It skips a deploy only if the whole deploy-to-tip difference is documentation, or documentation and the Incidentius landing; missing, expired or unverifiable receipts and ambiguous later runs deploy normally. The existing exact-head, current-main-tip and manual override rules still apply.

Pull requests, merge groups and pushes run the offline browser and real-agent lanes (Chromium app, Query mobile WebKit, checkout, demo SQLite, demo hand-off, real CouchDB/PostgREST browser providers, `journey`, card links) and `deploy-gate` requires them; none of them sends a request to demodb.dev (pinned files come from local fixtures, see `apps/datatug-app/e2e/README.md`). The browser-provider lane runs the real production TypeScript provider journeys in Chromium against loopback-only CouchDB 3.5 and PostgreSQL 17/PostgREST 16.5 Docker services it owns, plus a Supabase-style Kong 3.9.3 gateway in front of a dedicated capped PostgREST 16.5 instance, and a digest-pinned `ghcr.io/tursodatabase/libsql-server` 0.24.33 build with ephemeral Ed25519 reader tokens, needs Docker Compose and a Java runtime for the Firestore emulator, and runs unconditionally (not `nx affected`) with retries 0. Kong is an optional current Supabase gateway, not a claim about every hosted or default deployment. The one journey test that needs a third-party service, J2b "with network" (the real agent fetches countriesnow.space), is tagged `@live-network`: the gated journey run leaves it out, and a separate `continue-on-error` step of the same job runs it with `DATATUG_E2E_LIVE_NETWORK=1`, so an outage of that service never blocks landing or deployment. Tag any new test that needs a live third-party service the same way; the required read-only `e2e-fiddle-feedback` exception above runs its tagged test explicitly with its own live flag. The read-only PostgreSQL-through-OpenVaultDB test (`cloud.openvaultdb.com`) is the `e2e-postgres-ovdb` job of `ci.yml`, run manually (`live_lane`) or on a push to `main` that touches the OVDB/PostgreSQL code, its spec or its config (path-filtered), never on a pull request. Runs are serialized and never cancelled mid-run, Playwright retries 0, each test has a request budget (`DEMODB_E2E_MAX_OVDB_REQUESTS`, 40) and the first HTTP 429 or Cloudflare block page (such as error 1027) stops the run. It is not a required check and not in `deploy-gate`, so it never blocks landing or deployment; a failure shows red on the job only and the run stays green. Run focused browser and CLI journeys for the behavior changed by a branch against its final head.

The AdventureWorks in-browser journey (download through the chunked gzip parts, verify, open, read, edit, reload, Reset) is the `e2e-demo-sqlite-adventureworks` job of `ci.yml`, in Chromium only, because the file is 126.8 MB unpacked and is downloaded twice. It runs on a pull request and on a push to `main` only when demo SQLite code, its catalog, the DemoDB guard or fixtures, the lane itself or the dependencies changed, and by hand; never on a schedule, and it is not part of `deploy-gate`. It sends no request to a DemoDB host: the gzip parts come from the `demo-db/adventureworks` GitHub repository (`apps/datatug-app/e2e/README.md`, "DemoDB fixtures"). When you change demo SQLite code, run `pnpm nx run datatug-app:e2e-demo-sqlite-adventureworks` locally.

Every GitHub repository the e2e suites read is pinned in ONE place, `apps/datatug-app/e2e/github-pins.json`
(see `apps/datatug-app/e2e/README.md`, "GitHub checkouts"). The browser lanes (Chromium app, Query mobile WebKit,
demo SQLite) read the demo project at pin `demo-browser` (the validated catalog revision: required creation dates on
every query definition and the server-comparison query the showcase specs read); the independent chart sources
journey (`showcase-independent-sources.spec.ts`) runs
through `datatug-app:e2e-showcase-independent` at pin `demo-independent`; the real-agent journey and card-link jobs
check out pin `demo-agent`. The guard answers `api.github.com`, `raw.githubusercontent.com` and `cdn.jsdelivr.net`
from shallow checkouts of those commits and fails a test whose GitHub request reaches the network or names a commit
or branch no pin answers. The one lane that reads the real GitHub, and checks every pin still exists there, is
the `github-live-smoke` job of `ci.yml` (push to `main`, or by hand with `live_lane`). The demo SQLite job includes the edited-copy
Board to Query acceptance in its three-browser suite. The demo catalog admits the relative bundled Chinook asset and
rights sidecar; the app serves those exact checked bytes and the real SQLite worker executes them. The standalone
`/demo/sqlite` import and comparison baseline still use their declared public URLs, served from the same checked-in
bundled bytes only in focused browser journeys. Bump a pin deliberately, together with the specs that read it.

## Project Meanings acceptance

Run `DATATUG_BIN=/absolute/path/to/current/datatug wb run -- pnpm nx run datatug-app:e2e-meanings` with a CLI that supports the Meanings catalog/change endpoints and canonical query references. The app build may require `GH_TOKEN` for its verified release dependency; keep the token in the environment. This focused lane owns an isolated browser, app server, temporary Git project, agent port and foreground CLI child, and removes them on teardown. Its dedicated configuration and fixture own the temporary Git project, agent and teardown; CI supplies the same verified CLI pin as the general real-agent journey.

The required `journey` CI job runs this owning target with its checksum-verified
`DATATUG_CLI_REF` (`v0.135.4`) alongside the native query-folder, public OVDB
connection and Incident management journeys. Session continuity retains its
separate pin and fixture on `v0.133.0`. This wiring is separate from an
actual passing exact-head browser receipt.

The journey creates an entity and field through the UI, cold-reloads both, checks the list-to-field deep link, saves an exact canonical reference through the real query API, and checks the disabled Delete action and provider rejection. After removing that query reference, Delete stays unavailable because this native provider cannot verify all retained history. The journey asserts the server refuses deletion and leaves the saved field unchanged. It records screenshots of the list, persisted field, reference-protected field and history-unverified field. The reference setup exercises the real persistence API; the semantic picker is covered separately by focused unit tests.
