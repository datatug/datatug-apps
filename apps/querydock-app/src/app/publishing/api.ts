import {
  importSnapshot,
  snapshotDigest,
  SNAPSHOT_MAX_BYTES,
} from '@datatug/querydock';
import type { PublicationReceipt } from './contracts';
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
export async function boundedJson(response: Response): Promise<unknown> {
  if (!response.body) throw new Error('Empty API response.');
  const reader = response.body.getReader(),
    chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > SNAPSHOT_MAX_BYTES + 8192)
        throw new Error('API response too large.');
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel(error);
    throw error;
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
}
export async function checkResponse(response: Response): Promise<void> {
  if (response.ok) return;
  let code = `http_${response.status}`,
    guidance = '';
  try {
    const value = (await boundedJson(response)) as {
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
  throw new PublicationApiError(response.status, code, guidance);
}
export async function readPublication(
  id: string,
  revision: number | undefined,
  fetcher: typeof fetch = fetch,
  signal?: AbortSignal,
) {
  if (
    !PUBLIC_ID.test(id) ||
    (revision !== undefined &&
      (!Number.isSafeInteger(revision) || revision < 1))
  )
    throw new Error('Invalid public URL.');
  const path = `/api/querydock/fiddles/${id}${revision === undefined ? '' : `/revisions/${revision}`}`;
  const response = await fetcher(path, {
    method: 'GET',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    cache: 'no-store',
    redirect: 'error',
    signal,
  });
  await checkResponse(response);
  const data = (await boundedJson(response)) as {
    id: unknown;
    revision: unknown;
    digest: unknown;
    snapshot: unknown;
  };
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
  return { snapshot, receipt: saved };
}
