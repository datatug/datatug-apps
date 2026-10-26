# Ordinary walkthrough `/1` contract (TypeScript)

Pure, framework-free mirror of
`datatug-core/pkg/walkthrough`. It validates one
`walkthroughs/<id>/walkthrough.json` declaration and returns a typed definition
or structured recoverable issues. It does not navigate, observe activity,
record progress, run SQL/Checks or render UI.

## Entry points

- `parseWalkthroughDeclaration(directoryId, bytes)` — the only parser. The
  result's `definition` is present only when `accepted` is true.
- `walkthroughProjection(definition)` — the stable normalized view shared with
  the Go contract and the raw-byte conformance corpus.
- `walkthroughDeclarationPath(id)` — the exact project-relative location.
- `WalkthroughIssueCode` / `WalkthroughContractError` — stable refusal codes and
  the single-issue error shape.

`sha256Hex` in `walkthrough-digest.ts` is a synchronous, dependency-free SHA-256
so the exact-byte revision is available without a Node built-in. The module
closure imports no Angular, DOM, player, worker, network or storage code.

## Boundaries

- `/1` only. Any other schema major is a newer-client result; `/2`-only fields
  in a `/1` file are fatal unknown fields.
- An unknown target/condition `kind` is step-local `needs-newer`; its opaque
  body is discarded, and unrelated steps stay usable. A `/2` discriminator in a
  `/1` file follows the same rule.
- Captures may be produced only by `parameter-value`, `record-selected` and
  `incident-open`. An unknown condition may carry a capture under the
  parent-agreed precedence, but exposes no executable producer and emits no
  value. Later known targets keep their mandatory literal defaults.
- A captured `default` may be `null` only for the `incident` target's
  `incident` value.
- Unknown fields reject at every object level. Escaped lone surrogates become
  U+FFFD in values and keys, matching the Go contract. Character budgets count
  code points; byte budgets count exact input bytes.
- A `{ "walkthrough": "<id>" }` exit is checked against the ID grammar; the
  referenced walkthrough's existence in the same project is external caller
  context. Target asset existence/readability is also external.

## Shared corpus

`fixtures/core-704501d/` contains byte-identical copies of the canonical Core
corpus at `704501dd1b46b2da330574b6bf8aa53a07a25a4d`. `provenance.json` records
every file hash and the corpus hash; `walkthrough-parity.spec.ts` re-hashes the
checked-in bytes and runs every vector. Tests never read a sibling checkout or
the network.
