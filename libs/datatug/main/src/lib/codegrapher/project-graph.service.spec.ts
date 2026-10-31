import { AgentLinkApiService } from '../agent-links/agent-link-api.service';
import { TestBed } from '@angular/core/testing';
import { of, Subject, throwError } from 'rxjs';
import { afterEach, expect, it, vi } from 'vitest';
import { ProjectGraphService } from './project-graph.service';
import { ProjectQueryApiService } from '../services/project/project-query-api.service';
import { ProjectAssetsReadService } from '../services/project/project-assets-read.service';
import { GithubProjectReaderService } from '../services/repo/github/github-project-reader.service';
import { QueriesService } from '../queries/queries.service';
import { QueryDispatchService } from '../queries/query-dispatch.service';
import { ProjectMeaningsService } from '../meanings/project-meanings.service';
import { DetectiveClientService } from '../detective/detective-client.service';
const ref = {
  storeId: 'github',
  projectId: 'datatug-demo-project@datatug@demo-project-1',
  branch: 'release',
};
afterEach(() => TestBed.resetTestingModule());
function setup() {
  const github = {
    listDirectory: vi.fn(),
    getRawJson: vi.fn(),
    visitEpoch: () => 1,
  };
  const agent = { tableSchema: vi.fn() };
  const api = { summary: vi.fn() };
  const dispatch = { connectionCatalog: vi.fn() };
  TestBed.configureTestingModule({
    providers: [
      { provide: AgentLinkApiService, useValue: agent },
      { provide: GithubProjectReaderService, useValue: github },
      { provide: ProjectQueryApiService, useValue: api },
      { provide: QueryDispatchService, useValue: dispatch },
      ...[
        ProjectAssetsReadService,
        QueriesService,
        ProjectMeaningsService,
        DetectiveClientService,
      ].map((provide) => ({ provide, useValue: {} })),
    ],
  });
  return {
    service: TestBed.inject(ProjectGraphService),
    agent,
    github,
    api,
    dispatch,
    signal: new AbortController().signal,
  };
}
it('reads all declared connection catalogs and logs at the selected project revision', async () => {
  const { service, github, signal } = setup();
  github.listDirectory.mockReturnValue(
    of(
      ['demo-db.json', 'shipping.json', 'logs.json'].map((name) => ({
        type: 'file',
        name,
      })),
    ),
  );
  github.getRawJson.mockImplementation((_address: string, path: string) =>
    of(
      path.endsWith('logs.json')
        ? { format: 'datatug-log-sources/v1', sources: [{ id: 'logs' }] }
        : {
            format: 'datatug-demo-connections/v1',
            connections: [
              { id: path.includes('shipping') ? 'shipping' : 'chinook' },
            ],
          },
    ),
  );
  expect((await service.connections(ref, signal)).map((c) => c.id)).toEqual([
    'chinook',
    'shipping',
    'logs',
  ]);
  expect(github.listDirectory).toHaveBeenCalledWith(
    expect.stringContaining('release'),
    'connections',
    { requireComplete: true },
  );
  expect(github.getRawJson).toHaveBeenCalledTimes(3);
});
it('does not turn an incomplete repository tree into a successful empty source list', async () => {
  const { service, github, signal } = setup();
  github.listDirectory.mockReturnValue(
    throwError(() => new Error('Truncated tree')),
  );
  await expect(service.connections(ref, signal)).rejects.toThrow(
    'Truncated tree',
  );
});
it('rechecks current project access instead of trusting the previously displayed summary', async () => {
  const { service, api, signal } = setup();
  const privateRef = {
    storeId: 'firestore',
    projectId: 'private',
    spaceID: 'owner-space',
    projectApi: 'cloud' as const,
  };
  api.summary
    .mockReturnValueOnce(of({ title: 'Readable' }))
    .mockReturnValueOnce(of(undefined));
  await service.requireReadable(privateRef, signal);
  await expect(service.requireReadable(privateRef, signal)).rejects.toThrow(
    'Project access',
  );
  expect(api.summary).toHaveBeenNthCalledWith(2, privateRef);
});

