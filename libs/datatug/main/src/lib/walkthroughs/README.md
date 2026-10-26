# Walkthrough contracts (TypeScript)

Pure, framework-free mirror of `datatug-core/pkg/walkthrough`. It validates one
`walkthroughs/<id>/walkthrough.json` declaration and returns a typed definition
or structured recoverable issues, and it owns the /2 training declaration, the
source pins, the public story registry shape and the external checkpoint
envelope. It does not navigate, observe activity, record progress, run SQL or
Checks, mutate Work or render UI.

## Entry points

- `parseWalkthroughDeclaration(directoryId, bytes)` — ordinary /1 admission. A
  /2 document is a `newerClient` result, exactly as before /2 existed.
- `parseWalkthroughTrainingDeclaration(directoryId, bytes)` — the explicit /2
  entry point. Its `definition` is structurally valid only; owner authority
  still requires `resolveWalkthroughTraining`.
- `walkthroughProjection(definition)` / `walkthroughTrainingProjection(definition)`
  — the stable normalized views shared with the Go contract and the raw-byte
  conformance corpus.
- `walkthroughDeclarationPath(id)` — the exact project-relative location.
- `resolveWalkthroughTraining(declaration, source, authority, owners)` — binds
  the resolved source context and owner-admitted package, asset, Case and
  challenge identities. Missing adapter/context refuses; no bundle is exposed.
- `verifyAssetReferenceBytes(ref, bytes)` — exact length and SHA-256 before any
  parse.
- `parseWalkthroughStoryRegistryEntry` / `admitWalkthroughStoryChapter` — strict
  registry shape, then owner-established canonical immutable URL, public scope,
  pin agreement and chapter lookup. Admission returns a route descriptor, never
  an invented walkthrough URL.
- `parseWalkthroughCheckpointEnvelope` / `admitWalkthroughCheckpointEnvelope` —
  the closed envelope shape (the opaque `project` value is retained as its exact
  input text) and owner resolution into an independent snapshot.
- `matchWalkthroughCheckpointEnvelope` / `matchWalkthroughRetainedCompletion` —
  pure `consume`/`revisit`/`no-match` decisions with stable reasons. Consuming
  once, pause/scheduling, retained-completion storage and authority lifecycle
  remain runtime owner work.
- `admitAuthoredLocale(tag)` / `normalizeVisitorLocale(tag)` — the two pure
  BCP-47 entry points. Authored `/2` locale fields must be registered in the
  pinned IANA snapshots; visitor requests keep syntactically well-formed
  unknown values for the later exact / primary-language / fallback selection.
  Both enforce the 64-character bound, grammar, duplicate checks, preferred
  values, contextual extlang replacement, explicit-script/variant-order/private
  tail preservation and extension-singleton ordering. The returned canonical
  `tag` is the comparison key for rejecting colliding catalogue tags; no
  catalogue selection, timing or rendering happens here.
- `WalkthroughLocaleError` / `localeResultError` — the recoverable locale
  refusal shape and its independent issue snapshot.
- `WalkthroughIssueCode` / `WalkthroughContractError` — stable refusal codes and
  the single-issue error shape.
- `parseWalkthroughNarrativeSidecar(bytes)` — closed narrative sidecar schema 1
  shape, bounds, event/payload registry, presentation hints and sidecar-local
  references; returns a typed snapshot or structured issues.
- `parseWalkthroughMessageCatalogue(bytes)` — closed catalogue with stable keys,
  plain values and the 64 KiB file bound.
- `selectWalkthroughNarrativeLocale(...)` — exact / primary-language / fallback
  selection over the accepted locale profile; no Intl, browser language or
  network lookup.
- `admitWalkthroughNarrative(bundle, authority, owners, input)` — verifies every
  supplied byte pin, parses sidecar/catalogues, closes declaration/segment/
  event/actor/asset references, resolves Check/proposal/presentation-target
  bindings and accounts the 6 MiB / 64 KiB text budgets. The narrative owner
  extension composes the accepted a2 owner port; this is not a package loader.
  No timing, settled state, execution, grading or UI is constructed.

