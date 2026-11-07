import { ProjectItemVisibilityService } from '../project/lifecycle/project-item-visibility.service';
import coreComparison from './testdata/core-v070-query-comparison.json';
import { DevicePersonalQueries } from './device-personal-queries';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom, lastValueFrom, of } from 'rxjs';
import { SneatAuthStateService } from '@sneat/auth-core';
import { ProjectQueryApiService } from '../services/project/project-query-api.service';

import {
  AGENT_PERSONAL_QUERIES_UNSUPPORTED_MESSAGE,
  QueriesService,
} from './queries.service';
import { QUERY_PROJ_ITEM_SERVICE } from './queries.service.token';
import { GithubProjectReaderService } from '../services/repo/github/github-project-reader.service';
import { IProjectRef } from '../core/project-context';
import { StoreApiService } from '../services/repo/store-api.service';

describe('QueriesService', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        QueriesService,
        {
          provide: QUERY_PROJ_ITEM_SERVICE,
          useValue: {
            getFolder: vi.fn(),
            getProjItem: vi.fn(),
            createProjItem: vi.fn(),
            updateProjItem: vi.fn(),
            deleteProjItem: vi.fn(),
          },
        },
      ],
    });
  });

  it('should be created', () => {
    expect(TestBed.inject(QueriesService)).toBeTruthy();
  });
});

it('creates a native query folder with the typed provider request and response identity',async()=>{
  const ref:IProjectRef={storeId:'http-localhost:8123',projectId:'project',projectApi:'local',branch:'main'};
  const put=vi.fn(()=>of({id:'monthly',items:[],folders:[]}));
  const legacy=vi.fn();
  TestBed.configureTestingModule({providers:[{provide:QUERY_PROJ_ITEM_SERVICE,useValue:{createProjItem:legacy}},{provide:StoreApiService,useValue:{put}}]});
  const service=TestBed.inject(QueriesService);
  expect((await firstValueFrom(service.createQueryFolder(ref,'~/reports','monthly'))).id).toBe('monthly');
  expect(put).toHaveBeenCalledWith(ref.storeId,'/queries/create_folder',{storage:'local',project:'project',path:'~/reports',name:'monthly',branch:'main'},{params:{storage:'local',project:'project'}});
  expect(legacy).not.toHaveBeenCalled();
  await expect(firstValueFrom(service.createQueryFolder({storeId:'github.com',projectId:'demo'},'~','folder'))).rejects.toThrow('does not support');
  expect(put).toHaveBeenCalledTimes(1);
});

it('loads a Space-owned saved-query folder through authenticated revision transport', async () => {
  const ref: IProjectRef = { storeId: 'firestore', spaceID: 'S1', projectId: 'P1' };
  const folder = vi.fn(() => of({ id: '~', items: [{ id: 'genre-mix', title: 'Genre mix', type: 'SQL', connectionId: 'chinook-sqlite' }] }));
  const read = vi.fn(() => of({ query: { folderPath: '', id: 'genre-mix', title: 'Genre mix', type: 'SQL', text: 'SELECT 1', connectionId: 'chinook-sqlite' }, revision: 'r1' }));
  const raw = vi.fn();
  TestBed.configureTestingModule({ providers: [
    QueriesService,
    { provide: QUERY_PROJ_ITEM_SERVICE, useValue: { getFolder: raw, getProjItem: raw } },
    { provide: GithubProjectReaderService, useValue: { getQueriesFolder: raw, getQuery: raw } },
    { provide: SneatAuthStateService, useValue: { authState: of({ status: 'authenticated', user: { uid: 'actor_1' } }) } },
    { provide: ProjectQueryApiService, useValue: { folder, read } },
  ] });
  const service = TestBed.inject(QueriesService);
  const result = await lastValueFrom(service.getQueriesFolder(ref, '~', 'shared'));
  expect(folder).toHaveBeenCalledWith(ref);
  expect(result?.items?.[0]).toMatchObject({ id: 'genre-mix', connectionId: 'chinook-sqlite', request: { queryType: 'SQL', text: '' } });
  const detail = await lastValueFrom(service.getQuery(ref, 'genre-mix'));
  expect(read).toHaveBeenCalledWith(ref, 'genre-mix', undefined);
  expect(detail.request).toEqual({ queryType: 'SQL', text: 'SELECT 1' });
  expect(raw).not.toHaveBeenCalled();
});