it('enriches stored catalog identities using existing columns and composite reference metadata without row requests', async () => {
  const { service, github, signal } = setup();
  github.getRawJson.mockImplementation((_address: string, path: string) =>
    of(
      path.endsWith('.db.json')
        ? { dbModel: 'chinook' }
        : path.endsWith('.refs.json')
          ? {
              foreignKeys: [
                {
                  name: 'composite',
                  table: { schema: 'main', name: 'Invoice' },
                  columns: ['CustomerId', 'TenantId'],
                  refTable: { schema: 'main', name: 'Customer' },
                  refColumns: ['CustomerId', 'TenantId'],
                },
              ],
            }
          : {
              columns: [
                { name: 'CustomerId', dbType: 'INTEGER', isNullable: false },
              ],
            },
    ),
  );
  const storage = await service.enrichStorage(
    ref,
    {
      storedCatalog: true,
      source: 'db',
      environment: 'local',
      catalog: 'chinook',
      name: 'Schema',
      observedAt: new Date().toISOString(),
      tables: [{ schema: 'main', name: 'Invoice', dbType: 'BASE TABLE' }],
      tableHref: () => '',
    },
    signal,
  );
  expect(storage.tables[0].columns?.[0].name).toBe('CustomerId');
  expect(storage.tables[0].foreignKeys?.[0].columns).toEqual([
    'CustomerId',
    'TenantId',
  ]);
  expect(storage.observedAt).toBeUndefined();
  expect(github.getRawJson.mock.calls.map((call) => call[1])).toEqual([
    'environments/local/catalogs/chinook/chinook.db.json',
    'dbmodels/chinook/chinook.refs.json',
    'dbmodels/chinook/main/tables/Invoice/main.Invoice.columns.json',
  ]);
});

it('loads native agent schema through its existing metadata operation without guessing missing nullability', async () => {
  const { service, agent, signal } = setup();
  agent.tableSchema.mockReturnValue(
    of({
      columns: [{ name: 'Id', type: 'INTEGER' }],
      primaryKey: ['Id'],
      foreignKeys: [],
      referencedBy: [],
    }),
  );
  const input = {
    storedCatalog: true,
    source: 'catalog',
    environment: 'qa',
    catalog: 'catalog',
    name: 'DB',
    tables: [{ schema: 'dbo', name: 'Thing', dbType: 'BASE TABLE' }],
    tableHref: () => '',
  };
  const storage = await service.enrichStorage(
    { storeId: 'localhost:8989', projectId: 'private' },
    input,
    signal,
  );
  expect(agent.tableSchema).toHaveBeenCalledWith({
    storeId: 'localhost:8989',
    project: 'private',
    env: 'qa',
    source: 'catalog',
    table: { schema: 'dbo', name: 'Thing' },
  });
  expect(storage.tables[0].columns?.[0].isNullable).toBeUndefined();
  expect(storage.tables[0].primaryKey?.columns).toEqual(['Id']);
  await service.enrichStorage(
    { storeId: 'localhost:8989', projectId: 'private', branch: 'other' },
    input,
    signal,
  );
  expect(agent.tableSchema).toHaveBeenCalledTimes(1);
});

it('awaits the actual authorized cloud query folder instead of a synthetic empty UI loading state', () => {
  const response = new Subject<unknown>(),
    received: unknown[] = [];
  const cloud = {
    storeId: 'firestore',
    projectId: 'p',
    spaceID: 's',
    projectApi: 'cloud' as const,
  };
  const folder = vi.fn(() => response);
  const source = QueriesService.prototype.getLoadedQueriesFolder.call(
    { injector: { get: () => ({ folder }) } } as never,
    cloud,
  );
  const subscription = source.subscribe((value) => received.push(value));
  expect(received).toEqual([]);
  response.next({
    id: '~',
    folders: [],
    items: [
      {
        id: 'saved',
        title: 'Saved cloud query',
        type: 'SQL',
        connectionId: 'warehouse',
      },
    ],
  });
  expect(received).toMatchObject([
    { items: [{ id: 'saved', connectionId: 'warehouse' }] },
  ]);
  expect(folder).toHaveBeenCalledWith(cloud);
  subscription.unsubscribe();
});

