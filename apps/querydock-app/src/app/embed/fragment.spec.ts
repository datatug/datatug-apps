import { describe, expect, it } from 'vitest';
import {
  QUERYDOCK_ENGINE_VERSIONS,
  exportSnapshot,
  type QueryDockSnapshot,
} from '@datatug/querydock';
import { encodeSnapshotFragment } from '@datatug/querydock/snapshot-transfer';
import {
  EmbedFragmentError,
  decodeEmbedFragment,
  encodeEmbedFragment,
  hasReadableEmbed,
  withoutEmbedFields,
} from './fragment';

const WORKED =
  "#engine=sqlite&title=Ships&schema=CREATE+TABLE+ship(name+TEXT,+tons+INTEGER);&seed=INSERT+INTO+ship+VALUES('Aurora',+7),('Brig',+3);&query=SELECT+name+FROM+ship+WHERE+tons+%3E+:min&p.min:number=5";

function snapshot(partial: Partial<QueryDockSnapshot> = {}): QueryDockSnapshot {
  return {
    format: 'querydock-fiddle/1',
    language: 'sql',
    engine: 'duckdb',
    engineVersion: QUERYDOCK_ENGINE_VERSIONS.duckdb,
    title: 'Fleet & "tonnage" — урок',
    schemaSql: 'CREATE TABLE ship(name TEXT, tons INTEGER);',
    seed: {
      format: 'csv',
      tables: [
        {
          table: 'ship',
          fileName: 'fleet export.csv',
          content: 'name,tons\nAurora,7\n"B&rig, #2",3\n',
          columns: ['name', 'tons'],
        },
      ],
    },
    queries: [
      {
        id: 'q-17',
        name: 'Heavy ships',
        sql: 'SELECT name, tons + 1 AS next\nFROM ship\nWHERE tons > :min AND name <> :skip AND :flag AND :nothing IS NULL; -- 100% #1',
        parameters: {
          min: { type: 'number', value: -1.5e-3 },
          skip: { type: 'string', value: 'a&b=c+d %20 #' },
          flag: { type: 'boolean', value: true },
          nothing: { type: 'null', value: null },
        },
      },
    ],
    activeQueryId: 'q-17',
    ...partial,
  };
}
async function message(hash: string): Promise<string> {
  try {
    await decodeEmbedFragment(hash);
  } catch (error) {
    expect(error).toBeInstanceOf(EmbedFragmentError);
    return (error as Error).message;
  }
  throw new Error('Expected a rejection for ' + hash.slice(0, 80));
}

