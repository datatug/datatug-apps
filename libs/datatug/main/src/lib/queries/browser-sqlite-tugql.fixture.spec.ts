import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { of } from 'rxjs';
import initSqlJs from 'sql.js';
import { vi } from 'vitest';
import { QueryType, type IQueryDef, type ITextQueryRequest } from '../models/definition/query-def';
import { ProjectQueryApiService } from '../services/project/project-query-api.service';
import { GithubProjectReaderService } from '../services/repo/github/github-project-reader.service';
import { DetectiveClientService } from '../detective/detective-client.service';
import { isBrowserFixtureConnection, QueryDispatchError, type QueryConnectionDescriptor } from './query-dispatch';
import { QueryDispatchService, runnableEnvironment } from './query-dispatch.service';
import { browserSqliteTables, browserTugqlDocument, compileBrowserTugQL } from './browser-sqlite-query.service';
import { executeBrowserSqlite, type BrowserSqliteWorkerRequest } from './browser-sqlite-query.worker';

// REQ browser-execution-target: a DataTug Cloud (Space) project's DemoDB.dev entry runs TugQL in the browser.
const assets = resolve(process.cwd(), 'apps/datatug-app/src');
const fixture = readFileSync(resolve(assets, 'assets/showcase/chinook.sqlite'));
const rights = readFileSync(resolve(assets, 'assets/showcase/chinook-source-rights.json'));
/** The pinned `chinook-sqlite` entry of `demo-db.json`, as `save_connection {demoDb:"chinook"}` copies it. */
const chinook: QueryConnectionDescriptor = {
  id: 'chinook-sqlite', dataset: 'chinook', storage: 'sqlite', environments: ['dev'], readiness: 'public-api',
  source: 'https://demodb.dev/ovdb/v1/databases/chinook', query: 'ovdb-read',
  fixtureSha256: createHash('sha256').update(fixture).digest('hex'),
  browserFixture: { url: '/assets/showcase/chinook.sqlite', bytes: fixture.length,
    sourceRights: { url: '/assets/showcase/chinook-source-rights.json', bytes: rights.length,
      sha256: createHash('sha256').update(rights).digest('hex') } },
};
const northwindBytes = readFileSync(resolve(assets, 'assets/showcase/northwind.sqlite'));
const northwind: QueryConnectionDescriptor = { id: 'northwind-sqlite', dataset: 'northwind', storage: 'sqlite', environments: ['dev'],
  fixtureSha256: createHash('sha256').update(northwindBytes).digest('hex'),
  browserFixture: { url: '/assets/showcase/northwind.sqlite', bytes: northwindBytes.length } };
const spaceRef = { storeId: 'firestore', spaceID: 'space1', projectId: 'project1' };
const tugql = (text: string, id = 'Customers'): IQueryDef => ({
  id, connectionId: 'chinook-sqlite', request: { queryType: QueryType.TugQL, text } as ITextQueryRequest,
});
const draft = tugql('from:\n  name: "Customer"\nlimit: 100\n');