it('uses native saved-query and entity item links and omits unsupported meaning item links', async () => {
  const { service, api, dispatch, signal } = setup();
  const privateRef = {
    storeId: 'github.com',
    projectId: 'repo@owner@folder',
    projectApi: 'cloud' as const,
    branch: 'release',
  };
  api.summary.mockReturnValue(of({ title: 'Project' }));
  dispatch.connectionCatalog.mockResolvedValue([]);
  Object.assign(TestBed.inject(ProjectAssetsReadService), {
    environments: () => of([]),
    boards: () => of([]),
    entities: () => of([{ id: 'customer', title: 'Customer' }]),
  });
  Object.assign(TestBed.inject(QueriesService), {
    getLoadedQueriesFolder: () =>
      of({
        id: '~',
        folders: [{ id: 'sales', items: [{ id: 'orders', title: 'Orders' }] }],
      }),
  });
  Object.assign(TestBed.inject(ProjectMeaningsService), {
    catalog: () =>
      of({
        entities: [
          {
            documentId: 'project',
            conceptId: 'customer',
            name: 'Customer',
            resources: [],
            fields: [],
          },
        ],
      }),
  });
  vi.spyOn(service, 'context').mockResolvedValue({
    id: 'scope',
    name: 'Project',
    href: 'https://datatug.app/project/github.com/owner/repo/folder?ref=release',
    provider: 'Cloud',
    generatedAt: new Date().toISOString(),
  });
  const graph = await service.project(privateRef, signal);
  const query = new URL(
    graph.nodes.find((n) => n.kind === 'query')?.href as string,
  );
  expect(query.searchParams.get('id')).toBe('sales/orders');
  expect(query.searchParams.get('branch')).toBe('release');
  expect(graph.nodes.find((n) => n.kind === 'entity')?.href).toContain(
    '/entity/customer',
  );
  expect(graph.nodes.find((n) => n.kind === 'meaning')?.href).toBeUndefined();
});

it('retains a public table identity with explicit incomplete detail when a stored column read fails', async () => {
  const { service, github, signal } = setup();
  github.getRawJson.mockImplementation((_address: string, path: string) =>
    path.endsWith('.columns.json')
      ? throwError(() => new Error('private endpoint error text'))
      : of(path.endsWith('.db.json') ? { dbModel: 'chinook' } : {}),
  );
  const result = await service.enrichStorage(
    ref,
    {
      storedCatalog: true,
      source: 'db',
      environment: 'local',
      catalog: 'chinook',
      name: 'DB',
      tables: [{ schema: 'main', name: 'Invoice', dbType: 'BASE TABLE' }],
      tableHref: () => '',
    },
    signal,
  );
  expect(result.tables[0].name).toBe('Invoice');
  expect(result.tables[0].columns).toBeUndefined();
  expect(result.diagnostics?.join(' ')).toContain('incomplete');
  expect(JSON.stringify(result)).not.toContain('private endpoint error');
  expect(result.observedAt).toBeUndefined();
});
it('omits denied private table metadata rather than retaining cached columns', async () => {
  const { service, agent, signal } = setup();
  agent.tableSchema.mockReturnValue(
    throwError(() => new Error('access denied')),
  );
  const result = await service.enrichStorage(
    { storeId: 'localhost:8989', projectId: 'private' },
    {
      storedCatalog: true,
      source: 'db',
      environment: 'dev',
      catalog: 'main',
      name: 'DB',
      tables: [
        {
          schema: 'hidden',
          name: 'Restricted',
          dbType: 'BASE TABLE',
          columns: [{ name: 'cached-secret', dbType: 'text' }],
        },
      ],
      tableHref: () => '',
    },
    signal,
  );
  expect(result.tables).toEqual([]);
  expect(JSON.stringify(result)).not.toContain('Restricted');
  expect(JSON.stringify(result)).not.toContain('cached-secret');
  expect(result.diagnostics?.join(' ')).toContain('incomplete');
});

