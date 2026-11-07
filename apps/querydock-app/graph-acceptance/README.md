# Explicit cross-origin graph acceptance

`querydock-app:e2e-query-graph` is separate from default spec discovery. It starts
no servers or builds. The bounded acceptance owner supplies already running
candidate producers and a read-only CodeGrapher browser distribution:

| Input                                  | Meaning                                                                                                 |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `QUERY_GRAPH_QUERYDOCK_ORIGIN`         | Owned loopback HTTP server for the real QueryDock candidate.                                            |
| `QUERY_GRAPH_DATATUG_ORIGIN`           | Owned loopback HTTP server for the real DataTug candidate.                                              |
| `QUERY_GRAPH_RECEIVER_ARTIFACT`        | Absolute directory with the exact receiver `index.html`, emitted `_headers` and assets.                 |
| `QUERY_GRAPH_RECEIVER_ARTIFACT_SHA256` | SHA-256 of sorted `relative-path + NUL + SHA256(file-bytes) + newline` records for every artifact file. |
| `DATATUG_E2E_GITHUB_FAKE`              | Existing pinned demo-project checkout used by the DataTug offline suites.                               |
| `QUERY_GRAPH_ACCEPTANCE_OUTPUT`        | Optional owned Playwright output directory.                                                             |

Missing/mismatched inputs fail acceptance; no case is skipped and no request
falls back to production. Playwright routes actual candidates at the three real
HTTPS product origins and applies the receiver's emitted headers. JSON traces
and phase receipts must retain the participating source/build identities.

The two journeys cover QueryDock in mobile WebKit and the actual DataTug query
page in Chromium. SQL UI uses SQLite once per host; distinct DataTug TugQL
text/YAML paths retain adapter coverage. The suite checks native Cancel,
keyboard/theme/language, the real renderer, retained drafts, explicit download
and cold/live-to-file import, broken-candidate framing and unattended receiver
lease expiry. Parser grammar/profile coverage remains in core unit tests.

These are test definitions, not a claim that this candidate has passed or shipped.
