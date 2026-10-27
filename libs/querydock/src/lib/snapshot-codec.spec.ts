import { describe, expect, it } from 'vitest';
import jcsVectors from './fixtures/jcs-vectors.json';
import snapshotVectors from './fixtures/snapshot-vectors.json';
import rejectedVectors from './fixtures/rejected-vectors.json';
import { canonicalizeJson, parseStrictJson } from './strict-json';
import {
  exportSnapshot,
  importSnapshot,
  snapshotDigest,
  validateSnapshot,
} from './snapshot-codec';
import { SEED_MAX_BYTES, SNAPSHOT_MAX_BYTES } from './snapshot';
const fixture = () => structuredClone(snapshotVectors[0].snapshot);

describe('portable RFC 8785 vectors', () => {
  for (const vector of jcsVectors)
    it(vector.name, async () => {
      const canonical = canonicalizeJson(parseStrictJson(vector.source));
      expect(canonical).toBe(vector.canonical);
      const digest = await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(canonical),
      );
      expect(Buffer.from(digest).toString('hex')).toBe(vector.sha256);
    });
  for (const source of [
    '{"a":1,"a":2}',
    '{"a":1,"\\u0061":2}',
    '{"nested":{"x":1,"x":2}}',
    '{"__proto__":1,"__proto__":2}',
  ])
    it(`rejects duplicate keys: ${source}`, () =>
      expect(() => parseStrictJson(source)).toThrow('Duplicate JSON key'));
  for (const source of ['"\\ud800"', '"\\udfff"', '{"\\ud800":0}', '"\ud800"'])
    it('rejects escaped and raw lone surrogates', () =>
      expect(() => parseStrictJson(source)).toThrow('surrogate'));
  for (const source of [
    'NaN',
    'Infinity',
    '1e400',
    '-1e400',
    '01',
    '-01',
    '+1',
    '.1',
    '1.',
    '[1,]',
    '{"a":1,}',
    'true false',
    '"\n"',
    '\ufeff{}',
  ])
    it(`rejects invalid JSON: ${JSON.stringify(source)}`, () =>
      expect(() => parseStrictJson(source)).toThrow());
  it('bounds nesting without overflowing the host stack', () =>
    expect(() =>
      parseStrictJson('['.repeat(100) + '0' + ']'.repeat(100)),
    ).toThrow('nesting'));
  it('normalizes negative zero and preserves valid pairs and prototype-like keys', () => {
    expect(Object.is(parseStrictJson('-0'), -0)).toBe(false);
    expect(
      canonicalizeJson(
        parseStrictJson('{"__proto__":"ok","emoji":"\\ud83d\\udea2"}'),
      ),
    ).toBe('{"__proto__":"ok","emoji":"🚢"}');
  });
});