describe('browser SQLite TugQL on a DataTug Cloud project', () => {
  let dispatcher: QueryDispatchService;
  let fetches: string[];
  let workers: number;
  let statements: string[];
  let catalogReads: number;
  beforeEach(async () => {
    catalogReads = 0;
    fetches = [];
    workers = 0;
    statements = [];
    const SQL = await initSqlJs();
    TestBed.configureTestingModule({ providers: [provideHttpClient(),
      { provide: ProjectQueryApiService, useValue: { connectionCatalog: () => { catalogReads++; return of({ connections: [chinook, northwind] }); } } },
      { provide: GithubProjectReaderService, useValue: {} },
      { provide: DetectiveClientService, useValue: { runHostedQuery: () => { throw new Error('Hosted execution must not be used.'); } } },
    ] });
    dispatcher = TestBed.inject(QueryDispatchService);
    vi.stubGlobal('fetch', vi.fn(async (input: string) => {
      const url = new URL(input);
      fetches.push(url.pathname);
      const bytes = readFileSync(resolve(assets, url.pathname.slice(1)));
      return new Response(bytes, { status: 200, headers: { 'content-length': String(bytes.length) } });
    }));
    vi.stubGlobal('Worker', class {
      onmessage?: (event: MessageEvent) => void;
      constructor() { workers++; }
      postMessage(request: BrowserSqliteWorkerRequest & { id?: number }): void {
        statements.push(request.sql);
        void executeBrowserSqlite(request, async () => SQL).then(
          (result) => this.onmessage?.({ data: { ok: true, result, id: request.id } } as MessageEvent),
          (error: Error) => this.onmessage?.({ data: { ok: false, error: error.message, id: request.id } } as MessageEvent));
      }
      terminate(): void { this.onmessage = undefined; }
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('recognizes the pinned fixture entry and nothing else', () => {
    expect(isBrowserFixtureConnection(chinook)).toBe(true);
    expect(isBrowserFixtureConnection({ ...chinook, browserFixture: undefined })).toBe(false);
    expect(isBrowserFixtureConnection({ ...chinook, storage: 'postgres' })).toBe(false);
    expect(isBrowserFixtureConnection({ ...chinook, fixtureSha256: undefined })).toBe(false);
    expect(isBrowserFixtureConnection(undefined)).toBe(false);
  });

  it('compiles the "Query this table" draft to SQLite SQL with the descriptor primary key and a 100-row limit', async () => {
    const compiled = await dispatcher.compileBrowserTugQL({ projectRef: spaceRef, definition: draft, queryId: draft.id });
    expect(compiled.sql).toMatch(/^SELECT t\."CustomerId" AS "CustomerId", .* FROM "Customer" AS t ORDER BY t\."CustomerId" ASC LIMIT 100 OFFSET 0$/u);
    expect(compiled.bindings).toEqual([]);
  });

  it('runs the draft in browser-sqlite with the fixture environment and no hosted request', async () => {
    const result = await dispatcher.execute({ projectRef: spaceRef, definition: draft, queryId: draft.id, target: { kind: 'browser-sqlite' } });
    expect(result.browserExecution).toEqual({ runtime: 'sqlite-fixture', fixtureSha256: chinook.fixtureSha256 });
    expect(result.recordset.rows).toHaveLength(59);
    expect(result.recordset.columns[0]).toEqual({ name: 'CustomerId', type: 'unknown' });
    expect(result.recordset.rows[0][0]).toEqual({ type: 'integer', value: '1' });
    // One fixture download shared by the schema read and the query.
    expect(fetches.filter((path) => path.endsWith('.sqlite'))).toEqual(['/assets/showcase/chinook.sqlite']);
    expect(statements[0]).toContain('pragma_table_info');
  });

  it('binds filter values, caps the query limit at 1,000 and reads the schema once per fixture', async () => {
    const filtered = tugql('from:\n  name: Customer\nwhere:\n  op: "=="\n  left: { field: Country }\n  right: { value: Brazil }\nlimit: 1000\n');
    const compiled = await dispatcher.compileBrowserTugQL({ projectRef: spaceRef, definition: filtered, environment: 'dev' });
    expect(compiled.sql).toContain('WHERE t."Country" = ?');
    expect(compiled.sql).toContain('LIMIT 1000 OFFSET 0');
    expect(compiled.bindings).toEqual(['Brazil']);
    const result = await dispatcher.execute({ projectRef: spaceRef, definition: filtered, environment: 'dev', target: { kind: 'browser-sqlite' } });
    expect(result.recordset.rows).toHaveLength(5);
    expect(statements.filter((sql) => sql.includes('pragma_table_info'))).toHaveLength(1);
  });

  it('refuses joined TugQL, unknown tables, parameters and unknown connections with clear messages', async () => {
    const joined = tugql([
      'from:',
      '  name: Invoice',
      '  as: i',
      '  joins:',
      '    - type: inner',
      '      from: { name: Customer, as: c }',
      '      on: [{ op: "==", left: { field: CustomerId, source: i }, right: { field: CustomerId, source: c } }]',
      'limit: 10',
    ].join('\n'));
    const run = (definition: IQueryDef, extra: object = {}) =>
      dispatcher.execute({ projectRef: spaceRef, definition, target: { kind: 'browser-sqlite' }, ...extra });
    await expect(run(joined)).rejects.toThrow(/Joined \(or aliased\) TugQL is not supported here/u);
    await expect(run(tugql('from: { name: Nope }\nlimit: 1'))).rejects.toThrow(/cannot run on this database/u);
    await expect(run({ ...draft, parameters: [{ id: 'p', type: 'string' }] } as IQueryDef))
      .rejects.toThrow('Browser SQLite TugQL queries take no parameters. Put the values in the query.');
    // Like SQL, a TugQL query on a single-environment fixture runs in that environment.
    expect((await run(draft, { environment: 'prod' })).recordset.rows).toHaveLength(59);
    await expect(run({ ...draft, connectionId: 'missing' })).rejects.toThrow(QueryDispatchError);
  });

  it('falls back to the fixture environment for TugQL only on the browser-sqlite target', () => {
    expect(runnableEnvironment('prod', chinook, draft, { kind: 'browser-sqlite' })).toBe('dev');
    expect(runnableEnvironment(undefined, chinook, draft, { kind: 'browser-sqlite' })).toBe('dev');
    // A working copy of the same entry keeps the requested environment, so an unserved one still errors.
    expect(runnableEnvironment('prod', chinook, draft)).toBe('prod');
    expect(runnableEnvironment('prod', chinook, { ...draft, request: { queryType: QueryType.SQL, text: 'SELECT 1' } as ITextQueryRequest })).toBe('dev');
  });

  it('builds tables in primary-key order and refuses an oversized or malformed schema', () => {
    expect(browserSqliteTables([['T', 'b', 2, 'INTEGER'], ['T', 'a', 1, 'TEXT'], ['T', 'c', 0, 'blob'], ['U', 'x', null, '']])).toEqual([
      { name: 'T', fields: ['b', 'a', 'c'], primaryKey: ['a', 'b'], blobFields: ['c'] },
      { name: 'U', fields: ['x'], primaryKey: [] },
    ]);
    expect(() => browserSqliteTables(Array.from({ length: 1000 }, (_, i) => ['T', `c${i}`, 0])))
      .toThrow(/more than 1,000 columns/u);
    expect(() => browserSqliteTables([[1, 'a', 0]])).toThrow('The SQLite fixture schema could not be read.');
  });

  it('compiles offsets and orders, caps the limit at 1,000, skips BLOB columns and wraps parse errors', () => {
    const tables = [{ name: 'Artist', fields: ['ArtistId', 'Name'], primaryKey: ['ArtistId'] }];
    expect(compileBrowserTugQL('from: { name: Artist }\norderBy: [{ field: Name, desc: true }]\nlimit: 5\noffset: 10', tables).sql)
      .toBe('SELECT t."ArtistId" AS "ArtistId", t."Name" AS "Name" FROM "Artist" AS t ORDER BY t."Name" DESC, t."ArtistId" ASC LIMIT 5 OFFSET 10');
    expect(compileBrowserTugQL('from: { name: Artist }\nlimit: 5000', tables).sql).toContain('LIMIT 1000 OFFSET 0');
    expect(compileBrowserTugQL('from: { name: Pic }\nlimit: 5', [{ name: 'Pic', fields: ['Id', 'Image', 'Note'], primaryKey: ['Id'], blobFields: ['Image'] }]).sql)
      .toBe('SELECT t."Id" AS "Id", t."Note" AS "Note" FROM "Pic" AS t ORDER BY t."Id" ASC LIMIT 5 OFFSET 0');
    expect(() => compileBrowserTugQL('from: [', tables)).toThrow(/cannot run on this database/u);
  });

  it('keeps work bounded: one schema read and one fixture download for repeated TugQL runs', async () => {
    await dispatcher.execute({ projectRef: spaceRef, definition: draft, target: { kind: 'browser-sqlite' } });
    expect(workers).toBe(2);
    await dispatcher.execute({ projectRef: spaceRef, definition: draft, target: { kind: 'browser-sqlite' } });
    await dispatcher.compileBrowserTugQL({ projectRef: spaceRef, definition: draft });
    expect(workers).toBe(3);
    expect(fetches.filter((path) => path.endsWith('.sqlite'))).toHaveLength(1);
    // One Cloud project's catalog read is shared by the runs and the preview that follow it within seconds.
    expect(catalogReads).toBe(1);
    await dispatcher.connectionCatalog({ projectRef: { ...spaceRef, projectId: 'other' } });
    await dispatcher.connectionCatalog({ projectRef: spaceRef });
    expect(catalogReads).toBe(3);
  });

  it('runs Northwind tables with BLOB columns and views, which have no primary key', async () => {
    const run = (text: string) => dispatcher.execute({ projectRef: spaceRef, target: { kind: 'browser-sqlite' },
      definition: { ...tugql(text), connectionId: 'northwind-sqlite' } });
    const categories = await run('from:\n  name: Categories\nlimit: 100\n');
    expect(categories.recordset.rows).toHaveLength(8);
    expect(categories.recordset.columns.map((column) => column.name)).not.toContain('Picture');
    const view = await run('from:\n  name: "Current Product List"\nlimit: 5\n');
    expect(view.recordset.rows).toHaveLength(5);
  });

  it('runs TugQL text (not only YAML) by converting it with tugqlToYaml', async () => {
    const text = tugql("FROM Customer\nWHERE Country = 'Brazil'\nORDER BY CustomerId DESC\nLIMIT 3");
    const result = await dispatcher.execute({ projectRef: spaceRef, definition: text, target: { kind: 'browser-sqlite' } });
    expect(result.recordset.rows.map((row) => row[0].value)).toEqual(['13', '12', '11']);
    expect(() => browserTugqlDocument({ queryType: QueryType.TugQL, text: 'SELECT FROM' } as ITextQueryRequest))
      .toThrow(/cannot run on this database/u);
    expect(browserTugqlDocument({ queryType: QueryType.TugQL, text: 'from: { name: Customer }', representation: 'yaml' } as ITextQueryRequest))
      .toBe('from: { name: Customer }');
  });
});
