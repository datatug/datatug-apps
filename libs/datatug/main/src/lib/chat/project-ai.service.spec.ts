import { parse as parseYaml } from 'yaml';
import { TestBed } from '@angular/core/testing';
import initSqlJs from 'sql.js';
import { AgentContextService } from '@sneat/datatug-semantic';
import { of } from 'rxjs';
import { ProjectAIService, ProjectAIContext, defaultsToBrowserSqlite } from './project-ai.service';
import { ChatInterpretService } from './chat-interpret.service';
import { ManagedAIGatewayService } from './managed-ai-gateway.service';
import { ProjectAssetsReadService } from '../services/project/project-assets-read.service';
import { ProjectAssetsApiService } from '../services/project/project-assets-api.service';
import { ProjectQueryApiService } from '../services/project/project-query-api.service';
import { QueriesService } from '../queries/queries.service';
import { QueryDispatchService } from '../queries/query-dispatch.service';
import { QueryRuntimeRegistry } from '../queries/query-runtime-registry.service';
import { ITextQueryRequest, QueryType } from '../models/definition/query-def';
import { QueryDispatchRequest } from '../queries/query-dispatch';
import { executeBrowserSqlite } from '../queries/browser-sqlite-query.worker';
import { ChatProvider } from './chat.types';

const provider: ChatProvider = { id: 'own', name: 'Own', protocol: 'openai-chat', baseUrl: 'https://provider.example', model: 'test', apiKey: 'test-key' };
const context: ProjectAIContext = {
  ref: { storeId: 'github.com', projectId: 'factory/project', branch: 'production' },
  environments: [{ id: 'prod' }], queries: [], entities: [{ id: 'Equipment', fields: [{ id: 'assetTag', type: 'string' }] }],
  connections: [{ id: 'factory', storage: 'sqlite', browserFixture: { url: '/factory.sqlite' }, fixtureSha256: 'a'.repeat(64) },
    { id: 'shipping', storage: 'sqlite', browserFixture: { url: '/shipping.sqlite' }, fixtureSha256: 'b'.repeat(64) }],
};

