/**
 * The approved execution limits for a disposable challenge attempt. These are
 * runtime constants, not manifest defaults: a manifest cannot relax them.
 *
 * The engine's 128 MiB ceiling is a WebAssembly linear-memory maximum, not an
 * SQLite `PRAGMA` allocator hint. See `challenge-sqlite-engine.ts`.
 */
export const CHALLENGE_LIMITS = Object.freeze({
  fixtureBytes: 10 * 1024 * 1024,
  sqlBytes: 64 * 1024,
  fixtureTimeMs: 10_000,
  submissionTimeMs: 60_000,
  resultRows: 1000,
  resultColumns: 40,
  resultBytes: 1024 * 1024,
  wasmMemoryBytes: 128 * 1024 * 1024,
  wasmInitialMemoryBytes: 8 * 1024 * 1024,
});

/** The exact engine a graded attempt is pinned to. */
export const CHALLENGE_ENGINE = Object.freeze({
  package: '@sqlite.org/sqlite-wasm',
  packageVersion: '3.54.1-build1',
  sqliteVersion: '3.54.1',
  wasmMemoryPages: CHALLENGE_LIMITS.wasmMemoryBytes / 65536,
  wasmInitialMemoryPages: CHALLENGE_LIMITS.wasmInitialMemoryBytes / 65536,
});

/**
 * Structural limits pinned by the published challenge contract
 * (`datatug-core/pkg/challenge/limits.go` at commit 0f250aa). A manifest cannot
 * relax them, and every decoded array is bounded before it is validated.
 */
export const CHALLENGE_MANIFEST_LIMITS = Object.freeze({
  definitionBytes: 4 * 1024 * 1024,
  fixtureBytes: CHALLENGE_LIMITS.fixtureBytes,
  sqlBytes: CHALLENGE_LIMITS.sqlBytes,
  resultRows: CHALLENGE_LIMITS.resultRows,
  resultColumns: CHALLENGE_LIMITS.resultColumns,
  maxRevision: 1_000_000,
  maxChallengeIdLength: 64,
  maxTables: 16,
  maxColumns: 40,
  maxParts: 32,
  maxCases: 16,
  maxHints: 20,
  maxReferenceSolutions: 32,
  maxStructuredFields: 16,
  maxStructuredOptions: 64,
  maxQueryIds: 16,
  maxFixtureRuns: 4,
});