describe('querydock-fiddle/1 snapshot boundary', () => {
  for (const vector of rejectedVectors)
    it(`rejects portable vector ${vector.name}`, () =>
      expect(() => importSnapshot(vector.source)).toThrow());
  for (const vector of snapshotVectors)
    it(`imports and hashes ${vector.name}`, async () => {
      expect(exportSnapshot(vector.snapshot)).toBe(vector.canonical);
      expect(await snapshotDigest(vector.snapshot)).toBe(vector.sha256);
      expect(importSnapshot(new TextEncoder().encode(vector.source))).toEqual(
        vector.snapshot,
      );
    });
  it('preserves order, active selection, text and typed values', () => {
    const snapshot = fixture();
    snapshot.queries[0].parameters.minimum.value = -0;
    const actual = importSnapshot(exportSnapshot(snapshot));
    snapshot.queries[0].parameters.minimum.value = 0;
    expect(actual).toEqual(snapshot);
    expect(Object.is(actual.queries[0].parameters['minimum'].value, -0)).toBe(
      false,
    );
    expect(actual.queries.map((q) => q.id)).toEqual(['vessels', 'count']);
    expect(actual.activeQueryId).toBe('count');
  });
  it.each(['json', 'csv'] as const)(
    'round-trips %s per-table seeds',
    (format) => {
      const snapshot = {
        ...fixture(),
        seed: {
          format,
          tables: [
            {
              table: 'vessels',
              fileName: `vessels.${format}`,
              columns: ['id', 'name'],
              content:
                format === 'json'
                  ? '[{"id":1,"name":"A"}]\n'
                  : 'id,name\r\n1,"A"\r\n',
            },
          ],
        },
      };
      expect(importSnapshot(exportSnapshot(snapshot))).toEqual(snapshot);
    },
  );
  it('keeps digest stable across object key order', async () => {
    const snapshot = fixture();
    expect(
      await snapshotDigest(
        Object.fromEntries(Object.entries(snapshot).reverse()),
      ),
    ).toBe(await snapshotDigest(snapshot));
  });
  it('changes digest when runnable fields or query order change', async () => {
    const snapshot = fixture();
    const digest = await snapshotDigest(snapshot);
    const variants = [
      { ...snapshot, title: 'Changed' },
      { ...snapshot, engine: 'duckdb' },
      { ...snapshot, engineVersion: '3.54.2' },
      { ...snapshot, schemaSql: '-- changed\n' + snapshot.schemaSql },
      { ...snapshot, activeQueryId: 'vessels' },
      { ...snapshot, queries: [...snapshot.queries].reverse() },
      { ...snapshot, seed: { format: 'sql', sql: snapshot.seed.sql + '\n' } },
      {
        ...snapshot,
        queries: snapshot.queries.map((q, i) =>
          i ? q : { ...q, name: 'New name' },
        ),
      },
      {
        ...snapshot,
        queries: snapshot.queries.map((q, i) =>
          i ? q : { ...q, sql: q.sql + '\n' },
        ),
      },
      {
        ...snapshot,
        queries: snapshot.queries.map((q, i) =>
          i
            ? q
            : {
                ...q,
                parameters: {
                  ...q.parameters,
                  minimum: { type: 'number', value: 2 },
                },
              },
        ),
      },
    ];
    for (const variant of variants)
      expect(await snapshotDigest(variant)).not.toBe(digest);
  });
  it.each([
    'results',
    'credentials',
    'connection',
    'owner',
    'revision',
    'createdAt',
    'id',
  ])('rejects unknown top-level %s', (key) =>
    expect(() =>
      exportSnapshot({ ...fixture(), [key]: { secret: 'private' } }),
    ).toThrow('unknown field'),
  );
  it('rejects unknown nested fields', () => {
    const snapshot = fixture();
    expect(() =>
      exportSnapshot({
        ...snapshot,
        queries: [{ ...snapshot.queries[0], results: [] }],
      }),
    ).toThrow('unknown field');
    expect(() =>
      exportSnapshot({
        ...snapshot,
        queries: [
          {
            ...snapshot.queries[0],
            parameters: { x: { type: 'number', value: 1, secret: 'x' } },
          },
        ],
      }),
    ).toThrow('unknown field');
    expect(() =>
      exportSnapshot({
        ...snapshot,
        seed: { ...snapshot.seed, connection: 'x' },
      }),
    ).toThrow('unknown field');
    expect(() =>
      exportSnapshot({
        ...snapshot,
        seed: {
          format: 'csv',
          tables: [
            {
              table: 'x',
              fileName: 'x.csv',
              content: '',
              columns: [],
              credentials: 'x',
            },
          ],
        },
      }),
    ).toThrow('unknown field');
  });
  it.each([
    { format: 'querydock-fiddle/2' },
    { language: 'graphql' },
    { engine: 'mysql' },
    { engineVersion: 'latest' },
    { title: '' },
    { activeQueryId: 'absent' },
    { queries: [] },
  ])('rejects invalid snapshot %j', (changes) =>
    expect(() => exportSnapshot({ ...fixture(), ...changes })).toThrow(),
  );
  it('rejects duplicate and invalid query IDs and oversized strings', () => {
    const snapshot = fixture();
    expect(() =>
      exportSnapshot({
        ...snapshot,
        queries: [snapshot.queries[0], snapshot.queries[0]],
      }),
    ).toThrow('Duplicate query ID');
    for (const id of ['', 'with space', 'x'.repeat(129)])
      expect(() =>
        exportSnapshot({
          ...snapshot,
          queries: [{ ...snapshot.queries[0], id }],
        }),
      ).toThrow();
    expect(() =>
      exportSnapshot({ ...snapshot, title: '🚢'.repeat(65) }),
    ).toThrow('length');
  });
  it.each([
    { type: 'number', value: '1' },
    { type: 'number', value: Infinity },
    { type: 'number', value: NaN },
    { type: 'boolean', value: 1 },
    { type: 'null', value: false },
    { type: 'string', value: null },
    { type: 'date', value: '2026-01-01' },
  ])('rejects invalid parameter %j', (value) =>
    expect(() =>
      exportSnapshot({
        ...fixture(),
        queries: [{ ...fixture().queries[0], parameters: { x: value } }],
        activeQueryId: 'vessels',
      }),
    ).toThrow(),
  );
  it('rejects invalid parameter names and non-JSON objects', () => {
    expect(() =>
      exportSnapshot({
        ...fixture(),
        queries: [
          {
            ...fixture().queries[0],
            parameters: { 'a-b': { type: 'null', value: null } },
          },
        ],
      }),
    ).toThrow('parameter name');
    expect(() =>
      validateSnapshot(Object.assign(new Date(), fixture())),
    ).toThrow('JSON object');
    expect(() =>
      validateSnapshot({
        ...fixture(),
        get title() {
          throw new Error('must not evaluate');
        },
      }),
    ).toThrow('data properties');
  });
  it('rejects duplicate seed descriptors and mixed seed shapes', () => {
    const t = { table: 'x', fileName: 'x.csv', content: '', columns: ['a'] };
    for (const tables of [
      [t, t],
      [t, { ...t, table: 'y' }],
      [{ ...t, columns: ['a', 'a'] }],
    ])
      expect(() =>
        exportSnapshot({ ...fixture(), seed: { format: 'csv', tables } }),
      ).toThrow('Duplicate');
    expect(() =>
      exportSnapshot({
        ...fixture(),
        seed: { format: 'sql', sql: '', tables: [] },
      }),
    ).toThrow('unknown field');
  });
  it('enforces UTF-8 seed and snapshot limits', () => {
    expect(() =>
      exportSnapshot({
        ...fixture(),
        seed: { format: 'sql', sql: 'a'.repeat(SEED_MAX_BYTES) },
      }),
    ).not.toThrow();
    expect(() =>
      exportSnapshot({
        ...fixture(),
        seed: { format: 'sql', sql: 'é'.repeat(SEED_MAX_BYTES / 2 + 1) },
      }),
    ).toThrow('length');
    const t = {
      table: 'x',
      fileName: 'x.json',
      columns: [],
      content: 'a'.repeat(SEED_MAX_BYTES / 2 + 1),
    };
    expect(() =>
      exportSnapshot({
        ...fixture(),
        seed: {
          format: 'json',
          tables: [t, { ...t, table: 'y', fileName: 'y.json' }],
        },
      }),
    ).toThrow('384 KiB');
    expect(() =>
      exportSnapshot({
        ...fixture(),
        schemaSql: 'a'.repeat(SNAPSHOT_MAX_BYTES),
      }),
    ).toThrow('512 KiB');
    expect(() => importSnapshot(' '.repeat(SNAPSHOT_MAX_BYTES + 1))).toThrow(
      '512 KiB',
    );
    expect(() =>
      importSnapshot(new Uint8Array(SNAPSHOT_MAX_BYTES + 1)),
    ).toThrow('512 KiB');
    expect(() => importSnapshot(new Uint8Array([0xc3, 0x28]))).toThrow('UTF-8');
  });
  it('rejects duplicate keys at the snapshot import boundary', () =>
    expect(() =>
      importSnapshot(
        exportSnapshot(fixture()).replace(
          '"language":"sql"',
          '"language":"sql","language":"sql"',
        ),
      ),
    ).toThrow('Duplicate'));
});
