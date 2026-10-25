# Check summary reference browser harness

This builds the actual CheckSummaryLinkComponent, CheckSummaryApiService and DatatugApiService/Sneat API transport in a small Angular bootstrap. It uses a real IonRouterOutlet/IonicRouteStrategy and Firebase Auth emulator ID tokens. The auth-state adapter and login/Checks pages are explicitly reference fixtures; this is not full-app acceptance or a production sign-in test. No response is mocked.

Private harness-local scoped aliases import only the three required production leaf modules. Production aliases, entrypoints, dependencies and lockfiles are unchanged. The build rejects restricted AG dependencies in the complete module graph, external dependencies, and emitted chunks/assets, then writes SHA-256 hashes. The runner revalidates every served asset before binding. It serves no files outside that audited build and a bounded synthetic public configuration (passwords stay in the test process).

Build/audit without starting any listener:

```sh
NX_DAEMON=false wb run -- pnpm nx run check-summary-browser:build
NX_DAEMON=false wb run -- pnpm nx lint check-summary-browser
NX_DAEMON=false wb run -- pnpm nx run check-summary-browser:typecheck
```

The root owns the real backend on 127.0.0.1:18492 and Firebase Auth emulator on 127.0.0.1:18490. Root must first provide the ready JSON, a successful `/healthz`, and its backend ownership/teardown receipt. The default ready-file path is `/private/tmp/datatug-everywhere-summary-01a17328/browser-ready.json`; `DATATUG_SUMMARY_BROWSER_READY` can select another root-produced fixture. It contains only synthetic credentials and identifiers.

Only after the root authorizes startup:

```sh
DATATUG_SUMMARY_HARNESS_START=1 NX_DAEMON=false wb run -- pnpm nx run check-summary-browser:acceptance
```

The browser origin is `http://localhost:18491`, which the existing Go auth origin policy already admits. The listener remains bound to 127.0.0.1. No production origin policy is changed or bypassed.

Frontend owner: the DataTug Everywhere root Codex session, run `wb-20261025T130736.597785000Z`. The runner writes a PID-specific ownership record before binding 127.0.0.1:18491 and updates `coverage/check-summary-browser/resources.json` only after a successful bind, preserving an existing listener owner if a new startup fails. Teardown: send SIGTERM to the exact runner PID recorded in `resources.json` after confirming that PID owns 127.0.0.1:18491; the runner forwards it to Playwright and closes its listener in `finally`. An outer tool interruption can stop WB without reaching its Nx grandchildren, so do not infer teardown from that outer exit alone. The runner stops its frontend after tests; it never stops the independently owned backend/emulators.

The guarded real backend controls are POST `/test/reset`, `/test/revoke`, `/test/expire`, `/test/hold`, `/test/hold-state` and `/test/release`, each with `X-Summary-Test: 1`. Hold-state must report `{waiting:1}` before the browser leaves the page. Reset restores real service time and the original actor grant and releases holds.

Journeys cover anonymous sign-in return, current authorized reads, actual cached Ionic Back after grant revocation, a held real HTTP read aborted on leave, expiry, foreign actor/scope, sign-out, and explicit close. Screenshots and bounded request/status counts go under `coverage/check-summary-browser/`. Traces/videos are disabled so bearer headers are not persisted. `cliAcceptance` in the receipt is copied from root's ready-file evidence; it does not independently prove a CLI run.