`sha256Hex` in `walkthrough-digest.ts` is a synchronous, dependency-free SHA-256
so the exact-byte revision is available without a Node built-in. The module
closure imports no Angular, DOM, player, worker, network or storage code.

## Pins and snapshots

A digest content pin identifies the exact declaration bytes, so wherever it
binds — resolution, registry admission, envelope admission and an active wait —
it must equal the parsed declaration digest itself. A shape-valid record whose
digest pin and declaration digest disagree is never admitted.

A parsed declaration, registry entry or envelope draft stays caller-owned and
mutable. Admission deep-snapshots every contract-owned input (chapters, steps,
target/condition mappings, references, pins and the envelope's project text) and
returns outputs that never alias caller structures. The opaque project identity
value is deliberately not copied: snapshotting it remains the trusted owner
adapter's responsibility.

## Boundaries

- `/1` only through `parseWalkthroughDeclaration`, `/2` only through
  `parseWalkthroughTrainingDeclaration`. Later majors are newer-client results
  for both entry points; `/1` rejects every /2-only field and `/2` refuses a /1
  document rather than down-converting it.
- An unknown target/condition `kind` is step-local `needs-newer`; its opaque
  body is discarded, and unrelated steps stay usable. In /2 a dialogue or
  challenge step keeps that policy for an unknown target/condition kind instead
  of becoming a fatal pairing error.
- Unknown step kinds and wrong /2 variant pairings reject the training package.
  A scripted-dialogue step requires `segmentId`, a `none` target, a
  `dialogue-finished` done and no capture/needs; a challenge step requires a
  challenge target, `challenge-passed` with exactly one whole-challenge
  checkpoint and no segmentId/capture.
- Captures may be produced only by `parameter-value`, `record-selected` and
  `incident-open`, and never by a /2 dialogue or challenge step.
- A captured `default` may be `null` only for the `incident` target's
  `incident` value. Unknown fields reject at every object level. Escaped lone
  surrogates become U+FFFD in values and keys, matching the Go contract.
  Character budgets count code points; byte budgets count exact input bytes.
- Positive integers keep their canonical decimal lexeme with no
  machine-integer cap, so `2^53`, the `uint64` boundary and larger values
  survive exactly. Fractions, exponents, signs, zero and `null` refuse.
- A `{ "walkthrough": "<id>" }` exit is checked against the ID grammar; the
  referenced walkthrough's existence and target asset existence are external
  caller context.

## Shared corpus

`fixtures/core-704501d/` contains byte-identical copies of the canonical /1
corpus at `704501dd1b46b2da330574b6bf8aa53a07a25a4d`.
`fixtures/core-9430537/` contains byte-identical copies of the separately
versioned /2 training corpus at `943053767769e9b44dda9eb701bd25703b03a574`,
including registry and envelope shape vectors. Each `provenance` file records
every file hash and its corpus hash; the training provenance also records the
unchanged base /1 corpus hash. The parity specs re-hash the checked-in bytes and
run every vector through the explicit entry point named by `operation`.

`fixtures/core-locale-70f5977/locale/` contains byte-identical copies of the
pinned locale tables, provenance and expected-value corpus from Core commit
`70f597790e19e8e61eec210112f0e9d544dfb795`. The narrative fixture directory
contains the byte-identical narrative/catalogue/closure corpus and provenance;
the parity spec re-hashes every raw byte file and runs the same complete
inventory offline. `walkthrough-locale-tables.ts` is
generated from that fixture by
`fixtures/generate-locale-tables.mjs`; the locale spec asserts the committed
table hash, every inventory and every grandfathered/redundant record without
reading a sibling checkout, the network or Intl.

Tests never read a sibling checkout or the network.
