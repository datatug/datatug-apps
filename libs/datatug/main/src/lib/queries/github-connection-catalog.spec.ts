import {
  CONNECTION_CATALOG_LIMITS,
  connectionCatalogBytes,
  decodeConnectionCatalog,
  mergeConnectionCatalogs,
} from './github-connection-catalog';
const wire = (connections: unknown[], extra: object = {}) =>
  JSON.stringify({
    format: 'datatug-demo-connections/v1',
    connections,
    ...extra,
  });

describe('bounded GitHub connection catalog decoding', () => {
  it('retains legacy DemoDB and versioned metadata alongside a second catalog without treating log sources as SQL connections', () => {
    const legacy = decodeConnectionCatalog(
      'old.json',
      JSON.stringify({ connections: [{ id: 'old', storage: 'sqlite' }] }),
    );
    const metadata = {
      id: 'other',
      storage: 'sqlite',
      tags: ['training'],
      descriptor: 'https://example.test/descriptor',
      schemaMeanings: { x: 'value' },
    };
    const next = decodeConnectionCatalog(
      'arbitrary.json',
      wire([metadata], { comparisonFixtures: [{ id: 'same' }] }),
    );
    const logs = decodeConnectionCatalog(
      'logging.json',
      JSON.stringify({
        format: 'datatug-log-sources/v1',
        sources: [{ id: 'old' }],
      }),
    );
    expect(mergeConnectionCatalogs([legacy, next, logs])).toEqual([
      { id: 'old', storage: 'sqlite' },
      metadata,
    ]);
  });
  it.each([
    undefined,
    '',
    '{',
    'null',
    '[]',
    '{}',
    wire([], { format: 'future/v2' }),
    wire({} as never),
    wire([null]),
    wire([{ id: '' }]),
    wire([{ id: 'x', storage: 1 }]),
    wire([{ id: 'x', archived: 'true' }]),
    wire([{ id: 'x', environments: ['dev', 1] }]),
    wire([{ id: 'x', fixtureSha256: 'bad' }]),
    wire([{ id: 'x', browserFixture: { url: 'https://x', bytes: 0 } }]),
    JSON.stringify({
      format: 'datatug-log-sources/v1',
      sources: [],
      connections: [],
    }),
  ])('refuses malformed, absent or unsupported catalog body %s', (value) => {
    expect(() => decodeConnectionCatalog('selected.json', value)).toThrow();
  });
  it.each([
    'a' + String.fromCharCode(0) + 'b',
    'a' + String.fromCharCode(127) + 'b',
  ])('rejects control characters in connection identities', (id) => {
    expect(() =>
      decodeConnectionCatalog('control.json', wire([{ id }])),
    ).toThrow('identity');
  });
  it('rejects duplicate IDs within or across documents, including unrelated identical declarations', () => {
    const item = { id: 'duplicate', storage: 'sqlite' };
    for (const catalogs of [
      [decodeConnectionCatalog('one', wire([item, item]))],
      [
        decodeConnectionCatalog('one', wire([item])),
        decodeConnectionCatalog('two', wire([item])),
      ],
    ]) {
      expect(() => mergeConnectionCatalogs(catalogs)).toThrow('duplicate');
    }
  });
  it('enforces received UTF-8 file bytes and the aggregate entry boundary', () => {
    expect(
      connectionCatalogBytes(
        'boundary',
        'a'.repeat(CONNECTION_CATALOG_LIMITS.fileBytes),
      ),
    ).toBe(CONNECTION_CATALOG_LIMITS.fileBytes);
    expect(() =>
      connectionCatalogBytes(
        'too-large',
        'é'.repeat(CONNECTION_CATALOG_LIMITS.fileBytes),
      ),
    ).toThrow('size limit');
    const thousand = Array.from({ length: 1000 }, (_, i) => ({
      id: String(i),
    }));
    expect(mergeConnectionCatalogs([thousand])).toHaveLength(1000);
    expect(() => mergeConnectionCatalogs([thousand, [{ id: 'next' }]])).toThrow(
      'count limit',
    );
    expect(() =>
      decodeConnectionCatalog('one', wire([...thousand, { id: 'next' }])),
    ).toThrow('oversized');
  });
});