/**
 * S155 — founder ruling 2026-09-10: "Query page does not show query text and
 * linked entities/collections". These pin down that `QueriesService.getQuery()`'s
 * GitHub-store branch (`isGithubStoreId`, PR #112) already carries both all the
 * way through to `IQueryDef` — the query BODY (`request.text`, from
 * `GithubProjectReaderService.getQuery()`'s own raw-file read, mocked here rather
 * than HTTP directly since that method's own contract is exercised end to end by
 * `github-project-reader.service.spec.ts`) and the linked-entity metadata
 * (`parameters[].meta.entity` / `recordsets[].columns[].meta.entity`) a query's
 * `.query.json` definition file carries. Both were ALREADY correct before this
 * task (confirmed live against the real demo project, and by
 * `github-project-reader.service.spec.ts`'s own pre-existing `getQuery` coverage)
 * — the actual gap this task fixes is downstream, in the query PAGE's own
 * template never rendering either (see `query-page.component.spec.ts`'s own
 * S155 describe blocks). Kept here anyway as the GitHub-store data-layer
 * regression lock the task brief asked for.
 */
describe('QueriesService — GitHub-store getQuery (S155)', () => {
  const projRef: IProjectRef = {
    storeId: 'github.com',
    projectId: 'datatug-demo-projects@datatug@demo-project-1',
  };

  function createService(getQuery: (projectId: string, id: string) => unknown) {
    TestBed.configureTestingModule({
      providers: [
        QueriesService,
        {
          provide: QUERY_PROJ_ITEM_SERVICE,
          useValue: { getFolder: vi.fn(), getProjItem: vi.fn() },
        },
        { provide: GithubProjectReaderService, useValue: { getQuery } },
      ],
    });
    return TestBed.inject(QueriesService);
  }

  it('preserves and validates Core70 comparison metadata in the ordinary query adapter', async () => {
    const service = createService(() => of(coreComparison));
    expect(await firstValueFrom(service.getQuery({ storeId: 'github.com', projectId: 'o/r' }, 'pair')))
      .toMatchObject({ comparison: coreComparison.comparison, parameters: coreComparison.parameters, recordsets: coreComparison.recordsets });
  });
  it('the legacy ".sql.json" shape (no parameters/recordsets at all, e.g. real demo-project-1 artists_with_albums) — text comes through, no linked entities to report', () => {
    const service = createService(() =>
      of({
        id: 'artists_with_albums',
        title: 'Artists with albums',
        type: 'SQL',
        text: 'SELECT ar.* FROM Artist as ar',
      }),
    );

    let result: import('../models/definition/query-def').IQueryDef | undefined;
    service
      .getQuery(projRef, 'artists/artists_with_albums')
      .subscribe((def) => (result = def));

    expect(result?.request).toEqual({ queryType: 'SQL', text: 'SELECT ar.* FROM Artist as ar' });
    expect(result?.parameters).toBeUndefined();
    expect(result?.recordsets).toBeUndefined();
  });

  it('a TugQL query (real demo-project-1 customer-invoices shape) — text AND linked-entity metadata both come through', () => {
    const service = createService(() =>
      of({
        id: 'customer-invoices',
        title: 'Customer invoices',
        type: 'TugQL',
        text: 'from:\n  name: Invoice\n',
        parameters: [
          { id: 'CustomerId', type: 'integer', meta: { entity: 'Customer', field: 'ID' } },
        ],
        recordsets: [
          {
            columns: [
              { name: 'InvoiceId', type: 'integer', meta: { entity: 'Invoice', field: 'ID' } },
            ],
          },
        ],
      }),
    );

    let result: import('../models/definition/query-def').IQueryDef | undefined;
    service
      .getQuery(projRef, 'customers/customer-invoices')
      .subscribe((def) => (result = def));

    expect(result?.request).toEqual({ queryType: 'TugQL', text: 'from:\n  name: Invoice\n' });
    expect(result?.parameters?.[0].meta).toEqual({ entity: 'Customer', field: 'ID' });
    expect(result?.recordsets?.[0].columns[0].meta).toEqual({ entity: 'Invoice', field: 'ID' });
  });

  it('no longer reads a legacy DTQL item as TugQL', () => {
    const service = createService(() => of({ id: 'q', type: 'DTQL', text: 'from:\n  name: Invoice\n' }));
    let result: import('../models/definition/query-def').IQueryDef | undefined;
    service.getQuery(projRef, 'demodb/q').subscribe((def) => (result = def));
    expect(result?.request.queryType).toBe('DTQL');
  });
});

