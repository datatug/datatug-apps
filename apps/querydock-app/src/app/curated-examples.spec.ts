import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { canonicalizeJson, type JsonValue } from '@datatug/querydock';
import { readCuratedExample, CURATED_ROUTE } from './curated-examples';
import { SAMPLE_SNAPSHOT } from './sample';
import GUIDANCE from './curated-guidance.json';

const hash = (value: unknown) =>
  createHash('sha256')
    .update(canonicalizeJson(value as JsonValue))
    .digest('hex');
const root = resolve(process.cwd(), 'apps/querydock-app/public/curated');
const files = new Map(
  readdirSync(root).map((name) => [
    name.slice(0, -5),
    readFileSync(resolve(root, name), 'utf8'),
  ]),
);
const catalogs = [...files].filter(
  ([, json]) => JSON.parse(json).format === 'querydock-curated/1',
);
const response = (value: unknown) =>
  new Response(JSON.stringify(value), {
    headers: { 'Content-Type': 'application/json' },
  });
function fixture(datasetPatch = {}, queryPatch = {}) {
  const { title, queries, activeQueryId, ...common } = SAMPLE_SNAPSHOT;
  const dataset = { ...common, ...datasetPatch };
  const query = { ...queries[0], ...queryPatch };
  const snapshot = { ...dataset, title, queries: [query], activeQueryId };
  const snapshotDigest = hash(snapshot);
  const catalog = {
    format: 'querydock-curated/1',
    datasetId: 'fixture-v1',
    examples: {
      [activeQueryId]: {
        title,
        datasetDigest: hash(dataset),
        queryDigest: hash(query),
        snapshotDigest,
      },
    },
  };
  const catalogDigest = hash(catalog);
  const assets = new Map<string, unknown>([
    [catalogDigest, catalog],
    [hash(dataset), dataset],
    [hash(query), query],
  ]);
  const fetcher = vi.fn(
    async (url: RequestInfo | URL, _options?: RequestInit) => {
      expect(_options).toMatchObject({
        credentials: 'omit',
        redirect: 'error',
      });
      const asset = assets.get(
        String(url).split('/').pop()?.replace('.json', '') ?? '',
      );
      return asset ? response(asset) : new Response(null, { status: 404 });
    },
  );
  return { catalogDigest, snapshotDigest, activeQueryId, fetcher, assets };
}