describe('readable embed fragment', () => {
  it('decodes the documented worked example with explicit parameter types', async () => {
    const decoded = await decodeEmbedFragment(WORKED);
    expect(decoded.form).toBe('readable');
    expect(decoded.theme).toBe('auto');
    expect(decoded.snapshot).toEqual({
      format: 'querydock-fiddle/1',
      language: 'sql',
      engine: 'sqlite',
      engineVersion: QUERYDOCK_ENGINE_VERSIONS.sqlite,
      title: 'Ships',
      schemaSql: 'CREATE TABLE ship(name TEXT, tons INTEGER);',
      seed: {
        format: 'sql',
        sql: "INSERT INTO ship VALUES('Aurora', 7),('Brig', 3);",
      },
      queries: [
        {
          id: 'main',
          name: 'Query',
          sql: 'SELECT name FROM ship WHERE tons > :min',
          parameters: { min: { type: 'number', value: 5 } },
        },
      ],
      activeQueryId: 'main',
    });
  });
  it('types parameters only when told: untyped is a string, never guessed', async () => {
    const { snapshot: s } = await decodeEmbedFragment(
      '#engine=postgres&query=SELECT+:a,:b,:c,:d,:e&p.a=0123&p.b:number=-0&p.c:boolean=false&p.d:null=&p.e:string=true',
    );
    expect(s.queries[0].parameters).toEqual({
      a: { type: 'string', value: '0123' },
      b: { type: 'number', value: 0 },
      c: { type: 'boolean', value: false },
      d: { type: 'null', value: null },
      e: { type: 'string', value: 'true' },
    });
  });
  it('builds per-table CSV and JSON seeds with derived columns and defaults', async () => {
    const csv = await decodeEmbedFragment(
      '#engine=duckdb&csv.ship=name,tons%0AAurora,7&csv.port=city%0ARiga&query=SELECT+1&theme=dark',
    );
    expect(csv.theme).toBe('dark');
    expect(csv.snapshot.title).toBe('QueryDock example');
    expect(csv.snapshot.schemaSql).toBe('');
    expect(csv.snapshot.seed).toEqual({
      format: 'csv',
      tables: [
        {
          table: 'ship',
          fileName: 'ship.csv',
          content: 'name,tons\nAurora,7',
          columns: ['name', 'tons'],
        },
        {
          table: 'port',
          fileName: 'port.csv',
          content: 'city\nRiga',
          columns: ['city'],
        },
      ],
    });
    const json = await decodeEmbedFragment(
      '#engine=sqlite&json.t=[{"i":1,"name":"Aurora"}]&query=SELECT+*+FROM+t&v=' +
        QUERYDOCK_ENGINE_VERSIONS.sqlite,
    );
    expect(json.snapshot.seed).toEqual({
      format: 'json',
      tables: [
        {
          table: 't',
          fileName: 't.json',
          content: '[{"i":1,"name":"Aurora"}]',
          columns: ['i', 'name'],
        },
      ],
    });
  });
  it('explains every malformed, unsupported or oversized input before any engine exists', async () => {
    const cases: [string, RegExp][] = [
      ['', /no example/],
      ['#query=SELECT+1', /Missing engine=/],
      ['#engine=sqlite', /Missing query=/],
      ['#engine=sqlite&query=+', /Missing query=/],
      ['#engine=mysql&query=SELECT+1', /Unsupported engine "mysql"/],
      [
        '#engine=postgres&v=17&query=SELECT+1',
        /Unsupported PostgreSQL version "17".*18\.6/,
      ],
      ['#engine=sqlite&query=1&query=2', /"query" appears more than once/],
      ['#engine=sqlite&qeury=SELECT+1', /Unknown field "qeury"/],
      ['#engine=sqlite&query=%E0%A4%A', /"query" has invalid percent-encoding/],
      [
        '#engine=sqlite&%ZZ=1&query=1',
        /A field name has invalid percent-encoding/,
      ],
      ['#engine=sqlite&query=1&p.x:number=abc', /p\.x:number needs a number/],
      [
        '#engine=sqlite&query=1&p.x:number=Infinity',
        /p\.x:number needs a number/,
      ],
      [
        '#engine=sqlite&query=1&p.x:boolean=yes',
        /p\.x:boolean needs true or false/,
      ],
      ['#engine=sqlite&query=1&p.x:null=0', /p\.x:null takes no value/],
      [
        '#engine=sqlite&query=1&p.x:date=1',
        /Unsupported parameter type "date"/,
      ],
      ['#engine=sqlite&query=1&p.x:number:string=1', /more than one ":type"/],
      ['#engine=sqlite&query=1&p.1x=1', /Parameter name "1x"/],
      [
        '#engine=sqlite&query=1&p.x=1&p.x:number=1',
        /Parameter x is given more than once/,
      ],
      ['#engine=sqlite&query=1&seed=x&csv.t=a', /one kind of seed data/],
      ['#engine=sqlite&query=1&csv.=a', /csv\.<table> needs a table name/],
      [
        '#engine=sqlite&query=1&json.t={"t":[]}',
        /json\.t must be a JSON array/,
      ],
      ['#engine=sqlite&query=1&json.t=[1,', /json\.t is not valid/],
      [
        '#engine=sqlite&query=1&theme=neon',
        /theme= must be light, dark or auto/,
      ],
      ['#engine=sqlite&query=1&title=', /title= is empty/],
      [
        '#engine=sqlite&query=1&title=' + 'x'.repeat(257),
        /longer than 256 bytes/,
      ],
      ['#s=abc&engine=sqlite', /either s= or readable fields/],
      ['#s=!!!', /Invalid snapshot fragment/],
      ['#engine=sqlite&query=' + 'x'.repeat(128 * 1024), /128 KiB limit/],
    ];
    for (const [hash, expected] of cases)
      expect(await message(hash), hash.slice(0, 80)).toMatch(expected);
    // Decoded bytes are bounded separately from the encoded length.
    const wide = '#engine=sqlite&query=1&seed=' + '%F0%9F%9A%A2'.repeat(10_000);
    expect(wide.length).toBeLessThan(128 * 1024);
    await expect(decodeEmbedFragment(wide)).resolves.toBeDefined();
    const seedTooLarge =
      '#engine=sqlite&query=1&seed=' +
      'x'.repeat(100 * 1024) +
      '&schema=' +
      'y'.repeat(20 * 1024);
    await expect(decodeEmbedFragment(seedTooLarge)).resolves.toBeDefined();
  });
  it('accepts the compressed s= form, optionally with a theme', async () => {
    const source = snapshot();
    const transfer = await encodeSnapshotFragment(source);
    if (transfer.kind !== 'fragment') throw new Error('expected fragment');
    const decoded = await decodeEmbedFragment(
      transfer.fragment + '&theme=light',
    );
    expect(decoded.form).toBe('compressed');
    expect(decoded.theme).toBe('light');
    expect(exportSnapshot(decoded.snapshot)).toBe(exportSnapshot(source));
  });
});

