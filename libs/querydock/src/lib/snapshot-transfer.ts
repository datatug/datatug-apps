import {
  importSnapshot,
  exportSnapshot,
  validateSnapshot,
} from './snapshot-codec';
import { QUERYDOCK_ENGINE_VERSIONS } from './engine-versions';
import { SNAPSHOT_MAX_BYTES, type QueryDockSnapshot } from './snapshot';
export const SNAPSHOT_FRAGMENT_MAX_CHARS = 128 * 1024;
/** Full fragment includes '#s='; this is the largest corresponding compressed body. */
export const SNAPSHOT_COMPRESSED_MAX_BYTES = Math.floor(
  ((SNAPSHOT_FRAGMENT_MAX_CHARS - 3) * 3) / 4,
);
type TransferFailure =
  'fragment' | 'encoded-limit' | 'compressed-limit' | 'decoded-limit' | 'gzip';
const messages: Record<TransferFailure, string> = {
  fragment:
    'Invalid snapshot fragment. Use only #s= followed by unpadded base64url gzip data.',
  'encoded-limit':
    'Snapshot link exceeds the 128 KiB encoded limit. Download snippet JSON in QueryDock and import it here.',
  'compressed-limit': 'Compressed snapshot exceeds the snapshot link limit.',
  'decoded-limit':
    'Snapshot exceeds the 512 KiB UTF-8 limit. The link was not imported.',
  gzip: 'Invalid, corrupt or truncated gzip snapshot. Import a complete JSON file instead.',
};
export class SnapshotTransferError extends Error {
  constructor(readonly code: TransferFailure) {
    super(messages[code]);
  }
}
function pinned(snapshot: QueryDockSnapshot): QueryDockSnapshot {
  if (snapshot.engineVersion !== QUERYDOCK_ENGINE_VERSIONS[snapshot.engine])
    throw new Error(
      `Unsupported ${snapshot.engine} engine version. Import a snapshot using the bundled pinned version.`,
    );
  return snapshot;
}
/** File and fragment admission share fatal UTF-8, strict JSON, schema and engine pins. */
export function importTransferSnapshot(
  source: string | Uint8Array,
): QueryDockSnapshot {
  return pinned(importSnapshot(source));
}
/** Collect only a bounded stream, cancelling its producer on overflow, error or navigation. */
export async function readBoundedTransfer(
  stream: ReadableStream<Uint8Array>,
  maximum: number,
  overflow: 'compressed-limit' | 'decoded-limit',
  signal?: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
  if (
    !Number.isSafeInteger(maximum) ||
    maximum < 1 ||
    maximum > SNAPSHOT_MAX_BYTES
  )
    throw new RangeError('Invalid transfer output bound.');
  const reader = stream.getReader(),
    chunks: Uint8Array[] = [];
  let length = 0;
  const cancel = () => {
    void reader.cancel(signal?.reason).catch(() => undefined);
  };
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    signal?.throwIfAborted();
    while (true) {
      const { done, value } = await reader.read();
      signal?.throwIfAborted();
      if (done) break;
      if (value.byteLength > maximum - length)
        throw new SnapshotTransferError(overflow);
      length += value.byteLength;
      chunks.push(value);
    }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return bytes;
  } catch (error) {
    await reader.cancel(error).catch(() => undefined);
    throw error;
  } finally {
    signal?.removeEventListener('abort', cancel);
    reader.releaseLock();
  }
}
function byteStream(
  bytes: Uint8Array<ArrayBuffer>,
  chunkSize = 16384,
): ReadableStream<BufferSource> {
  let offset = 0;
  return new ReadableStream<BufferSource>({
    pull(controller) {
      if (offset === bytes.byteLength) {
        controller.close();
        return;
      }
      const end = Math.min(offset + chunkSize, bytes.byteLength);
      controller.enqueue(bytes.subarray(offset, end));
      offset = end;
    },
  });
}
function encodeBase64url(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += 4096)
    parts.push(String.fromCharCode(...bytes.subarray(i, i + 4096)));
  return btoa(parts.join(''))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
}
function decodeBase64url(fragment: string): Uint8Array<ArrayBuffer> {
  // Check the original ASCII envelope before parsing, decoding or allocating compressed bytes.
  if (fragment.length > SNAPSHOT_FRAGMENT_MAX_CHARS)
    throw new SnapshotTransferError('encoded-limit');
  if (!/^#s=[A-Za-z0-9_-]+$/.test(fragment))
    throw new SnapshotTransferError('fragment');
  const source = fragment.slice(3),
    remainder = source.length % 4;
  const alphabet =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const last = alphabet.indexOf(source.at(-1) ?? '');
  if (
    remainder === 1 ||
    (remainder === 2 && (last & 15) !== 0) ||
    (remainder === 3 && (last & 3) !== 0)
  )
    throw new SnapshotTransferError('fragment');
  const size = Math.floor((source.length * 3) / 4);
  if (size > SNAPSHOT_COMPRESSED_MAX_BYTES)
    throw new SnapshotTransferError('compressed-limit');
  const raw = atob(
    source.replaceAll('-', '+').replaceAll('_', '/') +
      '='.repeat((4 - remainder) % 4),
  );
  const bytes = new Uint8Array(size);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}
export type SnapshotFragmentTransfer =
  | {
      readonly kind: 'fragment';
      readonly fragment: string;
      readonly json: string;
    }
  | {
      readonly kind: 'download';
      readonly reason: 'fragment-too-large';
      readonly json: string;
    };
/** The fallback is complete canonical JSON within the same import bound, never a truncated transfer. */
export async function encodeSnapshotFragment(
  value: unknown,
  signal?: AbortSignal,
): Promise<SnapshotFragmentTransfer> {
  signal?.throwIfAborted();
  const snapshot = pinned(validateSnapshot(value)),
    json = exportSnapshot(snapshot),
    bytes = new TextEncoder().encode(json);
  // The native pipe writes and reads concurrently; awaiting a writer before reading would deadlock.
  try {
    const stream = byteStream(bytes).pipeThrough(
      new CompressionStream('gzip'),
      { signal },
    );
    const compressed = await readBoundedTransfer(
      stream,
      SNAPSHOT_COMPRESSED_MAX_BYTES,
      'compressed-limit',
      signal,
    );
    signal?.throwIfAborted();
    const fragment = '#s=' + encodeBase64url(compressed);
    if (fragment.length > SNAPSHOT_FRAGMENT_MAX_CHARS)
      return { kind: 'download', reason: 'fragment-too-large', json };
    return { kind: 'fragment', fragment, json };
  } catch (error) {
    if (signal?.aborted) throw error;
    if (
      error instanceof SnapshotTransferError &&
      error.code === 'compressed-limit'
    )
      return { kind: 'download', reason: 'fragment-too-large', json };
    throw error;
  }
}
/** Native gzip verifies the single-member format, CRC32, ISIZE and complete trailer. */
export async function decodeSnapshotFragment(
  fragment: string,
  signal?: AbortSignal,
): Promise<QueryDockSnapshot> {
  signal?.throwIfAborted();
  const compressed = decodeBase64url(fragment);
  let decoded: Uint8Array;
  try {
    // Small compressed writes limit native expansion work between bounded output reads.
    const stream = byteStream(compressed, 64).pipeThrough(
      new DecompressionStream('gzip'),
      { signal },
    );
    decoded = await readBoundedTransfer(
      stream,
      SNAPSHOT_MAX_BYTES,
      'decoded-limit',
      signal,
    );
  } catch (error) {
    if (signal?.aborted || error instanceof SnapshotTransferError) throw error;
    throw new SnapshotTransferError('gzip');
  }
  signal?.throwIfAborted();
  return importTransferSnapshot(decoded);
}