/**
 * S163 — founder-reported follow-up: "On a GitHub-store project the
 * Queries page's `personal` and `shared` tabs list the same files". Before
 * this fix, `getQueriesFolder()` ignored `rootFolder` entirely for a
 * GitHub-store project, always calling `GithubProjectReaderService.
 * getQueriesFolder()` — which can only ever return the repo's own SHARED
 * `queries/` tree (datatug-core's `"~"` root, `pkg/datatug/proj_item.go`) —
 * regardless of which tab asked for it. These pin down the fix: `rootFolder
 * === 'personal'` short-circuits BEFORE ever calling the reader (so a bug
 * in the reader mock below would not accidentally mask a regression), and
 * `'shared'`/unset both still reach the SAME shared tree as before.
 */
describe('QueriesService.getQueriesFolder — GitHub-store personal vs shared (S163)', () => {
  const projRef: IProjectRef = {
    storeId: 'github.com',
    projectId: 'datatug-demo-projects@datatug@demo-project-1',
  };

  const sharedFolder = {
    id: '~',
    items: [{ id: 'artists_with_albums', title: 'Artists with albums', type: 'SQL' }],
  };

  function createService(getQueriesFolder: ReturnType<typeof vi.fn>) {
    TestBed.configureTestingModule({
      providers: [
        QueriesService,
        {
          provide: QUERY_PROJ_ITEM_SERVICE,
          useValue: { getFolder: vi.fn(), getProjItem: vi.fn() },
        },
        { provide: GithubProjectReaderService, useValue: { getQueriesFolder } },
      ],
    });
    return TestBed.inject(QueriesService);
  }

  it('lists device personal copies without reading the shared repository tree', async () => {
    const getQueriesFolder = vi.fn(() => of(sharedFolder));
    const service = createService(getQueriesFolder);

    vi.spyOn(TestBed.inject(DevicePersonalQueries), 'list').mockResolvedValue([]);
    const folder = await lastValueFrom(service.getQueriesFolder(projRef, '~', 'personal'));
    expect(folder).toEqual({ id: 'user:device', title: 'On this device', items: [], folders: [] });
    expect(getQueriesFolder).not.toHaveBeenCalled();
  });

  it('rootFolder "shared" still reads the repo\'s own shared queries tree', () => {
    const getQueriesFolder = vi.fn(() => of(sharedFolder));
    const service = createService(getQueriesFolder);

    let result: import('../models/definition/query-def').IQueryFolder | null | undefined;
    service
      .getQueriesFolder(projRef, '~', 'shared')
      .subscribe((folder) => (result = folder));

    expect(getQueriesFolder).toHaveBeenCalledWith(projRef.projectId);
    expect(result?.items?.map((i) => i.id)).toEqual(['artists_with_albums']);
  });

  it('an unset rootFolder (e.g. a plain folder-navigation call) still reads the shared tree, same as before this fix', () => {
    const getQueriesFolder = vi.fn(() => of(sharedFolder));
    const service = createService(getQueriesFolder);

    let result: import('../models/definition/query-def').IQueryFolder | null | undefined;
    service.getQueriesFolder(projRef, '~').subscribe((folder) => (result = folder));

    expect(getQueriesFolder).toHaveBeenCalledWith(projRef.projectId);
    expect(result?.items?.map((i) => i.id)).toEqual(['artists_with_albums']);
  });
});

/**
 * S174 — datatug-cli v0.24.0 (api-contract.md PR #55) adds
 * `GET /datatug/queries/all_queries?root=personal` for an agent-backed
 * store (NOT GitHub — that's S163's own describe block above — and not
 * DataTug Cloud/Firestore, which `ProjectItemService.getFolder()` branches
 * on before ever reaching the HTTP call these tests stand in for via the
 * mocked `QUERY_PROJ_ITEM_SERVICE.getFolder`). These pin down: the wire
 * `root` argument `getQueriesFolder()` passes down to `projItemService.
 * getFolder()` per `rootFolder`; the `id === '~'` fallback (an old agent
 * that ignored `root=personal` and returned the shared tree) raising
 * `AGENT_PERSONAL_QUERIES_UNSUPPORTED_MESSAGE`; and a real (v0.24.0+),
 * merely-empty personal root passing through untouched.
 */