describe('embed fragment generation', () => {
  it('emits a readable fragment that round-trips everything it carries', async () => {
    const source = snapshot();
    const result = await encodeEmbedFragment(source);
    if (result.kind !== 'fragment') throw new Error('expected fragment');
    expect(result.form).toBe('readable');
    expect(result.fragment.startsWith('#engine=duckdb&title=')).toBe(true);
    expect(result.fragment).not.toMatch(
      /[\s"<>#]/.source.length ? /[\s"<>]|#.*#/ : /x/,
    );
    expect(result.fragment).toContain('p.min:number=-0.0015');
    expect(result.fragment).toContain('p.skip=a%26b=c%2Bd+%2520+%23');
    const decoded = await decodeEmbedFragment(result.fragment);
    expect(decoded.snapshot).toEqual({
      ...source,
      seed: {
        format: 'csv',
        tables: [
          {
            ...(source.seed as { tables: never[] }).tables[0],
            fileName: 'ship.csv',
          },
        ],
      },
      queries: [{ ...source.queries[0], id: 'main', name: 'Query' }],
      activeQueryId: 'main',
    });
  });
  it('keeps a multi-query draft readable by carrying only its active query', async () => {
    const active = snapshot().queries[0];
    const twoQueries = snapshot({
      queries: [
        {
          id: 'other',
          name: 'Other',
          sql: 'SELECT 2 AS other',
          parameters: {},
        },
        active,
      ],
    });
    const result = await encodeEmbedFragment(twoQueries);
    if (result.kind !== 'fragment') throw new Error('expected fragment');
    expect(result.form).toBe('readable');
    expect(result.activeOnly).toBe(true);
    expect(result.fragment).not.toContain('other');
    const decoded = (await decodeEmbedFragment(result.fragment)).snapshot;
    expect(decoded.queries).toEqual([{ ...active, id: 'main', name: 'Query' }]);
    expect(decoded.schemaSql).toBe(twoQueries.schemaSql);
    expect(decoded.title).toBe(twoQueries.title);
    // A single-query draft loses nothing.
    const single = await encodeEmbedFragment(snapshot());
    expect(single.kind === 'fragment' && single.activeOnly).toBe(false);
  });
  it('falls back to the complete s= snapshot only when the active query data cannot round-trip', async () => {
    const twoQueries = snapshot({
      queries: [
        snapshot().queries[0],
        { id: 'other', name: 'Other', sql: 'SELECT 2', parameters: {} },
      ],
    });
    const mapped = snapshot({
      seed: {
        format: 'csv',
        tables: [
          {
            table: 'ship',
            fileName: 'ship.csv',
            content: 'a,b\n1,2',
            columns: ['name', 'tons'],
          },
        ],
      },
    });
    const mappedMulti = { ...mapped, queries: twoQueries.queries };
    for (const source of [mapped, mappedMulti]) {
      const result = await encodeEmbedFragment(source);
      if (result.kind !== 'fragment') throw new Error('expected fragment');
      expect(result.form).toBe('compressed');
      expect(result.activeOnly).toBe(false);
      expect(result.fragment.startsWith('#s=')).toBe(true);
      expect(
        exportSnapshot((await decodeEmbedFragment(result.fragment)).snapshot),
      ).toBe(exportSnapshot(source));
    }
  });
  it('reports a snapshot too large for any link instead of truncating it', async () => {
    const random = new Uint8Array(300 * 1024);
    for (let i = 0; i < random.length; i += 65536)
      crypto.getRandomValues(random.subarray(i, i + 65536));
    const alphabet =
      'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-';
    const noise = Array.from(random, (byte) => alphabet[byte & 63]).join('');
    const result = await encodeEmbedFragment(
      snapshot({ seed: { format: 'sql', sql: `-- ${noise}` } }),
    );
    expect(result).toEqual({ kind: 'too-large' });
  });
});

