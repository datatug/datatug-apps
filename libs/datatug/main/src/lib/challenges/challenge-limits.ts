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