it.each([true, false])(
  'collects the owning cloud/Detective metadata contract (dedicatedSpace=%s)',
  async (dedicatedSpace) => {
    const { service, api, dispatch, signal } = setup();
    const cloudRef = {
      storeId: 'firestore',
      spaceID: 'space',
      projectId: 'project',
    };
    api.summary.mockReturnValue(of({ title: 'Project', dedicatedSpace }));
    dispatch.connectionCatalog.mockResolvedValue([
      {
        id: 'chinook-sqlite',
        dataset: 'chinook',
        storage: 'sqlite',
        environments: ['dev'],
        browserFixture: {
          url: '/assets/showcase/chinook.sqlite',
          bytes: 1007616,
        },
        fixtureSha256: 'a'.repeat(64),
      },
    ]);
    const boards = vi.fn(() => of([{ id: 'sales', title: 'Sales' }]));
    const board = vi.fn(() =>
      of({ id: 'sales', rows: [{ queryId: 'orders' }] }),
    );
    Object.assign(TestBed.inject(ProjectAssetsReadService), {
      environments: () => of([]),
      boards,
      board,
      entities: () => of([]),
    });
    Object.assign(TestBed.inject(QueriesService), {
      getLoadedQueriesFolder: () =>
        of({ id: '~', items: [{ id: 'orders', title: 'Orders' }] }),
    });
    Object.assign(TestBed.inject(ProjectMeaningsService), {
      catalog: () => of({ entities: [] }),
    });
    const state = vi.fn(() =>
      of({ checks: [{ id: 'check', title: 'Check' }] }),
    );
    Object.assign(TestBed.inject(DetectiveClientService), { state });
    vi.spyOn(service, 'context').mockResolvedValue({
      id: 'scope',
      name: 'Project',
      href: 'https://datatug.app/space/space/store/firestore/project/project',
      provider: 'Cloud',
      generatedAt: new Date().toISOString(),
    });
    const detectiveContext = {
      kind: 'cloud' as const,
      storage: 'firestore' as const,
      spaceID: 'space',
      project: 'project',
      principal: 'actor',
    };
    const graph = await service.project(cloudRef, signal, detectiveContext);
    expect(boards).toHaveBeenCalledWith(
      cloudRef,
      dedicatedSpace ? 'dev' : undefined,
    );
    expect(board).toHaveBeenCalledWith(
      cloudRef,
      'sales',
      dedicatedSpace ? 'dev' : undefined,
    );
    const source = graph.nodes.find((node) => node.kind === 'source');
    if (dedicatedSpace) {
      expect(source?.href).toBe(
        'https://datatug.app/space/space/store/firestore/project/project/browser-db/chinook-sqlite',
      );
      expect(state).not.toHaveBeenCalled();
      expect(graph.nodes.some((node) => node.kind === 'check')).toBe(false);
      expect(graph.diagnostics).toContain(
        'Check metadata is unsupported for this project.',
      );
    } else {
      expect(source?.href).toBeUndefined();
      expect(state).toHaveBeenCalledWith(detectiveContext);
      expect(graph.nodes.some((node) => node.kind === 'check')).toBe(true);
    }
    const boardNode = graph.nodes.find((node) => node.kind === 'board');
    const queryNode = graph.nodes.find((node) => node.kind === 'query');
    expect(graph.edges).toContainEqual(
      expect.objectContaining({
        source: boardNode?.id,
        target: queryNode?.id,
        kind: 'uses',
      }),
    );
  },
);
