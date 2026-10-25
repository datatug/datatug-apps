import { CHALLENGE_LIMITS } from './challenge-limits';
import { ChallengeRuntimeError } from './challenge-errors';

/** The fixture identity a published challenge revision pins. */
export interface ChallengeFixturePin {
  readonly sha256: string;
  readonly bytes: number;
}

const SHA256 = /^[a-f0-9]{64}$/u;

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest('SHA-256', copy.buffer);
  return [...new Uint8Array(digest)].map((part) => part.toString(16).padStart(2, '0')).join('');
}

/**
 * Refuses an oversized or unpinned fixture before a worker is started and
 * returns the single immutable snapshot the attempt will execute.
 *
 * The copy is taken exactly once, synchronously, at the runtime boundary. The
 * pin is checked against that copy and the same copy is later handed to the
 * worker, so a caller mutating its own buffer while the (asynchronous) hash is
 * in flight cannot change what is executed.
 */
export function snapshotChallengeFixture(
  fixture: Uint8Array,
  pin?: ChallengeFixturePin,
): Uint8Array | Promise<Uint8Array> {
  if (!(fixture instanceof Uint8Array))
    throw new ChallengeRuntimeError('fixture_bytes', 'The challenge fixture must be a byte array.');
  if (fixture.byteLength > CHALLENGE_LIMITS.fixtureBytes)
    throw new ChallengeRuntimeError('fixture_bytes', 'The challenge fixture exceeds the 10 MiB limit.');
  const snapshot = fixture.slice();
  if (pin === undefined) return snapshot;
  if (!SHA256.test(pin.sha256) || !Number.isSafeInteger(pin.bytes) || pin.bytes < 0)
    throw new ChallengeRuntimeError('fixture_hash', 'The challenge fixture pin is not a valid SHA-256 and byte length.');
  if (snapshot.byteLength !== pin.bytes)
    throw new ChallengeRuntimeError('fixture_bytes', 'The challenge fixture length differs from its pin.');
  return sha256Hex(snapshot).then((actual) => {
    if (actual !== pin.sha256)
      throw new ChallengeRuntimeError('fixture_hash', 'The challenge fixture hash differs from its pin.');
    return snapshot;
  });
}
