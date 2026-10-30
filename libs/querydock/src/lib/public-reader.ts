import { importSnapshot, snapshotDigest } from './snapshot-codec';
import { SNAPSHOT_MAX_BYTES } from './snapshot';
import { QUERYDOCK_ENGINE_VERSIONS } from './engine-versions';
import { parseStrictJson } from './strict-json';
export interface PublicationReceipt {
  readonly id: string;
  readonly revision: number;
  readonly digest: string;
  readonly canonicalUrl: string;
}
export interface PinnedPublicationReference {
  readonly id: string;
  readonly revision: number;
  readonly digest: string;
}
export const PUBLIC_ID = /^[A-Za-z0-9_-]{16,128}$/;
export function receipt(value: unknown): PublicationReceipt {
  if (!value || typeof value !== 'object')
    throw new Error('Invalid save receipt.');
  const data = value as Record<string, unknown>;
  const { id, revision, digest, canonicalUrl } = data;
  if (
    typeof id !== 'string' ||
    !PUBLIC_ID.test(id) ||
    !Number.isSafeInteger(revision) ||
    (revision as number) < 1 ||
    typeof digest !== 'string' ||
    !/^[a-f0-9]{64}$/.test(digest) ||
    canonicalUrl !== `https://querydock.run/sql/${id}/${revision}`
  )
    throw new Error('Invalid save receipt.');
  return { id, revision: revision as number, digest, canonicalUrl };
}
export class PublicationApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly guidance: string,
  ) {
    super(`${code}${guidance ? ': ' + guidance : ''}`);
  }
}
export async function boundedJson(
  response: Response,
  signal?: AbortSignal,
): Promise<unknown> {
  if (!response.body) throw new Error('Empty API response.');
  const reader = response.body.getReader(),
    chunks: Uint8Array[] = [];
  let length = 0;
  const abort = () => {
    void reader.cancel(signal?.reason).catch(() => undefined);
  };
  signal?.addEventListener('abort', abort, { once: true });
  try {
    signal?.throwIfAborted();
    while (true) {
      signal?.throwIfAborted();
      const { value, done } = await reader.read();
      signal?.throwIfAborted();
      if (done) break;
      length += value.byteLength;
      if (length > SNAPSHOT_MAX_BYTES + 8192)
        throw new Error('API response too large.');
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel(error).catch(() => undefined);
    throw error;
  } finally {
    signal?.removeEventListener('abort', abort);
    reader.releaseLock();
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return parseStrictJson(
    new TextDecoder('utf-8', { fatal: true }).decode(bytes),
  );
}
export async function checkResponse(
  response: Response,
  signal?: AbortSignal,
): Promise<void> {
  if (response.ok) return;
  let code = `http_${response.status}`,
    guidance = '';
  try {
    const value = (await boundedJson(response, signal)) as {
      error?: { code?: unknown; action?: unknown; retryAfterSeconds?: unknown };
    };
    if (
      typeof value.error?.code === 'string' &&
      /^[a-z0-9_]{1,80}$/.test(value.error.code)
    )
      code = value.error.code;
    if (typeof value.error?.action === 'string')
      guidance = value.error.action.slice(0, 120);
    if (typeof value.error?.retryAfterSeconds === 'number')
      guidance += ` (${value.error.retryAfterSeconds}s)`;
  } catch {
    /* Preserve the HTTP failure even when its error body is malformed. */
  }
  signal?.throwIfAborted();
  throw new PublicationApiError(response.status, code, guidance);
}
async function readPublicationAt(
  id: string,
  revision: number | undefined,
  fetcher: typeof fetch = fetch,
  signal?: AbortSignal,
  origin: '' | 'https://querydock.run' = '',
) {
  if (
    !PUBLIC_ID.test(id) ||
    (revision !== undefined &&
      (!Number.isSafeInteger(revision) || revision < 1))
  )
    throw new Error('Invalid public URL.');
  const path = `/api/querydock/fiddles/${id}${revision === undefined ? '' : `/revisions/${revision}`}`;
  signal?.throwIfAborted();
  const response = await fetcher(origin + path, {
    method: 'GET',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    cache: 'no-store',
    redirect: 'error',
    signal,
  });
  signal?.throwIfAborted();
  await checkResponse(response, signal);
  const data = (await boundedJson(response, signal)) as {
    id: unknown;
    revision: unknown;
    digest: unknown;
    snapshot: unknown;
  };
  if (
    !data ||
    typeof data !== 'object' ||
    Array.isArray(data) ||
    Object.keys(data).some(
      (key) => !['id', 'revision', 'digest', 'snapshot'].includes(key),
    )
  )
    throw new Error('Invalid public snapshot envelope.');
  const saved = receipt({
    ...data,
    canonicalUrl: `https://querydock.run/sql/${data.id}/${data.revision}`,
  });
  if (
    saved.id !== id ||
    (revision !== undefined && saved.revision !== revision)
  )
    throw new Error('Public revision mismatch.');
  const snapshot = importSnapshot(JSON.stringify(data.snapshot));
  if ((await snapshotDigest(snapshot)) !== saved.digest)
    throw new Error('Public snapshot digest mismatch.');
  signal?.throwIfAborted();
  return { snapshot, receipt: saved };
}

/** QueryDock's existing same-origin reader retains its explicit latest-review action. */
export function readPublication(
  id: string,
  revision: number | undefined,
  fetcher: typeof fetch = fetch,
  signal?: AbortSignal,
) {
  return readPublicationAt(id, revision, fetcher, signal);
}
export type PinnedReadFailure =
  'invalid' | 'missing' | 'unavailable' | 'corrupt' | 'unsupported';
const FAILURE_MESSAGE: Record<PinnedReadFailure, string> = {
  invalid:
    'Invalid pinned reference. Use a safe ID, positive revision and full lowercase SHA-256 digest.',
  missing: 'This saved revision was not found or was deleted.',
  unavailable:
    'QueryDock is unavailable. Retry this pinned revision or import downloaded JSON.',
  corrupt: 'This saved revision is corrupt or its digest does not match.',
  unsupported: 'This saved revision uses an unsupported engine version.',
};
export class PinnedPublicationError extends Error {
  constructor(readonly kind: PinnedReadFailure) {
    super(FAILURE_MESSAGE[kind]);
  }
}
export function validatePinnedReference(
  value: PinnedPublicationReference,
): PinnedPublicationReference {
  if (
    !value ||
    typeof value !== 'object' ||
    Object.keys(value).length !== 3 ||
    !Object.keys(value).every((key) =>
      ['id', 'revision', 'digest'].includes(key),
    ) ||
    typeof value.id !== 'string' ||
    !PUBLIC_ID.test(value.id) ||
    !Number.isSafeInteger(value.revision) ||
    value.revision < 1 ||
    typeof value.digest !== 'string' ||
    !/^[a-f0-9]{64}$/.test(value.digest)
  )
    throw new PinnedPublicationError('invalid');
  return { id: value.id, revision: value.revision, digest: value.digest };
}
export function pinnedPublicationSource(
  reference: PinnedPublicationReference,
): string {
  const value = validatePinnedReference(reference);
  return `https://querydock.run/sql/${value.id}/${value.revision}`;
}
/** Fixed public origin, immutable revision, complete canonical digest and local engine pin. */
export async function readPinnedPublication(
  reference: PinnedPublicationReference,
  fetcher: typeof fetch = fetch,
  signal?: AbortSignal,
) {
  const expected = validatePinnedReference(reference);
  const transport: typeof fetch = async (input, init) => {
    try {
      return await fetcher(input, init);
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new PinnedPublicationError('unavailable');
    }
  };
  try {
    const saved = await readPublicationAt(
      expected.id,
      expected.revision,
      transport,
      signal,
      'https://querydock.run',
    );
    if (saved.receipt.digest !== expected.digest)
      throw new PinnedPublicationError('corrupt');
    if (
      saved.snapshot.engineVersion !==
      QUERYDOCK_ENGINE_VERSIONS[saved.snapshot.engine]
    )
      throw new PinnedPublicationError('unsupported');
    signal?.throwIfAborted();
    return saved;
  } catch (error) {
    if (signal?.aborted || error instanceof PinnedPublicationError) throw error;
    if (error instanceof PublicationApiError) {
      if (error.status === 404 || error.status === 410)
        throw new PinnedPublicationError('missing');
      throw new PinnedPublicationError('unavailable');
    }
    throw new PinnedPublicationError('corrupt');
  }
}
