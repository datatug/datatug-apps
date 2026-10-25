import type { ChallengeEngine, ChallengeManifest } from './challenge-contract';
import { refuseChallenge } from './challenge-contract-error';
import { sha256Hex } from './challenge-fixture-pin';
import {
  loadChallengeManifest,
} from './challenge-manifest';
import { canonicalManifestJson } from './challenge-wire';
import { deepEqual } from './challenge-validator';

/**
 * A manifest whose schema, references and fixture pins have all been verified.
 * It holds private, deep-frozen copies of the definition graph and the fixture
 * bytes: mutating caller buffers or objects after `open` cannot change what an
 * attempt executes or how it is graded.
 */
export interface OpenedChallengeBundle {
  readonly manifest: ChallengeManifest;
  readonly definitionDigest: string;
  /** Returns a defensive copy of one verified fixture snapshot. */
  fixture(id: string): Uint8Array | undefined;
  /** The pinned fixture IDs in deterministic order. */
  fixtureIDs(): readonly string[];
  hasFixture(id: string): boolean;
  fixtureBytesEqual(id: string, other: Uint8Array): boolean;
  /** Refuses a runtime whose exact engine differs from the manifest pin. */
  requireEngine(engine: ChallengeEngine): void;
}

const UTF8 = new TextEncoder();

/**
 * Verifies every pinned fixture byte before returning an attempted definition.
 * A refused open returns no bundle, so no attempt or completion can be created
 * from it. This is Core's `Open` with an asynchronous browser SHA-256.
 *
 * Every snapshot is taken synchronously before the first `await`: the
 * definition bytes, the parsed/frozen manifest graph and every fixture buffer.
 * Hashing therefore reads exactly the bytes that are stored in the bundle, even
 * if the caller mutates any of its inputs while SHA-256 is in flight.
 */
export async function openChallengeBundle(
  definitionBytes: Uint8Array,
  fixtures: Readonly<Record<string, Uint8Array>>,
): Promise<OpenedChallengeBundle> {
  if (!(definitionBytes instanceof Uint8Array)) {
    return refuseChallenge(
      'invalid_manifest',
      'manifest',
      'must be a byte array',
    );
  }
  const definition = definitionBytes.slice();
  const manifest = loadChallengeManifest(definition);
  const snapshots = snapshotFixtures(manifest, fixtures);
  return verifiedBundle(manifest, snapshots);
}

/**
 * Opens a manifest that was already decoded from `definitionBytes`. The bytes
 * remain the authority: a manifest object that disagrees with them is refused,
 * so a caller cannot pair verified fixture pins with a different manifest.
 */
export async function openLoadedChallengeBundle(
  manifest: ChallengeManifest,
  definitionBytes: Uint8Array,
  fixtures: Readonly<Record<string, Uint8Array>>,
): Promise<OpenedChallengeBundle> {
  if (!(definitionBytes instanceof Uint8Array)) {
    return refuseChallenge(
      'invalid_manifest',
      'manifest',
      'must be a byte array',
    );
  }
  const definition = definitionBytes.slice();
  const loaded = loadChallengeManifest(definition);
  if (!deepEqual(manifest, loaded)) {
    return refuseChallenge(
      'definition_bytes_mismatch',
      'manifest',
      'the decoded manifest disagrees with the definition bytes',
    );
  }
  const snapshots = snapshotFixtures(loaded, fixtures);
  return verifiedBundle(loaded, snapshots);
}