describe('immutable curated article snapshots', () => {
  it('attaches bounded expected output only to an exact shipped snapshot identity', () => {
    const pins = new Set(
      catalogs.flatMap(([, json]) =>
        Object.values(JSON.parse(json).examples).map(
          (entry) => (entry as { snapshotDigest: string }).snapshotDigest,
        ),
      ),
    );
    for (const [pin, lesson] of Object.entries(GUIDANCE)) {
      expect(pins.has(pin)).toBe(true);
      expect(lesson.goal.length).toBeGreaterThan(10);
      expect(lesson.why.length).toBeGreaterThan(10);
      expect(lesson.ruGoal.length).toBeGreaterThan(10);
      expect(lesson.ruWhy.length).toBeGreaterThan(20);
      expect(lesson.tryNext.length).toBeGreaterThan(10);
      expect(lesson.ruTryNext.length).toBeGreaterThan(10);
      expect(lesson.why).not.toContain('Follow the selected columns');
      expect(lesson.rows.length).toBeLessThanOrEqual(3);
      expect(lesson.rows.length).toBeLessThanOrEqual(lesson.rowCount);
      expect(
        lesson.rows.every((row) => row.length === lesson.columns.length),
      ).toBe(true);
    }
    expect(Object.keys(GUIDANCE)).toHaveLength(pins.size);
    for (const field of [
      'goal',
      'why',
      'ruGoal',
      'ruWhy',
      'tryNext',
      'ruTryNext',
    ] as const)
      expect(
        new Set(Object.values(GUIDANCE).map((lesson) => lesson[field])).size,
      ).toBe(pins.size);
  });
  it('validates every retained catalog, dataset, query and complete snapshot with shared canonicalization', async () => {
    expect(catalogs.length).toBeGreaterThan(0);
    let count = 0;
    for (const [catalogHash, json] of catalogs) {
      const catalog = JSON.parse(json);
      const fetcher = vi.fn(
        async (url: RequestInfo | URL, _options?: RequestInit) => {
          expect(_options).toMatchObject({
            credentials: 'omit',
            redirect: 'error',
          });
          const key = String(url).split('/').pop()?.replace('.json', '') ?? '';
          return new Response(files.get(key) ?? '', {
            status: files.has(key) ? 200 : 404,
          });
        },
      );
      for (const [id, entry] of Object.entries(catalog.examples) as [
        string,
        { snapshotDigest: string; title: string },
      ][]) {
        const snapshot = await readCuratedExample(
          catalogHash,
          id,
          entry.snapshotDigest,
          fetcher,
        );
        expect(snapshot.engineVersion).toBe('3.54.1');
        expect(snapshot.title).toBe(entry.title);
        expect(snapshot.queries[0].id).toBe(id);
        expect(snapshot.schemaSql).toContain('Permission is hereby granted');
        expect(
          CURATED_ROUTE.exec(
            `/sql/example/${catalogHash}/${id}/${entry.snapshotDigest}/`,
          ),
        ).toBeTruthy();
        count++;
      }
      for (const [url, options] of fetcher.mock.calls) {
        expect(String(url)).toMatch(
          /^\/_querydock\/curated\/[a-f0-9]{64}\.json$/,
        );
        expect(options).toMatchObject({
          credentials: 'omit',
          redirect: 'error',
        });
      }
    }
    expect(count).toBeGreaterThanOrEqual(45);
  });
  it('rejects unknown IDs and mismatched revisions before reading input assets', async () => {
    const f = fixture();
    await expect(
      readCuratedExample(
        f.catalogDigest,
        'unknown',
        f.snapshotDigest,
        f.fetcher,
      ),
    ).rejects.toThrow('Unknown');
    expect(f.fetcher).toHaveBeenCalledTimes(1);
    f.fetcher.mockClear();
    await expect(
      readCuratedExample(
        f.catalogDigest,
        f.activeQueryId,
        'a'.repeat(64),
        f.fetcher,
      ),
    ).rejects.toThrow('revision mismatch');
    expect(f.fetcher).toHaveBeenCalledTimes(1);
  });
  it('rejects a corrupt or missing asset without a substitute fixture', async () => {
    const f = fixture();
    f.assets.set(f.catalogDigest, {});
    await expect(
      readCuratedExample(
        f.catalogDigest,
        f.activeQueryId,
        f.snapshotDigest,
        f.fetcher,
      ),
    ).rejects.toThrow('digest mismatch');
    f.assets.delete(f.catalogDigest);
    await expect(
      readCuratedExample(
        f.catalogDigest,
        f.activeQueryId,
        f.snapshotDigest,
        f.fetcher,
      ),
    ).rejects.toThrow('unavailable');
  });
  it('applies the common engine and query-identity validators after authenticated asset reads', async () => {
    const unsupported = fixture({ engineVersion: '0.0.0' });
    await expect(
      readCuratedExample(
        unsupported.catalogDigest,
        unsupported.activeQueryId,
        unsupported.snapshotDigest,
        unsupported.fetcher,
      ),
    ).rejects.toThrow();
    const wrongId = fixture({}, { id: 'different' });
    await expect(
      readCuratedExample(
        wrongId.catalogDigest,
        wrongId.activeQueryId,
        wrongId.snapshotDigest,
        wrongId.fetcher,
      ),
    ).rejects.toThrow('Invalid curated input');
  });
  it('rejects unsafe identities and aborted reads without issuing requests', async () => {
    const f = fixture();
    await expect(
      readCuratedExample(
        '../escape',
        f.activeQueryId,
        f.snapshotDigest,
        f.fetcher,
      ),
    ).rejects.toThrow('identity');
    const abort = new AbortController();
    abort.abort();
    await expect(
      readCuratedExample(
        f.catalogDigest,
        f.activeQueryId,
        f.snapshotDigest,
        f.fetcher,
        abort.signal,
      ),
    ).rejects.toThrow();
    expect(f.fetcher).not.toHaveBeenCalled();
  });
});