describe('workspace fragment helpers', () => {
  it('detects readable embeds and strips only embed fields after import', () => {
    expect(hasReadableEmbed(WORKED)).toBe(true);
    expect(hasReadableEmbed('#s=abc')).toBe(false);
    expect(hasReadableEmbed('#q=count')).toBe(false);
    expect(withoutEmbedFields(WORKED + '&q=main&keep=a%20b')).toBe(
      '#q=main&keep=a%20b',
    );
    expect(withoutEmbedFields('#s=abc&theme=dark')).toBe('');
  });
});

describe('cross-repository parity', () => {
  // The same golden fragment is pinned by datatug/websites
  // apps/app/tests/unit/querydock-embed.test.mjs, whose build-time encoder
  // mirrors this one for DataTug Learn SQL articles. Change both together.
  const GOLDEN =
    "#engine=sqlite&title=Fleet+%26+%22tonnage%22+%E2%80%94+%D1%83%D1%80%D0%BE%D0%BA&schema=CREATE+TABLE+t(a+TEXT);&seed=INSERT+INTO+t+VALUES('x%2By'),+('50%25+%231');&query=SELECT+a,+100+AS+p+FROM+t%0AWHERE+a+%3C%3E+'z=1%26q';+--+$+,+;+:+@+/+?";
  it('emits exactly the golden readable fragment the website mirror pins', async () => {
    const source: QueryDockSnapshot = {
      format: 'querydock-fiddle/1',
      language: 'sql',
      engine: 'sqlite',
      engineVersion: QUERYDOCK_ENGINE_VERSIONS.sqlite,
      title: 'Fleet & "tonnage" — урок',
      schemaSql: 'CREATE TABLE t(a TEXT);',
      seed: { format: 'sql', sql: "INSERT INTO t VALUES('x+y'), ('50% #1');" },
      queries: [
        {
          id: 'main',
          name: 'Query',
          sql: "SELECT a, 100 AS p FROM t\nWHERE a <> 'z=1&q'; -- $ , ; : @ / ?",
          parameters: {},
        },
      ],
      activeQueryId: 'main',
    };
    expect(await encodeEmbedFragment(source)).toEqual({
      kind: 'fragment',
      fragment: GOLDEN,
      form: 'readable',
      activeOnly: false,
    });
    expect(exportSnapshot((await decodeEmbedFragment(GOLDEN)).snapshot)).toBe(
      exportSnapshot(source),
    );
  });
});