describe('QueriesService.getQueriesFolder — agent-backed root=personal (S174)', () => {
  const projRef: IProjectRef = {
    storeId: 'localhost:8989',
    projectId: 'demo-project',
  };

  function createService(getFolder: ReturnType<typeof vi.fn>) {
    TestBed.configureTestingModule({
      providers: [
        QueriesService,
        {
          provide: QUERY_PROJ_ITEM_SERVICE,
          useValue: { getFolder, getProjItem: vi.fn() },
        },
      ],
    });
    return TestBed.inject(QueriesService);
  }

  it('rootFolder "personal" sends root="personal" down to projItemService.getFolder', () => {
    const getFolder = vi.fn(() => of({ id: 'user:admin', items: [] }));
    const service = createService(getFolder);

    service.getQueriesFolder(projRef, '~', 'personal').subscribe();

    expect(getFolder).toHaveBeenCalledWith(projRef, '~', 'personal');
  });

  it('rootFolder "shared" sends no root argument — byte-identical to before this fix', () => {
    const getFolder = vi.fn(() =>
      of({ id: '~', items: [{ id: 'artists_with_albums', title: 'x', type: 'SQL' }] }),
    );
    const service = createService(getFolder);

    service.getQueriesFolder(projRef, '~', 'shared').subscribe();

    expect(getFolder).toHaveBeenCalledWith(projRef, '~', undefined);
  });

  it('an unset rootFolder also sends no root argument, same as "shared"', () => {
    const getFolder = vi.fn(() => of({ id: '~', items: [] }));
    const service = createService(getFolder);

    service.getQueriesFolder(projRef, '~').subscribe();

    expect(getFolder).toHaveBeenCalledWith(projRef, '~', undefined);
  });

  it('a "~" response to a root=personal request (old agent, ignored `root`) errors with AGENT_PERSONAL_QUERIES_UNSUPPORTED_MESSAGE and lists nothing', () => {
    const sharedFolder = {
      id: '~',
      items: [{ id: 'artists_with_albums', title: 'Artists with albums', type: 'SQL' }],
    };
    const getFolder = vi.fn(() => of(sharedFolder));
    const service = createService(getFolder);

    const next = vi.fn();
    const error = vi.fn();
    service.getQueriesFolder(projRef, '~', 'personal').subscribe({ next, error });

    expect(next).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({ message: AGENT_PERSONAL_QUERIES_UNSUPPORTED_MESSAGE }),
    );
  });

  it('an empty "user:<id>" response to root=personal (real v0.24.0+ agent, no personal queries yet) passes through — no error, no items', () => {
    const getFolder = vi.fn(() => of({ id: 'user:admin' }));
    const service = createService(getFolder);

    let result: import('../models/definition/query-def').IQueryFolder | null | undefined;
    const error = vi.fn();
    service
      .getQueriesFolder(projRef, '~', 'personal')
      .subscribe({ next: (folder) => (result = folder), error });

    expect(error).not.toHaveBeenCalled();
    expect(result?.id).toBe('user:admin');
    expect(result?.items).toBeUndefined();
  });
});

it.each([
  {archived: [['query', 'reports/q'], ['query-folder', 'reports/monthly']], rootQuery: true, nestedQuery: false, rootFolder: true, nestedFolder: false},
  {archived: [['query', 'q'], ['query-folder', 'monthly']], rootQuery: false, nestedQuery: true, rootFolder: false, nestedFolder: true},
])('filters GitHub discovery by complete query/folder paths, retaining duplicate leaf identities: %j', async (scenario) => {
  const query = {id: 'q', title: 'Same leaf', type: 'SQL'};
  const source = {id: '~', items: [query], folders: [{id: 'monthly'}, {id: 'reports', items: [query], folders: [{id: 'monthly'}]}]};
  const before = structuredClone(source);
  const read = vi.fn(() => of(source));
  TestBed.configureTestingModule({providers: [QueriesService,
    {provide: QUERY_PROJ_ITEM_SERVICE, useValue: {}},
    {provide: GithubProjectReaderService, useValue: {getQueriesFolder: read}},
    {provide: ProjectItemVisibilityService, useValue: {archived: () => of(new Set(scenario.archived.map(ref => JSON.stringify(ref))))}},
  ]});
  const result = await firstValueFrom(TestBed.inject(QueriesService).getQueriesFolder({storeId: 'github.com', projectId: 'repo@org@datatug'}, '~', 'shared'));
  expect(!!result?.items?.length).toBe(scenario.rootQuery);
  expect(!!result?.folders?.some(folder => folder.id === 'monthly')).toBe(scenario.rootFolder);
  const nested = result?.folders?.find(folder => folder.id === 'reports');
  expect(!!nested?.items?.length).toBe(scenario.nestedQuery);
  expect(!!nested?.folders?.length).toBe(scenario.nestedFolder);
  expect(source).toEqual(before);
});
