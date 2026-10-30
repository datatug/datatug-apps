import { importTransferSnapshot } from '@datatug/querydock/snapshot-transfer';
import {
  canonicalizeJson,
  snapshotDigest,
  exportSnapshot,
  type JsonValue,
  type QueryDockSnapshot,
} from '@datatug/querydock';
import { boundedJson } from '@datatug/querydock/public-reader';

export const CURATED_ROUTE =
  /^\/sql\/example\/([a-f0-9]{64})\/([a-z][a-z0-9-]{0,127})\/([a-f0-9]{64})\/?$/;
const DIGEST = /^[a-f0-9]{64}$/;
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
async function digest(value: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalizeJson(value as JsonValue));
  return Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
    (byte) => byte.toString(16).padStart(2, '0'),
  ).join('');
}

/** Only same-origin digest-named public assets are read; every layer is pinned. */
export async function readCuratedExample(
  catalogDigest: string,
  exampleId: string,
  expectedSnapshotDigest: string,
  fetcher: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<QueryDockSnapshot> {
  if (
    !DIGEST.test(catalogDigest) ||
    !DIGEST.test(expectedSnapshotDigest) ||
    !/^[a-z][a-z0-9-]{0,127}$/.test(exampleId)
  ) {
    throw new Error('Invalid curated example identity.');
  }
  const asset = async (hash: string): Promise<unknown> => {
    if (!DIGEST.test(hash)) throw new Error('Invalid curated asset digest.');
    signal?.throwIfAborted();
    const response = await fetcher(`/_querydock/curated/${hash}.json`, {
      signal,
      credentials: 'omit',
      redirect: 'error',
      cache: 'force-cache',
    });
    if (!response.ok || response.redirected)
      throw new Error('Curated asset unavailable.');
    const value = await boundedJson(response, signal);
    if ((await digest(value)) !== hash)
      throw new Error('Curated asset digest mismatch.');
    signal?.throwIfAborted();
    return value;
  };
  const catalog = await asset(catalogDigest);
  if (
    !record(catalog) ||
    catalog['format'] !== 'querydock-curated/1' ||
    typeof catalog['datasetId'] !== 'string' ||
    !/^[a-z][a-z0-9-]{0,127}$/.test(catalog['datasetId']) ||
    !record(catalog['examples']) ||
    !Object.hasOwn(catalog['examples'], exampleId)
  ) {
    throw new Error('Unknown curated example.');
  }
  const entry = catalog['examples'][exampleId];
  if (
    !record(entry) ||
    entry['snapshotDigest'] !== expectedSnapshotDigest ||
    typeof entry['title'] !== 'string' ||
    typeof entry['datasetDigest'] !== 'string' ||
    typeof entry['queryDigest'] !== 'string'
  ) {
    throw new Error('Curated revision mismatch.');
  }
  const [dataset, query] = await Promise.all([
    asset(entry['datasetDigest']),
    asset(entry['queryDigest']),
  ]);
  if (!record(dataset) || !record(query) || query['id'] !== exampleId)
    throw new Error('Invalid curated input.');
  const snapshot = importTransferSnapshot(
    exportSnapshot({
      ...dataset,
      title: entry['title'],
      queries: [query],
      activeQueryId: exampleId,
    }),
  );
  if ((await snapshotDigest(snapshot)) !== expectedSnapshotDigest)
    throw new Error('Curated snapshot digest mismatch.');
  signal?.throwIfAborted();
  return snapshot;
}
