// The TugQL link format of `/try`: `https://datatug.app/try#tugql=<payload>`, where the payload is the unpadded
// base64url of gzip(UTF-8 query text). The query rides in the fragment, so it never reaches the server, a proxy or
// an analytics page URL (GA is given origin + path only; PostHog drops fragments). Same encoding family as the
// QueryDock snapshot hand-off (libs/querydock/src/lib/snapshot-transfer.ts), mirrored here because those helpers
// are bound to the snapshot format and its `#s=` prefix.

/** The fragment key of a TugQL link. */
export const TUGQL_LINK_KEY = 'tugql';
/** Largest fragment accepted, `#tugql=` included. */
export const TUGQL_LINK_FRAGMENT_MAX_CHARS = 64 * 1024;
/** Largest decoded query text, in UTF-8 bytes. */
export const TUGQL_LINK_TEXT_MAX_BYTES = 256 * 1024;

const PREFIX = `#${TUGQL_LINK_KEY}=`;
const ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

export type TugqlLinkFailure =
  | 'query-string'
  | 'fragment'
  | 'encoded-limit'
  | 'decoded-limit'
  | 'gzip'
  | 'utf8';

const MESSAGES: Record<TugqlLinkFailure, string> = {
  'query-string':
    'This link has a query string. A TugQL link carries the query only after #tugql=, with nothing after "?".',
  fragment:
    'This link is not a TugQL link. Use /try#tugql= followed by unpadded base64url gzip data.',
  'encoded-limit': 'This TugQL link is longer than the 64 KiB limit.',
  'decoded-limit': 'The query in this link is larger than the 256 KiB limit.',
  gzip: 'The query in this link is corrupt or cut short. Copy the whole link again.',
  utf8: 'The query in this link is not valid UTF-8 text.',
};

export class TugqlLinkError extends Error {
  constructor(readonly code: TugqlLinkFailure) {
    super(MESSAGES[code]);
    this.name = 'TugqlLinkError';
  }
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

function decodeBase64url(source: string): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9_-]+$/.test(source)) throw new TugqlLinkError('fragment');
  const remainder = source.length % 4;
  const last = ALPHABET.indexOf(source.at(-1) ?? '');
  if (
    remainder === 1 ||
    (remainder === 2 && (last & 15) !== 0) ||
    (remainder === 3 && (last & 3) !== 0)
  )
    throw new TugqlLinkError('fragment');
  const raw = atob(
    source.replaceAll('-', '+').replaceAll('_', '/') +
      '='.repeat((4 - remainder) % 4),
  );
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

function byteStream(
  bytes: Uint8Array<ArrayBuffer>,
  chunkSize: number,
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

/** Collects a stream up to `maximum` bytes, cancelling its producer on overflow. */
async function readBounded(
  stream: ReadableStream<Uint8Array>,
  maximum: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const reader = stream.getReader(),
    chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value.byteLength > maximum - length)
        throw new TugqlLinkError('decoded-limit');
      length += value.byteLength;
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel(error).catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/** The fragment (`#tugql=...`) that carries `text`. */
export async function encodeTugqlFragment(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  if (bytes.byteLength > TUGQL_LINK_TEXT_MAX_BYTES)
    throw new TugqlLinkError('decoded-limit');
  const compressed = await readBounded(
    byteStream(bytes, 16384).pipeThrough(new CompressionStream('gzip')),
    TUGQL_LINK_TEXT_MAX_BYTES * 2,
  );
  const fragment = PREFIX + encodeBase64url(compressed);
  if (fragment.length > TUGQL_LINK_FRAGMENT_MAX_CHARS)
    throw new TugqlLinkError('encoded-limit');
  return fragment;
}

/**
 * What the address carries: `undefined` when there is no `#tugql=` (an empty editor), the query text otherwise.
 * Throws TugqlLinkError for a query string, a malformed or oversized fragment, or a payload that is not gzip'd UTF-8.
 */
export async function decodeTugqlLink(
  search: string,
  hash: string,
): Promise<string | undefined> {
  if (search && search !== '?') throw new TugqlLinkError('query-string');
  if (hash.length > TUGQL_LINK_FRAGMENT_MAX_CHARS)
    throw new TugqlLinkError('encoded-limit');
  if (!hash || hash === '#') return undefined;
  if (!hash.startsWith(PREFIX)) throw new TugqlLinkError('fragment');
  const compressed = decodeBase64url(hash.slice(PREFIX.length));
  let decoded: Uint8Array;
  try {
    // Small compressed writes limit native expansion work between bounded output reads.
    decoded = await readBounded(
      byteStream(compressed, 64).pipeThrough(new DecompressionStream('gzip')),
      TUGQL_LINK_TEXT_MAX_BYTES,
    );
  } catch (error) {
    if (error instanceof TugqlLinkError) throw error;
    throw new TugqlLinkError('gzip');
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(decoded);
  } catch {
    throw new TugqlLinkError('utf8');
  }
}