describe('ProjectAIService real generic project query execution', () => {
  let service: ProjectAIService;
  let captured: string[];
  let execute: ReturnType<typeof vi.fn>;
  let gateway: { chat: ReturnType<typeof vi.fn> };
  let hostedAssets: { entities: ReturnType<typeof vi.fn>; entity: ReturnType<typeof vi.fn> };
  beforeEach(async () => {
    captured = [];
    const SQL = await initSqlJs();
    const db = new SQL.Database();
    db.run('CREATE TABLE Equipment (assetTag TEXT, overdue INTEGER)');
    db.run("INSERT INTO Equipment VALUES ('pump-1',1),('valve-2',0)");
    const fixture = db.export(); db.close();
    const shipping = new SQL.Database(); shipping.run('CREATE TABLE Shipments (trackingCode TEXT, delivered INTEGER)'); shipping.run("INSERT INTO Shipments VALUES ('parcel-7',0)");
    const shippingFixture = shipping.export(); shipping.close();
    execute = vi.fn(async (request: QueryDispatchRequest) => {
      expect(request.projectRef).toEqual(context.ref);
      expect(['factory', 'shipping']).toContain(request.definition.connectionId);
      const result = await executeBrowserSqlite({ sql: (request.definition.request as ITextQueryRequest).text, fixture: request.definition.connectionId === 'shipping' ? shippingFixture : fixture, bindings: [] }, async () => SQL);
      if (!result) throw new Error('The engine returned no result.');
      return { recordset: { columns: result.columns.map((name) => ({ name, type: 'string' })), rows: result.rows.map((row) => row.map((value) => ({ type: typeof value, value }))) } };
    });
    gateway = { chat: vi.fn(async (body: { context: { text: string }[] }) => {
      captured.push(body.context[0].text);
      return { text: JSON.stringify({ sql: 'SELECT assetTag FROM Equipment WHERE overdue = 1 LIMIT 100' }) };
    }) };
    hostedAssets = {
      entities: vi.fn(() => of([{ id: 'Equipment' }])),
      entity: vi.fn(() => of({ entity: { id: 'Equipment', fields: [{ id: 'assetTag', type: 'string' }] }, revision: 'r1' })),
    };
    TestBed.configureTestingModule({ providers: [ProjectAIService, ChatInterpretService, { provide: ProjectQueryApiService, useValue: {} }, { provide: AgentContextService, useValue: null },
      { provide: ProjectAssetsApiService, useValue: hostedAssets },
      { provide: ProjectAssetsReadService, useValue: { environments: () => of([{ id: 'prod' }]), entities: () => of(context.entities) } },
      { provide: QueriesService, useValue: { getQueriesFolder: () => of({ id: '~', items: [] }) } },
      { provide: QueryDispatchService, useValue: { execute, connectionCatalog: () => Promise.resolve(context.connections) } },
      { provide: QueryRuntimeRegistry, useValue: { candidates: () => [], revision: () => 0 } }, { provide: ManagedAIGatewayService, useValue: gateway },
    ] });
    service = TestBed.inject(ProjectAIService);
  });

  it.each(['managed', 'byok', 'anthropic'])('generates and executes non-Chinook SQL and follow-up with %s, without sending rows or credentials in metadata', async (mode) => {
    const fetch = vi.fn(async (_input: unknown, init: RequestInit) => {
      const body = JSON.parse(init.body as string);
      captured.push(body.messages.at(-1).content);
      const content = JSON.stringify({ sql: 'SELECT assetTag FROM Equipment WHERE overdue = 1 LIMIT 100' });
      return new Response(JSON.stringify(mode === 'anthropic' ? { content: [{ type: 'text', text: content }] } : { choices: [{ message: { content } }] }));
    });
    vi.stubGlobal('fetch', fetch);
    const own = mode === 'managed' ? undefined : mode === 'anthropic' ? { ...provider, protocol: 'anthropic-messages' as const } : provider;
    const result = await service.answer(context, 'prod', 'factory', 'Which equipment is overdue?', [], new AbortController().signal, own);
    expect(result.rows).toEqual([{ assetTag: 'pump-1' }]);
    const followup = await service.answer(context, 'prod', 'factory', 'Show those again', [{ id: 'turn', question: 'Which equipment is overdue?', state: 'result', generatedTugql: result.generatedTugql, rows: result.rows }], new AbortController().signal, own);
    expect(followup.rows).toEqual(result.rows);
    expect(captured.join(' ')).toContain('Equipment');
    expect(captured.join(' ')).toContain('assetTag');
    expect(captured.join(' ')).toContain('production');
    expect(captured.join(' ')).toContain('Which equipment is overdue?');
    expect(captured.join(' ')).not.toMatch(/pump-1|test-key|factory.sqlite|Chinook/);
    expect(execute).toHaveBeenCalledTimes(4);
    if (own) { expect(gateway.chat).not.toHaveBeenCalled(); expect(fetch).toHaveBeenCalledTimes(2); }
    else { expect(gateway.chat).toHaveBeenCalledTimes(2); expect(fetch).not.toHaveBeenCalled(); }
  });

  it('reads and uses the selected second source schema rather than another connection’s tables', async () => {
    gateway.chat.mockResolvedValue({ text: '{"sql":"SELECT trackingCode FROM Shipments LIMIT 10"}' });
    const result = await service.answer(context, 'prod', 'shipping', 'Show shipments', [], new AbortController().signal);
    expect(result.rows).toEqual([{ trackingCode: 'parcel-7' }]);
    const request = gateway.chat.mock.calls[0][0];
    const metadata = JSON.parse(request.context[0].text);
    expect(metadata.connectionId).toBe('shipping');
    expect(metadata.schema).toEqual([{ name: 'Shipments', fields: ['trackingCode', 'delivered'] }]);
    expect(JSON.stringify(request)).not.toContain('parcel-7');
  });

  it('rejects a model-selected connection and unbounded or mutating proposals before data dispatch', async () => {
    gateway.chat.mockResolvedValue({ text: '{"sql":"DELETE FROM Equipment","connectionId":"shipping"}' });
    await expect(service.answer(context, 'prod', 'factory', 'Delete equipment', [], new AbortController().signal)).rejects.toThrow('unsupported query proposal');
    expect(execute).toHaveBeenCalledTimes(1); // schema only
    gateway.chat.mockResolvedValue({ text: '{"sql":"SELECT * FROM Equipment"}' });
    await expect(service.answer(context, 'prod', 'factory', 'Everything', [], new AbortController().signal)).rejects.toThrow('LIMIT');
  });

  it('does not silently switch from the pinned project source to an open checksum-matched working copy', async () => {
    vi.spyOn(TestBed.inject(QueryRuntimeRegistry), 'candidates').mockReturnValue([{
      selectionId: 'edited-copy', title: 'Edited equipment',
      connection: {} as import('../ovdb/ovdb-connection').OvdbConnection,
    }]);
    const result = await service.answer(context, 'prod', 'factory', 'Show equipment', [], new AbortController().signal);
    expect(result.rows).toEqual([{ assetTag: 'pump-1' }]);
    expect(execute).toHaveBeenLastCalledWith(expect.objectContaining({ target: { kind: 'browser-sqlite' }, runtimeSelectionId: undefined }));
  });

  it('rejects duplicate names from a real SQLite join instead of collapsing differing values', async () => {
    gateway.chat.mockResolvedValue({ text: JSON.stringify({ sql: "SELECT a.assetTag, b.assetTag FROM Equipment a JOIN Equipment b ON a.assetTag != b.assetTag LIMIT 10" }) });
    await expect(service.answer(context, 'prod', 'factory', 'Compare tags', [], new AbortController().signal)).rejects.toThrow('duplicate column names');
  });

  it('does not dispatch an answer after cancellation during inference', async () => {
    const controller = new AbortController();
    gateway.chat.mockImplementation(async () => { controller.abort(); return { text: '{"sql":"SELECT assetTag FROM Equipment LIMIT 5"}' }; });
    await expect(service.answer(context, 'prod', 'factory', 'Show equipment', [], controller.signal)).rejects.toThrow();
    expect(execute).toHaveBeenCalledTimes(1);
  });

  describe('on a DataTug Cloud (Space) project', () => {
    // REQ browser-execution-target / chat-on-cloud-project: a pinned DemoDB.dev entry runs in browser-sqlite by default.
    const space: ProjectAIContext = { ...context, ref: { storeId: 'firestore', spaceID: 'space1', projectId: 'project1' },
      queries: [{ id: 'Customers', title: 'Customers', connectionId: 'factory',
        request: { queryType: QueryType.TugQL, text: 'from:\n  name: Equipment\nlimit: 100\n' } as ITextQueryRequest }] };
    beforeEach(() => {
      execute.mockImplementation(async (request: QueryDispatchRequest) => {
        expect(request.target).toEqual({ kind: 'browser-sqlite' });
        if (request.definition.id === 'ai-schema')
          return { recordset: { columns: [], rows: [[{ type: 'string', value: 'Equipment' }, { type: 'string', value: 'assetTag' }]] } };
        return { recordset: { columns: [{ name: 'assetTag', type: 'string' }], rows: [[{ type: 'string', value: 'pump-1' }]] } };
      });
    });

    it('reads a Space project\'s entities from its dev environment, as all_entities and entity require one', async () => {
      const assets = TestBed.inject(ProjectAssetsReadService) as unknown as { environments: () => unknown; entities: () => unknown };
      assets.environments = () => of([{ id: 'prod' }, { id: 'dev' }]);
      assets.entities = vi.fn(() => { throw new Error('the environment-less entity read answers 400 for a Space project'); });
      const queries = TestBed.inject(QueriesService) as unknown as { getQueriesFolder: () => unknown };
      queries.getQueriesFolder = () => of({ id: '~', items: [] }, { id: '~', items: [] });
      const loaded = await service.context(space.ref, new AbortController().signal);
      expect(hostedAssets.entities).toHaveBeenCalledWith(space.ref, 'dev');
      expect(hostedAssets.entity).toHaveBeenCalledWith(space.ref, 'dev', 'Equipment');
      expect(assets.entities).not.toHaveBeenCalled();
      expect(loaded.entities).toEqual([{ id: 'Equipment', fields: [{ id: 'assetTag', type: 'string' }] }]);
    });

    it('defaults a fixture-backed connection to browser-sqlite for generated SQL, never the saved-query server runtime', async () => {
      const result = await service.answer(space, 'prod', 'factory', 'Show the first three customers', [], new AbortController().signal);
      expect(result.rows).toEqual([{ assetTag: 'pump-1' }]);
      expect(JSON.parse(gateway.chat.mock.calls[0][0].context[0].text).runtime).toBe('browser-sqlite');
      expect(execute).toHaveBeenCalledTimes(2);
    });

    it('runs a saved TugQL query the model picks in browser-sqlite too', async () => {
      gateway.chat.mockResolvedValue({ text: '{"queryId":"Customers"}' });
      const result = await service.answer(space, 'prod', 'factory', 'Run Customers', [], new AbortController().signal);
      expect(result.rows).toEqual([{ assetTag: 'pump-1' }]);
      expect(execute).toHaveBeenLastCalledWith(expect.objectContaining({ queryId: 'Customers', target: { kind: 'browser-sqlite' } }));
    });

    it('offers saved TugQL text queries too, not only TugQL YAML', async () => {
      const text: ProjectAIContext = { ...space, queries: [{ id: 'TopEquipment', title: 'Top equipment', connectionId: 'factory',
        request: { queryType: QueryType.TugQL, text: 'FROM Equipment\nLIMIT 10' } as ITextQueryRequest },
      { id: 'Unbounded', connectionId: 'factory', request: { queryType: QueryType.TugQL, text: 'FROM Equipment' } as ITextQueryRequest }] };
      gateway.chat.mockResolvedValue({ text: '{"queryId":"TopEquipment"}' });
      const result = await service.answer(text, 'prod', 'factory', 'Top equipment', [], new AbortController().signal);
      expect(result.rows).toEqual([{ assetTag: 'pump-1' }]);
      const offered = JSON.parse(gateway.chat.mock.calls[0][0].context[0].text).queries.map((query: { id: string }) => query.id);
      expect(offered).toEqual(['TopEquipment']);
    });

    it('builds the answer\'s YAML from the TugQL document, not by reading TugQL text as YAML', async () => {
      // `assetTag = 'pump: 1'` looks like a YAML `key: value`; read as YAML, the text would become one bogus mapping.
      const text: ProjectAIContext = { ...space, queries: [{ id: 'Pump', title: 'Pump', connectionId: 'factory',
        request: { queryType: QueryType.TugQL, text: "FROM Equipment\nWHERE assetTag = 'pump: 1'\nLIMIT 10" } as ITextQueryRequest }] };
      gateway.chat.mockResolvedValue({ text: '{"queryId":"Pump"}' });
      const result = await service.answer(text, 'prod', 'factory', 'Show pump 1', [], new AbortController().signal);
      const document = parseYaml(result.tugqlYaml) as { from?: { name?: string }; limit?: number; where?: unknown };
      expect(document.from?.name).toBe('Equipment');
      expect(document.limit).toBe(10);
      expect(JSON.stringify(document.where)).toContain('pump: 1');
      expect(result.tugql).toBe("FROM Equipment\nWHERE assetTag = 'pump: 1'\nLIMIT 10");
    });

    it('returns a YAML-body query\'s document as the answer\'s YAML', async () => {
      gateway.chat.mockResolvedValue({ text: '{"queryId":"Customers"}' });
      const result = await service.answer(space, 'prod', 'factory', 'Run Customers', [], new AbortController().signal);
      expect(parseYaml(result.tugqlYaml)).toEqual({ from: { name: 'Equipment' }, limit: 100 });
      expect(result.tugql).toBe('from:\n  name: Equipment\nlimit: 100\n');
    });

    it('keeps the answer, with the raw text as its YAML, when the TugQL conversion fails after the query ran', async () => {
      const text: ProjectAIContext = { ...space, queries: [{ id: 'Pump', title: 'Pump', connectionId: 'factory',
        request: { queryType: QueryType.TugQL, text: 'FROM Equipment\nLIMIT 10' } as ITextQueryRequest }] };
      const ran = execute.getMockImplementation() as (request: QueryDispatchRequest) => Promise<unknown>;
      execute.mockImplementation(async (request: QueryDispatchRequest) => {
        const result = await ran(request);
        // After the query ran, its text no longer converts: the answer must survive that.
        if (request.definition.id === 'Pump') (request.definition.request as ITextQueryRequest).text = 'FROM';
        return result;
      });
      gateway.chat.mockResolvedValue({ text: '{"queryId":"Pump"}' });
      const result = await service.answer(text, 'prod', 'factory', 'Show pump', [], new AbortController().signal);
      expect(result.rows).toEqual([{ assetTag: 'pump-1' }]);
      expect(result.tugqlYaml).toBe('FROM');
    });

    it('answers from an AI TugQL JSON proposal on an open working copy, as YAML', async () => {
      vi.spyOn(TestBed.inject(QueryRuntimeRegistry), 'candidates').mockReturnValue([{
        selectionId: 'edited-copy', title: 'Edited equipment',
        connection: { descriptor: { schemas: { collections: { Equipment: { source: { name: 'Equipment' }, fields: { assetTag: {} } } } } } } as unknown as import('../ovdb/ovdb-connection').OvdbConnection,
      }]);
      execute.mockImplementation(async (request: QueryDispatchRequest) => {
        expect(request.runtimeSelectionId).toBe('edited-copy');
        return { recordset: { columns: [{ name: 'assetTag', type: 'string' }], rows: [[{ type: 'string', value: 'pump-1' }]] } };
      });
      gateway.chat.mockResolvedValue({ text: JSON.stringify({ tugql: { from: { name: 'Equipment' }, limit: 10 } }) });
      const result = await service.answer(space, 'prod', 'factory', 'Show equipment', [], new AbortController().signal, undefined, 'edited-copy');
      expect(result.rows).toEqual([{ assetTag: 'pump-1' }]);
      expect(parseYaml(result.tugqlYaml)).toEqual({ from: { name: 'Equipment' }, limit: 10 });
      expect(JSON.parse(result.tugql)).toEqual({ from: { name: 'Equipment' }, limit: 10 });
      expect(result.sql).toBe('');
    });

    it('keeps the server runtime for a Space connection without a pinned fixture and for local agent projects', () => {
      expect(defaultsToBrowserSqlite(space.ref, space.connections[0])).toBe(true);
      expect(defaultsToBrowserSqlite(space.ref, { id: 'pg', storage: 'postgres' })).toBe(false);
      expect(defaultsToBrowserSqlite(space.ref, { id: 'unpinned', storage: 'sqlite', browserFixture: { url: '/x.sqlite' } })).toBe(false);
      expect(defaultsToBrowserSqlite(context.ref, context.connections[0])).toBe(true);
      expect(defaultsToBrowserSqlite({ storeId: 'agent', projectId: 'p' }, context.connections[0])).toBe(false);
      expect(defaultsToBrowserSqlite(space.ref, undefined)).toBe(false);
    });
  });
});