/** Synchronous guard: all fixture bytes exist, are arrays and match their pins. */
function snapshotFixtures(
  manifest: ChallengeManifest,
  fixtures: Readonly<Record<string, Uint8Array>>,
): ReadonlyMap<string, Uint8Array> {
  const pinned = new Set(
    manifest.fixtureSuite.fixtures.map((fixture) => fixture.id),
  );
  for (const id of Object.keys(fixtures)) {
    if (!pinned.has(id)) {
      refuseChallenge(
        'fixture_unknown',
        `fixtures.${id}`,
        'no revision pin exists for these bytes',
      );
    }
  }
  const snapshots = new Map<string, Uint8Array>();
  for (const fixture of manifest.fixtureSuite.fixtures) {
    if (!Object.prototype.hasOwnProperty.call(fixtures, fixture.id)) {
      refuseChallenge(
        'fixture_missing',
        `fixtures.${fixture.id}`,
        'pinned fixture bytes are unavailable',
      );
    }
    const data = fixtures[fixture.id];
    if (!(data instanceof Uint8Array)) {
      refuseChallenge(
        'fixture_bytes',
        `fixtures.${fixture.id}`,
        'fixture bytes must be a byte array',
      );
    }
    const snapshot = data.slice();
    if (snapshot.byteLength !== fixture.bytes) {
      refuseChallenge(
        'fixture_bytes',
        `fixtures.${fixture.id}`,
        `observed ${String(snapshot.byteLength)} bytes, pinned ${String(fixture.bytes)}`,
      );
    }
    snapshots.set(fixture.id, snapshot);
  }
  return snapshots;
}

async function verifiedBundle(
  manifest: ChallengeManifest,
  snapshots: ReadonlyMap<string, Uint8Array>,
): Promise<OpenedChallengeBundle> {
  // Hash the same already-taken copies that the bundle will execute.
  for (const fixture of manifest.fixtureSuite.fixtures) {
    const snapshot = snapshots.get(fixture.id);
    if (snapshot === undefined) {
      return refuseChallenge(
        'fixture_missing',
        `fixtures.${fixture.id}`,
        'pinned fixture bytes are unavailable',
      );
    }
    const observed = await sha256Hex(snapshot);
    if (observed !== fixture.sha256) {
      refuseChallenge(
        'fixture_hash',
        `fixtures.${fixture.id}`,
        'SHA-256 differs from the revision pin',
      );
    }
  }

  const ids = [...snapshots.keys()].sort();
  const chunks: Uint8Array[] = [
    UTF8.encode(canonicalManifestJson(manifest)),
  ];
  const pinned = new Map(
    manifest.fixtureSuite.fixtures.map((fixture) => [fixture.id, fixture]),
  );
  for (const id of ids) {
    const fixture = pinned.get(id);
    if (fixture === undefined) {
      return refuseChallenge(
        'fixture_unknown',
        `fixtures.${id}`,
        'no revision pin exists for these bytes',
      );
    }
    chunks.push(
      new Uint8Array([0]),
      UTF8.encode(id),
      new Uint8Array([0]),
      UTF8.encode(fixture.sha256),
    );
  }
  const definitionDigest = await sha256Hex(concatenate(chunks));

  const frozen = deepFreeze(manifest);
  return {
    manifest: frozen,
    definitionDigest,
    fixture: (id: string): Uint8Array | undefined => {
      const data = snapshots.get(id);
      return data === undefined ? undefined : data.slice();
    },
    fixtureIDs: (): readonly string[] => [...ids],
    hasFixture: (id: string): boolean => snapshots.has(id),
    fixtureBytesEqual: (id: string, other: Uint8Array): boolean => {
      const data = snapshots.get(id);
      return data !== undefined && bytesEqual(data, other);
    },
    requireEngine: (engine: ChallengeEngine): void => {
      if (
        engine.package !== frozen.engine.package ||
        engine.version !== frozen.engine.version ||
        engine.sqliteVersion !== frozen.engine.sqliteVersion
      ) {
        refuseChallenge(
          'unsupported_engine',
          'engine',
          'runtime engine does not match the revision pin',
        );
      }
    },
  };
}

/**
 * Deeply freezes the accepted manifest graph, including parts, oracles, typed
 * cells, pins, selections and validators. `Object.freeze` is shallow, and a
 * caller could otherwise mutate a nested oracle after validation.
 */
export function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null) return value;
  if (!Object.isFrozen(value)) Object.freeze(value);
  for (const key of Object.keys(value)) {
    deepFreeze((value as unknown as Record<string, unknown>)[key]);
  }
  return value;
}

function concatenate(chunks: readonly Uint8Array[]): Uint8Array {
  let length = 0;
  for (const chunk of chunks) length += chunk.byteLength;
  const result = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

function bytesEqual(left: Uint8Array, right: Uint8Array): boolean {
  if (left.byteLength !== right.byteLength) return false;
  for (let index = 0; index < left.byteLength; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}
