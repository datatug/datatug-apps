import { decodeTypedValue } from '@sneat/datatug-semantic';
import { fromProjectQueryWire } from './project-query-contract';
import comparisonFixture from '../evidence/testdata/comparison-http.go.json';
import { decodeQueryComparison } from './query-comparison';
import type { AppliedEvidenceRequest } from '../evidence/applied-evidence';
import * as publicQueries from './public-data/public-chart-query';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { of, Subject, map, throwError } from 'rxjs';
import {
  QueryType,
  type IQueryDef,
  type ITextQueryRequest,
} from '../models/definition/query-def';
import { ProjectQueryApiService } from '../services/project/project-query-api.service';
import { CloudProjectApiService } from '../services/project/cloud-project-api.service';
import type { IProjectRef } from '../core/project-context';
import { GithubProjectReaderService } from '../services/repo/github/github-project-reader.service';
import { BrowserSqliteQueryService } from './browser-sqlite-query.service';
import { DetectiveClientService } from '../detective/detective-client.service';
import { QueryDispatchService } from './query-dispatch.service';
import {
  QueryDispatchError,
  type QueryDispatchRequest,
} from './query-dispatch';
import type { OvdbConnection } from '../ovdb/ovdb-connection';
import { QueryRuntimeRegistry } from './query-runtime-registry.service';
import { FederatedQueryService } from './federated-query.service';
import { createHostedDemoDbQuery } from './hosted-demo-db-query';
import { BrowserProviderRuntimeRegistry } from './browser-provider-runtime.service';
import { normalizeBrowserProviderProfile } from './browser-provider-profile';
import type { BrowserProviderQueryExecutor } from './browser-provider-contract';

function comparisonDefinition(wire: typeof comparisonFixture.open.savedQuery) {
  if (wire.type !== QueryType.SQL)
    throw new Error('Expected actual SQL fixture');
  return fromProjectQueryWire({ ...wire, type: QueryType.SQL });
}
function comparisonFixtureInputs(wire: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(wire).map(([key, raw]) => {
      const value = decodeTypedValue(raw);
      if (value.type !== 'integer')
        throw new Error('Expected actual integer fixture');
      return [key, { ...value }];
    }),
  );
}

const sqlDefinition = (): IQueryDef => ({
  id: 'report',
  title: 'Report',
  request: { queryType: QueryType.SQL, text: 'select 1' } as ITextQueryRequest,
});
const result = {
  recordset: {
    columns: [{ name: 'value', type: 'integer' }],
    rows: [[{ type: 'integer', value: '1' }]],
  },
  limitations: [],
  bindingsApplied: [],
  truncated: false,
  provenance: {
    source: 'agent',
    queryId: 'folder/report',
    mode: 'live',
    observedAt: '2026-10-16T00:00:00Z',
    executionProfile: 'protected',
  },
};

describe('QueryDispatchService transport boundary', () => {
  let service: QueryDispatchService;
  let http: HttpTestingController;
  const catalog = vi.fn();
  const github = vi.fn();
  const githubText = vi.fn();
  const githubList = vi.fn();
  const githubInfo = vi.fn();
  const browser = vi.fn();
  const hosted = vi.fn();

  beforeEach(() => {
    catalog.mockReset();
    github.mockReset().mockReturnValue(of({ connections: [] }));
    browser.mockReset();
    hosted.mockReset();
    githubText
      .mockReset()
      .mockImplementation((project: string, path: string) =>
        github(project, path).pipe(
          map((body: unknown) => JSON.stringify(body)),
        ),
      );
    githubList
      .mockReset()
      .mockReturnValue(of([{ type: 'file', name: 'demo-db.json' }]));
    githubInfo.mockReset().mockReturnValue(
      of({
        org: 'owner',
        repo: 'repo',
        state: 'resolved',
        commit: 'a'.repeat(40),
        fromMirror: false,
        mayBeStale: false,
      }),
    );
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        {
          provide: ProjectQueryApiService,
          useValue: { connectionCatalog: catalog },
        },
        {
          provide: GithubProjectReaderService,
          useValue: {
            getRawJson: github,
            getRawText: githubText,
            listDirectory: githubList,
            readInfo: githubInfo,
          },
        },
        { provide: BrowserSqliteQueryService, useValue: { execute: browser } },
        {
          provide: DetectiveClientService,
          useValue: { runHostedQuery: hosted },
        },
        {
          provide: CloudProjectApiService,
          useValue: { connectionsChanged: new Subject<IProjectRef>() },
        },
      ],
    });
    service = TestBed.inject(QueryDispatchService);
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  const catalogText = (connections: unknown[], extra: object = {}) =>
    JSON.stringify({
      format: 'datatug-demo-connections/v1',
      connections,
      ...extra,
    });
  const fixtureConnection = {
    id: 'secondary',
    storage: 'sqlite',
    fixtureSha256: 'a'.repeat(64),
    browserFixture: {
      url: 'https://fixtures.example.test/source.sqlite',
      bytes: 128,
    },
  };
  const githubRequest = (): QueryDispatchRequest => ({
    projectRef: {
      storeId: 'github.com',
      projectId: 'repo@owner',
      branch: 'release',
    },
    definition: { ...sqlDefinition(), connectionId: 'secondary' },
  });

  it('runs a separately named admitted catalog query without treating log-source metadata as query connections', async () => {
    githubList.mockReturnValue(
      of([
        { type: 'file', name: 'first.json' },
        { type: 'file', name: 'arbitrary-second.json' },
        { type: 'file', name: 'logging.json' },
      ]),
    );
    githubText.mockImplementation((_project: string, path: string) =>
      of(
        path.endsWith('first.json')
          ? catalogText([{ id: 'legacy' }])
          : path.endsWith('logging.json')
            ? JSON.stringify({
                format: 'datatug-log-sources/v1',
                sources: [{ id: 'secondary' }],
              })
            : catalogText([fixtureConnection]),
      ),
    );
    browser.mockResolvedValue(result);
    await expect(service.execute(githubRequest())).resolves.toEqual(result);
    expect(githubList).toHaveBeenCalledWith(
      `repo@owner@datatug@${'a'.repeat(40)}`,
      'connections',
      { requireComplete: true },
    );
    expect(githubText).toHaveBeenCalledTimes(3);
    expect(
      githubText.mock.calls.every(
        (call) =>
          call[0] === `repo@owner@datatug@${'a'.repeat(40)}` && call[2].budget,
      ),
    ).toBe(true);
    expect(browser).toHaveBeenCalledOnce();
    expect(catalog).not.toHaveBeenCalled();
  });

  it('uses captured A for every tree/body and selected fixture through a mutable source A→B→A move', async () => {
    const commitA = 'a'.repeat(40);
    const mutableAddress = 'repo@owner@datatug@release';
    const pinnedAddress = `repo@owner@datatug@${commitA}`;
    // At each source-info boundary the branch is A. Between those boundaries
    // the mutable reader would list/read B, so comparing only endpoints is insufficient.
    const sourceA = {
      org: 'owner',
      repo: 'repo',
      state: 'resolved',
      commit: commitA,
    };
    githubInfo
      .mockReturnValueOnce(of(sourceA))
      .mockReturnValueOnce(of(sourceA));
    githubList.mockImplementation((address: string) =>
      of([
        {
          type: 'file',
          name: address === pinnedAddress ? 'captured.json' : 'moved.json',
        },
      ]),
    );
    const fixtureA = {
      ...fixtureConnection,
      browserFixture: {
        url: 'https://fixtures.example.test/captured-a.sqlite',
        bytes: 128,
      },
    };
    const fixtureB = {
      ...fixtureConnection,
      fixtureSha256: 'b'.repeat(64),
      browserFixture: {
        url: 'https://fixtures.example.test/moved-b.sqlite',
        bytes: 128,
      },
    };
    githubText.mockImplementation((address: string) =>
      of(catalogText([address === pinnedAddress ? fixtureA : fixtureB])),
    );
    const prepared = await service.plan(githubRequest());
    expect(prepared.plan.connection).toEqual(fixtureA);
    expect(githubInfo.mock.calls.map((call) => call[0])).toEqual([
      mutableAddress,
      mutableAddress,
    ]);
    expect(githubList).toHaveBeenCalledExactlyOnceWith(
      pinnedAddress,
      'connections',
      { requireComplete: true },
    );
    expect(githubText).toHaveBeenCalledExactlyOnceWith(
      pinnedAddress,
      'connections/captured.json',
      expect.objectContaining({ budget: expect.anything() }),
    );
    expect(
      githubText.mock.calls.some((call) => call[0] === mutableAddress),
    ).toBe(false);
  });

  it.each(['duplicate', 'unknown', 'malformed', 'missing', 'transport'])(
    'refuses the entire catalog before dispatch on %s, even when the wanted connection was valid',
    async (kind) => {
      githubList.mockReturnValue(
        of([
          { type: 'file', name: 'one.json' },
          { type: 'file', name: 'two.json' },
        ]),
      );
      githubText.mockImplementation((_project: string, path: string) => {
        if (path.endsWith('one.json'))
          return of(catalogText([fixtureConnection, { id: 'unrelated' }]));
        if (kind === 'transport')
          return throwError(() => new Error('Transport refused'));
        return of(
          kind === 'duplicate'
            ? catalogText([{ id: 'unrelated' }])
            : kind === 'unknown'
              ? JSON.stringify({ format: 'future/v2', connections: [] })
              : kind === 'malformed'
                ? '{'
                : undefined,
        );
      });
      await expect(service.execute(githubRequest())).rejects.toThrow();
      expect(browser).not.toHaveBeenCalled();
    },
  );

  it('never dispatches an unpublished/admission-required selected connection even beside a ready similar fixture', async () => {
    github.mockReturnValue(
      of({
        connections: [
          {
            id: 'secondary',
            storage: 'sqlite',
            readiness: 'not-published',
            query: 'admission-required',
          },
          { ...fixtureConnection, id: 'secondary-ready' },
        ],
      }),
    );
    await expect(
      service.execute({
        ...githubRequest(),
        target: { kind: 'browser-sqlite' },
      }),
    ).rejects.toThrow('not published');
    expect(browser).not.toHaveBeenCalled();
  });

  it('accepts40 immediate files, refuses41 before bodies, and rejects aggregate bytes above1MiB', async () => {
    const names = (count: number) =>
      Array.from({ length: count }, (_, i) => ({
        type: 'file',
        name: `${i}.json`,
      }));
    githubList.mockReturnValue(of(names(40)));
    githubText.mockReturnValue(of(catalogText([])));
    await expect(
      service.connectionCatalog({ projectRef: githubRequest().projectRef }),
    ).resolves.toEqual([]);
    expect(githubText).toHaveBeenCalledTimes(40);
    githubText.mockClear();
    githubList.mockReturnValue(of(names(41)));
    await expect(
      service.connectionCatalog({ projectRef: githubRequest().projectRef }),
    ).rejects.toThrow('file limit');
    expect(githubText).not.toHaveBeenCalled();
    githubList.mockReturnValue(of(names(5)));
    githubText.mockReturnValue(
      of(catalogText([], { padding: 'a'.repeat(220000) })),
    );
    await expect(
      service.connectionCatalog({ projectRef: githubRequest().projectRef }),
    ).rejects.toThrow('total size');
  });

  it('starts at most four catalog bodies concurrently', async () => {
    const bodies = Array.from({ length: 8 }, () => new Subject<string>());
    githubList.mockReturnValue(
      of(bodies.map((_, i) => ({ type: 'file', name: `${i}.json` }))),
    );
    githubText.mockImplementation(
      (_project: string, path: string) =>
        bodies[Number(path.split('/')[1].split('.')[0])],
    );
    const pending = service.connectionCatalog({
      projectRef: githubRequest().projectRef,
    });
    await vi.waitFor(() => expect(githubText).toHaveBeenCalledTimes(4));
    for (const body of bodies) {
      body.next(catalogText([]));
      body.complete();
    }
    await expect(pending).resolves.toEqual([]);
    expect(githubText).toHaveBeenCalledTimes(8);
  });

  it('refuses unresolved or changed source commits and a caller-moved project ref', async () => {
    github.mockReturnValue(of({ connections: [fixtureConnection] }));
    githubInfo.mockReturnValueOnce(of({ state: 'unresolved' }));
    await expect(service.execute(githubRequest())).rejects.toThrow(
      'pinned project revision',
    );
    githubInfo
      .mockReturnValueOnce(
        of({
          org: 'owner',
          repo: 'repo',
          state: 'resolved',
          commit: 'a'.repeat(40),
        }),
      )
      .mockReturnValueOnce(
        of({
          org: 'owner',
          repo: 'repo',
          state: 'resolved',
          commit: 'b'.repeat(40),
        }),
      );
    await expect(service.execute(githubRequest())).rejects.toThrow(
      'source changed',
    );
    expect(browser).not.toHaveBeenCalled();
    const body = new Subject<string>();
    githubText.mockClear().mockReturnValue(body);
    const ref = { ...githubRequest().projectRef };
    const pending = service.connectionCatalog({ projectRef: ref });
    await vi.waitFor(() => expect(githubText).toHaveBeenCalledTimes(1));
    ref.branch = 'other';
    body.next(catalogText([fixtureConnection]));
    body.complete();
    await expect(pending).rejects.toThrow('source changed');
  });

  it('runs exact publisher-admitted saved TugQL through the existing API admission without SQLite', async () => {
    const admitted = { ...result, totalRows: 830 } as unknown as Awaited<
      ReturnType<typeof publicQueries.executeSavedPublicChartQuery>
    >;
    const admission = vi
      .spyOn(publicQueries, 'executeSavedPublicChartQuery')
      .mockResolvedValueOnce(admitted);
    try {
      const definition = {
        ...sqlDefinition(),
        id: 'northwind-orders-full-sqlite',
        request: { queryType: QueryType.TugQL, text: 'pinned query' },
      };
      const parent = new AbortController();
      const response = await service.execute({
        signal: parent.signal,
        projectRef: { storeId: 'github.com', projectId: 'demo' },
        definition,
        queryId: publicQueries.PUBLIC_ORDERS_QUERY_ID,
      });
      expect(response).toBe(admitted);
      expect(admission.mock.calls[0][2]?.signal?.aborted).toBe(false);
      parent.abort();
      expect(admission.mock.calls[0][2]?.signal?.aborted).toBe(false);
      expect(admission).toHaveBeenCalledWith(
        publicQueries.PUBLIC_ORDERS_QUERY_ID,
        definition,
        { signal: expect.any(AbortSignal) },
      );
      expect(browser).not.toHaveBeenCalled();
      expect(github).not.toHaveBeenCalled();
      expect(catalog).not.toHaveBeenCalled();
    } finally {
      admission.mockRestore();
    }
  });

  it.each(['cancel', 'dispose', 'parent-abort'] as const)(
    'still aborts pending public work on %s',
    async (termination) => {
      const parent = new AbortController();
      let signal: AbortSignal | undefined;
      const admission = vi
        .spyOn(publicQueries, 'executeSavedPublicChartQuery')
        .mockImplementationOnce((_id, _definition, options) => {
          signal = options?.signal;
          return new Promise((_resolve, reject) =>
            signal?.addEventListener(
              'abort',
              () => reject(new DOMException('Cancelled', 'AbortError')),
              { once: true },
            ),
          );
        });
      try {
        const session = service.start({
          projectRef: { storeId: 'github.com', projectId: 'demo' },
          definition: sqlDefinition(),
          queryId: publicQueries.PUBLIC_ORDERS_QUERY_ID,
          signal: parent.signal,
        });
        if (termination === 'parent-abort') parent.abort();
        else await session[termination]();
        expect(signal?.aborted).toBe(true);
        await expect(session.result).rejects.toMatchObject({
          name: 'AbortError',
        });
        await session.dispose();
      } finally {
        admission.mockRestore();
      }
    },
  );

  it('keeps explicit cancellation after successful delivery distinct from normal disposal', async () => {
    const admission = vi
      .spyOn(publicQueries, 'executeSavedPublicChartQuery')
      .mockResolvedValueOnce(
        result as unknown as Awaited<
          ReturnType<typeof publicQueries.executeSavedPublicChartQuery>
        >,
      );
    try {
      const session = service.start({
        projectRef: { storeId: 'github.com', projectId: 'demo' },
        definition: sqlDefinition(),
        queryId: publicQueries.PUBLIC_ORDERS_QUERY_ID,
      });
      await session.result;
      const signal = admission.mock.calls[0][2]?.signal;
      expect(signal?.aborted).toBe(false);
      await session.cancel();
      expect(signal?.aborted).toBe(true);
    } finally {
      admission.mockRestore();
    }
  });

  it('cleans up a rejected execution by aborting its owned signal', async () => {
    const failure = new Error('Rejected result');
    const admission = vi
      .spyOn(publicQueries, 'executeSavedPublicChartQuery')
      .mockRejectedValueOnce(failure);
    try {
      await expect(
        service.execute({
          projectRef: { storeId: 'github.com', projectId: 'demo' },
          definition: sqlDefinition(),
          queryId: publicQueries.PUBLIC_ORDERS_QUERY_ID,
        }),
      ).rejects.toBe(failure);
      expect(admission.mock.calls[0][2]?.signal?.aborted).toBe(true);
    } finally {
      admission.mockRestore();
    }
  });

  it('keeps a folder-qualified local query identity and full semantic request', async () => {
    const request: QueryDispatchRequest = {
      projectRef: {
        storeId: 'localhost:8989',
        projectId: 'demo',
        projectApi: 'local',
      },
      definition: sqlDefinition(),
      queryId: 'folder/report',
      environment: 'LOCAL',
      securityContextId: 'sctx',
      agentRequest: {
        project: 'demo',
        environment: 'LOCAL',
        securityContextId: 'sctx',
        queryId: 'folder/report',
        parameters: { id: { type: 'integer', value: '2' } },
        bindingOrigins: [{ parameterId: 'id', origin: 'manual' }],
        mode: 'snapshot',
        snapshotId: 'snap',
        record: true,
        limit: 10,
      },
      target: { kind: 'local-agent', agentStoreId: 'localhost:8989' },
    };
    const session = service.start(request);
    await Promise.resolve();
    await Promise.resolve();
    const pending = http.expectOne((call) =>
      call.url.endsWith('localhost:8989/datatug/exec/run_query'),
    );
    expect(pending.request.body).toEqual(request.agentRequest);
    pending.flush(result);
    expect((await session.result).provenance.queryId).toBe('folder/report');
    await session.dispose();
    expect(catalog).not.toHaveBeenCalled();
    expect(browser).not.toHaveBeenCalled();
  });

  it('sends an unqualified local route to its agent and preserves source admission refusal', async () => {
    const request: QueryDispatchRequest = {
      projectRef: { storeId: 'http-127.0.0.1:18989', projectId: 'demo' },
      definition: {
        ...sqlDefinition(),
        connectionId: 'server-owned-unpublished-source',
      },
      queryId: 'folder/report',
      environment: 'LOCAL',
      securityContextId: 'sctx',
    };
    const session = service.start(request);
    const rejected = expect(session.result).rejects.toMatchObject({
      status: 403,
    });
    await Promise.resolve();
    await Promise.resolve();
    const pending = http.expectOne(
      'http://127.0.0.1:18989/datatug/exec/run_query',
    );
    expect(pending.request.body).toMatchObject({
      project: 'demo',
      queryId: 'folder/report',
      environment: 'LOCAL',
      securityContextId: 'sctx',
    });
    pending.flush(
      { error: 'source admission required' },
      { status: 403, statusText: 'Forbidden' },
    );
    await rejected;
    expect(catalog).not.toHaveBeenCalled();
    expect(github).not.toHaveBeenCalled();
    expect(browser).not.toHaveBeenCalled();
    expect(hosted).not.toHaveBeenCalled();
    await session.dispose();
  });

  it('rejects contradictory displayed inputs and origins before sending a local agent request', async () => {
    const request: QueryDispatchRequest = {
      projectRef: {
        storeId: 'localhost:8989',
        projectId: 'demo',
        projectApi: 'local',
      },
      definition: sqlDefinition(),
      queryId: 'folder/report',
      environment: 'LOCAL',
      securityContextId: 'sctx',
      target: { kind: 'local-agent', agentStoreId: 'localhost:8989' },
      parameters: { id: { type: 'integer', value: '3' } },
      bindingOrigins: [{ parameterId: 'id', origin: 'manual' }],
      agentRequest: {
        project: 'demo',
        environment: 'LOCAL',
        securityContextId: 'sctx',
        queryId: 'folder/report',
        parameters: { id: { type: 'integer', value: '2' } },
        bindingOrigins: [{ parameterId: 'id', origin: 'manual' }],
        mode: 'live',
      },
    };
    await expect(service.start(request).result).rejects.toThrow(
      'Local agent inputs differ',
    );
    http.expectNone((call) => call.url.endsWith('/exec/run_query'));
    await expect(
      service.start({
        ...request,
        parameters: request.agentRequest?.parameters,
        bindingOrigins: [{ parameterId: 'id', origin: 'context' }],
      }).result,
    ).rejects.toThrow('Local agent binding origins differ');
    http.expectNone((call) => call.url.endsWith('/exec/run_query'));
  });

  it('does not dispatch after cancellation during a branch-qualified catalog read', async () => {
    const pending = new Subject<unknown>();
    github.mockReturnValue(pending);
    const session = service.start({
      projectRef: {
        storeId: 'github.com',
        projectId: 'repo@owner',
        branch: 'release',
      },
      definition: { ...sqlDefinition(), connectionId: 'edition-v4' },
      queryId: 'one/report',
      target: { kind: 'browser-sqlite' },
    });
    await vi.waitFor(() =>
      expect(github).toHaveBeenCalledWith(
        `repo@owner@datatug@${'a'.repeat(40)}`,
        'connections/demo-db.json',
      ),
    );
    await session.cancel();
    await expect(session.result).rejects.toMatchObject({ name: 'AbortError' });
    pending.next({ connections: [{ id: 'edition-v4', storage: 'sqlite' }] });
    expect(browser).not.toHaveBeenCalled();
  });

  it('infers the sole declared browser fixture environment when omitted and runs a mismatched one in the fixture environment', async () => {
    const definition: IQueryDef = {
      ...sqlDefinition(),
      connectionId: 'northwind-sqlite',
    };
    const connection = {
      id: 'northwind-sqlite',
      storage: 'sqlite',
      environments: ['dev'],
      fixtureSha256: 'a'.repeat(64),
      browserFixture: {
        url: '/assets/showcase/northwind.sqlite',
        bytes: 128,
      },
    };
    github.mockReturnValue(of({ connections: [connection] }));
    browser.mockResolvedValue(result);

    await expect(
      service.execute({
        projectRef: { storeId: 'github.com', projectId: 'repo@owner' },
        definition,
        queryId: definition.id,
        target: { kind: 'browser-sqlite' },
      }),
    ).resolves.toEqual(result);
    expect(browser).toHaveBeenCalledWith(
      expect.objectContaining({
        environment: 'dev',
        target: { kind: 'browser-sqlite' },
      }),
      expect.objectContaining({ environment: 'dev' }),
    );

    // Demo walk item 2: an environment another query left selected (an agent query's `local`) must not break a
    // pinned browser fixture. The fixture is the query's own runnable target, so it runs there.
    browser.mockClear();
    await expect(
      service.execute({
        projectRef: { storeId: 'github.com', projectId: 'repo@owner' },
        definition,
        queryId: definition.id,
        environment: 'local',
        target: { kind: 'browser-sqlite' },
      }),
    ).resolves.toEqual(result);
    expect(browser).toHaveBeenCalledWith(
      expect.objectContaining({
        environment: 'dev',
        target: { kind: 'browser-sqlite' },
      }),
      expect.objectContaining({ environment: 'dev' }),
    );

    // Without a browser fixture the requested environment is never replaced.
    browser.mockClear();
    github.mockReturnValue(
      of({ connections: [{ ...connection, browserFixture: undefined }] }),
    );
    await expect(
      service.execute({
        projectRef: { storeId: 'github.com', projectId: 'repo@owner' },
        definition,
        queryId: definition.id,
        environment: 'local',
        target: { kind: 'browser-sqlite' },
      }),
    ).rejects.toThrow(
      'The selected connection is unavailable in this environment.',
    );
    expect(browser).not.toHaveBeenCalled();
  });

  it('freezes the full actual comparison pair and saved declaration before hosted dispatch', async () => {
    const wire = structuredClone(comparisonFixture),
      q = wire.open.savedQuery;
    hosted.mockReturnValue(of(wire.run));
    const definition = comparisonDefinition(q);
    const declaration = decodeQueryComparison(q.comparison),
      inputs = comparisonFixtureInputs(wire.request.inputs);
    const session = service.start({
      projectRef: {
        storeId: 'firestore',
        spaceID: wire.request.spaceID,
        projectId: wire.request.project,
      },
      definition,
      queryId: wire.request.queryId,
      environment: wire.request.environment,
      target: { kind: 'hosted-cloud' },
      principal: 'actor',
      parameters: inputs,
      operationId: wire.request.operationId,
      evidence: wire.request.evidence as unknown as AppliedEvidenceRequest,
    });
    inputs['order_id'].value = '11062';
    const result = await session.hostedResponse;
    expect(result?.comparison).toEqual(wire.run.comparison);
    expect(hosted.mock.calls[0][3]).toEqual(wire.request.inputs);
    expect(hosted.mock.calls[0][4]).toEqual(
      expect.objectContaining({
        comparison: declaration,
        operationId: wire.request.operationId,
        evidence: wire.request.evidence,
      }),
    );
    await session.result;
    await session.dispose();
  });
  it.each(['no-evidence', 'equal', 'missing', 'changed-response'] as const)(
    'refuses %s comparative dispatch/admission',
    async (mode) => {
      const wire = structuredClone(comparisonFixture),
        q = wire.open.savedQuery;
      hosted.mockReturnValue(
        of(
          mode === 'changed-response'
            ? {
                ...wire.run,
                comparison: { ...wire.run.comparison, queryRevision: 'other' },
              }
            : wire.run,
        ),
      );
      const inputs = comparisonFixtureInputs(wire.request.inputs);
      if (mode === 'equal')
        inputs['comparison_order_id'] = { type: 'integer', value: '11045' };
      if (mode === 'missing')
        Reflect.deleteProperty(inputs, 'comparison_order_id');
      const session = service.start({
        projectRef: {
          storeId: 'firestore',
          spaceID: wire.request.spaceID,
          projectId: wire.request.project,
        },
        definition: comparisonDefinition(q),
        queryId: wire.request.queryId,
        environment: wire.request.environment,
        target: { kind: 'hosted-cloud' },
        principal: 'actor',
        parameters: inputs,
        ...(mode !== 'no-evidence'
          ? {
              evidence: wire.request
                .evidence as unknown as AppliedEvidenceRequest,
            }
          : {}),
      });
      await expect(
        Promise.all([session.result, session.hostedResponse]),
      ).rejects.toThrow();
      if (mode !== 'changed-response') expect(hosted).not.toHaveBeenCalled();
      await session.dispose();
    },
  );
  it('uses the hosted Firestore query contract and checks the retained receipt', async () => {
    hosted.mockReturnValue(
      of({
        queryRevision: 'query-version',
        resultFingerprint: 'a'.repeat(64),
        result: {
          ...result,
          execution: {
            storeId: 'firestore',
            projectId: 'demo',
            executionId: 'run-1',
          },
          provenance: { ...result.provenance, queryId: 'folder/report' },
        },
      }),
    );
    const session = service.start({
      projectRef: {
        storeId: 'firestore',
        projectId: 'demo',
        spaceID: 'space-1',
      },
      definition: sqlDefinition(),
      queryId: 'folder/report',
      environment: 'qa',
      target: { kind: 'hosted-cloud' },
      hostedInputs: { id: { type: 'integer', value: '2' } },
    });
    expect((await session.result).execution?.executionId).toBe('run-1');
    expect(hosted).toHaveBeenCalledWith(
      {
        kind: 'cloud',
        storage: 'firestore',
        spaceID: 'space-1',
        project: 'demo',
        principal: undefined,
      },
      'folder/report',
      'qa',
      { id: { type: 'integer', value: '2' } },
      {
        evidence: undefined,
        operationId: undefined,
        signal: expect.any(AbortSignal),
      },
    );
    await session.dispose();
  });

  it('runs a backend-shaped hosted federation with a paid source absent from the demo catalog', async () => {
    const definition: IQueryDef = {
      ...createHostedDemoDbQuery('reports/paid-customers'),
      connectionId: 'paid-source-unknown-to-demo-catalog',
    };
    hosted.mockReturnValue(
      of({
        queryRevision: 'query-version',
        resultFingerprint: 'a'.repeat(64),
        result: {
          ...result,
          execution: {
            storeId: 'firestore',
            projectId: 'paid-project',
            executionId: 'run-paid-1',
          },
          provenance: {
            ...result.provenance,
            queryId: 'reports/paid-customers',
          },
        },
      }),
    );
    const session = service.start({
      projectRef: {
        storeId: 'firestore',
        projectId: 'paid-project',
        spaceID: 'shared-space',
      },
      definition,
      queryId: 'reports/paid-customers',
      environment: 'production',
      target: { kind: 'hosted-cloud' },
      hostedInputs: { CustomerId: { type: 'integer', value: '42' } },
    });
    expect((await session.result).execution?.executionId).toBe('run-paid-1');
    expect(hosted).toHaveBeenCalledExactlyOnceWith(
      {
        kind: 'cloud',
        storage: 'firestore',
        spaceID: 'shared-space',
        project: 'paid-project',
        principal: undefined,
      },
      'reports/paid-customers',
      'production',
      { CustomerId: { type: 'integer', value: '42' } },
      {
        evidence: undefined,
        operationId: undefined,
        signal: expect.any(AbortSignal),
      },
    );
    expect(catalog).not.toHaveBeenCalled();
    expect(github).not.toHaveBeenCalled();
    expect(browser).not.toHaveBeenCalled();
    http.expectNone((call) => call.url.includes('/exec/run_query'));
    await session.dispose();
  });

  it('lets the local saved-query endpoint admit its source without consulting the browser catalog', async () => {
    const definition: IQueryDef = {
      ...createHostedDemoDbQuery('reports/local'),
      connectionId: 'server-source',
    };
    const session = service.start({
      projectRef: {
        storeId: 'localhost:8989',
        projectId: 'demo',
        projectApi: 'local',
      },
      definition,
      queryId: 'reports/local',
      environment: 'LOCAL',
      securityContextId: 'sctx',
      target: { kind: 'local-agent', agentStoreId: 'localhost:8989' },
    });
    const pending = await vi.waitFor(() =>
      http.expectOne((call) => call.url.endsWith('/exec/run_query')),
    );
    pending.flush({
      ...result,
      provenance: { ...result.provenance, queryId: 'reports/local' },
    });
    expect((await session.result).provenance.queryId).toBe('reports/local');
    expect(catalog).not.toHaveBeenCalled();
    expect(github).not.toHaveBeenCalled();
    await session.dispose();
  });

  it.each([
    ['inprocess', { query: true }, '/query'],
    ['hosted', { tugql: true }, '/tugql'],
  ] as const)(
    'sends %s OVDB reads through the explicitly bound connection fetch',
    async (_label, capabilities, path) => {
      const pin = 'a'.repeat(64);
      const response = new Response(
        JSON.stringify({
          records: [{ key: 'items/1', data: { Name: 'changed working copy' } }],
          nextCursor: 'next',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
      const body = response.body;
      if (!body) throw new Error('Expected a readable response');
      const reader = body.getReader();
      const cancel = vi.spyOn(reader, 'cancel');
      const release = vi.spyOn(reader, 'releaseLock');
      vi.spyOn(body, 'getReader').mockReturnValue(reader);
      const fetch = vi.fn(async () => response);
      const binding: OvdbConnection = {
        id: 'native-runtime-17',
        title: 'Working copy',
        baseUrl: 'https://ovdb.example',
        databaseId: 'db-17',
        fetch,
        descriptor: {
          id: 'db-17',
          capabilities,
          canonical: {
            url: 'https://fixture.example/db.sqlite',
            sha256: pin,
            bytes: 64,
          },
          schemas: {
            collections: { items: { fields: { Name: { type: 'string' } } } },
          },
        },
      };
      github.mockReturnValue(
        of({
          connections: [
            { id: 'logical-edition-4', storage: 'sqlite', fixtureSha256: pin },
          ],
        }),
      );
      const execution = service.execute({
        projectRef: { storeId: 'github.com', projectId: 'repo@owner' },
        definition: {
          ...sqlDefinition(),
          connectionId: 'logical-edition-4',
          request: {
            queryType: QueryType.TugQL,
            text: 'from:\n  name: "items"\nlimit: 1\n',
          } as ITextQueryRequest,
        },
        queryId: 'folder/report',
        target: {
          kind: 'ovdb-connection',
          connectionId: binding.id,
          databaseId: binding.databaseId,
        },
        runtimeBinding: binding,
      });
      const output = await execution;
      expect(fetch).toHaveBeenCalledOnce();
      expect(String((fetch.mock.calls[0] as unknown[])[0])).toContain(path);
      expect(output.recordset.rows[0][0]).toEqual({
        type: 'string',
        value: 'changed working copy',
      });
      expect(output.truncated).toBe(true);
      expect(output.hasMore).toBe(false);
      expect(globalThis.fetch).not.toBe(fetch);
      expect(cancel).not.toHaveBeenCalled();
      expect(release).toHaveBeenCalledOnce();
    },
  );

  it.each(['limit', 'abort', 'error'] as const)(
    'cancels incomplete OVDB bodies on %s and releases their reader',
    async (failure) => {
      const pin = 'a'.repeat(64);
      const controller = new AbortController();
      const response = new Response(
        new ReadableStream<Uint8Array>({
          pull(stream) {
            if (failure === 'error') {
              stream.error(new Error('reader failed'));
              return;
            }
            stream.enqueue(
              new Uint8Array(failure === 'limit' ? 2 * 1024 * 1024 + 1 : 1),
            );
          },
        }),
      );
      const body = response.body;
      if (!body) throw new Error('Expected a readable response');
      const reader = body.getReader();
      if (failure === 'abort') {
        const read = reader.read.bind(reader);
        vi.spyOn(reader, 'read').mockImplementation(async () => {
          const chunk = await read();
          controller.abort();
          return chunk;
        });
      }
      const cancel = vi.spyOn(reader, 'cancel');
      const release = vi.spyOn(reader, 'releaseLock');
      vi.spyOn(body, 'getReader').mockReturnValue(reader);
      const binding: OvdbConnection = {
        id: 'copy',
        title: 'Copy',
        baseUrl: 'https://ovdb.example',
        databaseId: 'db',
        fetch: async () => response,
        descriptor: {
          id: 'db',
          capabilities: { tugql: true },
          canonical: {
            url: 'https://fixture.example/db.sqlite',
            sha256: pin,
            bytes: 64,
          },
          schemas: {
            collections: { items: { fields: { Name: { type: 'string' } } } },
          },
        },
      };
      github.mockReturnValue(
        of({
          connections: [
            { id: 'logical', storage: 'sqlite', fixtureSha256: pin },
          ],
        }),
      );
      await expect(
        service.execute({
          projectRef: { storeId: 'github.com', projectId: 'repo@owner' },
          definition: {
            ...sqlDefinition(),
            connectionId: 'logical',
            request: {
              queryType: QueryType.TugQL,
              text: 'from: {name: items}\nlimit: 1',
            } as ITextQueryRequest,
          },
          queryId: 'folder/report',
          target: {
            kind: 'ovdb-connection',
            connectionId: binding.id,
            databaseId: binding.databaseId,
          },
          runtimeBinding: binding,
          signal: controller.signal,
        }),
      ).rejects.toThrow(
        failure === 'limit'
          ? '2 MiB'
          : failure === 'error'
            ? 'reader failed'
            : 'cancelled',
      );
      await vi.waitFor(() => expect(release).toHaveBeenCalledOnce());
      expect(cancel).toHaveBeenCalledOnce();
    },
  );

  it('uses an explicitly bound OVDB copy from shared Firestore storage without routing to hosted execution', async () => {
    const pin = 'b'.repeat(64);
    const fetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            records: [
              { key: 'customers/42', data: { Name: 'edited shared copy' } },
            ],
          }),
          { headers: { 'Content-Type': 'application/json' } },
        ),
    );
    const runtimeBinding: OvdbConnection = {
      id: 'native-copy-42',
      title: 'Open shared copy',
      baseUrl: 'https://local.ovdb.invalid',
      databaseId: 'copy-42',
      fetch,
      descriptor: {
        id: 'copy-42',
        capabilities: { query: true },
        canonical: {
          url: 'https://fixtures.example/paid.sqlite',
          sha256: pin,
          bytes: 128,
        },
        schemas: {
          collections: { customers: { fields: { Name: { type: 'string' } } } },
        },
      },
    };
    catalog.mockReturnValue(
      of({
        connections: [
          {
            id: 'paid-logical-connection',
            storage: 'sqlite',
            fixtureSha256: pin,
          },
        ],
      }),
    );
    const output = await service.execute({
      projectRef: {
        storeId: 'firestore',
        projectId: 'paid-project',
        spaceID: 'shared-space',
      },
      definition: {
        ...sqlDefinition(),
        connectionId: 'paid-logical-connection',
        request: {
          queryType: QueryType.TugQL,
          text: 'from:\n  name: "customers"\nlimit: 1\n',
        } as ITextQueryRequest,
      },
      queryId: 'reports/customer-copy',
      environment: 'production',
      runtimeBinding,
    });
    expect(output.recordset.rows[0][0]).toEqual({
      type: 'string',
      value: 'edited shared copy',
    });
    expect(fetch).toHaveBeenCalledOnce();
    expect(catalog).toHaveBeenCalledOnce();
    expect(hosted).not.toHaveBeenCalled();
    expect(browser).not.toHaveBeenCalled();
    http.expectNone((call) => call.url.includes('/exec/run_query'));
  });

  it.each(['github', 'local'] as const)(
    'runs an archived %s connection through its retained explicit working copy and observes edited rows',
    async (provider) => {
      const pin = 'd'.repeat(64);
      let currentName = 'before edit';
      const fetch = vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              records: [{ key: 'records/1', data: { Name: currentName } }],
            }),
            { headers: { 'Content-Type': 'application/json' } },
          ),
      );
      const connection: OvdbConnection = {
        id: 'native-open-copy',
        title: 'Open copy',
        baseUrl: 'https://local.ovdb.invalid',
        databaseId: 'copy-1',
        fetch,
        descriptor: {
          id: 'copy-1',
          capabilities: { query: true, write: true },
          canonical: {
            url: 'https://fixtures.example/edition.sqlite',
            sha256: pin,
            bytes: 128,
          },
          schemas: {
            collections: { records: { fields: { Name: { type: 'string' } } } },
          },
        },
      };
      const registry = TestBed.inject(QueryRuntimeRegistry);
      const registration = registry.register(connection);
      const definition: IQueryDef = {
        ...sqlDefinition(),
        connectionId: 'published-edition-v4',
        request: {
          queryType: QueryType.TugQL,
          text: 'from:\n  name: "records"\nlimit: 10\n',
        } as ITextQueryRequest,
      };
      const completeCatalog = {
        connections: [
          { id: 'published-edition-v4', fixtureSha256: pin, archived: true },
        ],
      };
      github.mockReturnValue(of(completeCatalog));
      catalog.mockReturnValue(of(completeCatalog));
      const request: QueryDispatchRequest = {
        projectRef:
          provider === 'local'
            ? {
                storeId: 'http-localhost:8989',
                projectId: 'local-project',
                projectApi: 'local',
                branch: 'main',
              }
            : { storeId: 'github.com', projectId: 'repo@owner' },
        definition,
        queryId: 'folder/report',
        runtimeSelectionId: registration.selectionId,
      };
      expect(
        (await service.availableWorkingCopies(request)).map(
          (option) => option.selectionId,
        ),
      ).toEqual([registration.selectionId]);
      expect((await service.execute(request)).recordset.rows[0][0]).toEqual({
        type: 'string',
        value: 'before edit',
      });
      currentName = 'after edit';
      expect((await service.execute(request)).recordset.rows[0][0]).toEqual({
        type: 'string',
        value: 'after edit',
      });
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(browser).not.toHaveBeenCalled();
      registration.dispose();
      await expect(service.execute(request)).rejects.toThrow(
        /working copy is closed/u,
      );
    },
  );

  it('reports an OVDB wall-time deadline as a safe timeout and keeps context cancellation separate', async () => {
    const deadline = new AbortController();
    const timeout = vi
      .spyOn(AbortSignal, 'timeout')
      .mockReturnValue(deadline.signal);
    const pin = 'e'.repeat(64);
    const started = vi.fn();
    const connection: OvdbConnection = {
      id: 'native-copy',
      title: 'Open copy',
      baseUrl: 'https://local.ovdb.invalid',
      databaseId: 'copy-1',
      fetch: (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          started();
          init?.signal?.addEventListener(
            'abort',
            () => reject(new DOMException('Aborted', 'AbortError')),
            { once: true },
          );
        }),
      descriptor: {
        id: 'copy-1',
        capabilities: { query: true },
        canonical: {
          url: 'https://fixture.example/edition.sqlite',
          sha256: pin,
          bytes: 128,
        },
        schemas: {
          collections: { records: { fields: { Name: { type: 'string' } } } },
        },
      },
    };
    github.mockReturnValue(
      of({ connections: [{ id: 'logical-copy', fixtureSha256: pin }] }),
    );
    const request: QueryDispatchRequest = {
      projectRef: { storeId: 'github.com', projectId: 'repo@owner' },
      definition: {
        ...sqlDefinition(),
        connectionId: 'logical-copy',
        request: {
          queryType: QueryType.TugQL,
          text: 'from:\n  name: "records"\nlimit: 10\n',
        } as ITextQueryRequest,
      },
      runtimeBinding: connection,
    };
    try {
      const run = service.execute(request);
      await vi.waitFor(() => expect(started).toHaveBeenCalledOnce());
      deadline.abort();
      await expect(run).rejects.toBeInstanceOf(QueryDispatchError);
      await expect(run).rejects.toThrow(/30-second browser limit/u);
    } finally {
      timeout.mockRestore();
    }
  });

  it('keeps successful federation pages alive through complete execution and then disposes once', async () => {
    const paged = { ...result, totalRows: 3 } as Awaited<
      ReturnType<FederatedQueryService['run']>
    >;
    const run = vi
      .spyOn(FederatedQueryService.prototype, 'run')
      .mockResolvedValue(paged);
    const dispose = vi
      .spyOn(FederatedQueryService.prototype, 'dispose')
      .mockResolvedValue();
    const getPage = vi
      .spyOn(FederatedQueryService.prototype, 'getPage')
      .mockImplementation(async (index) => {
        expect(dispose).not.toHaveBeenCalled();
        const rows = paged.recordset.rows.map((row) => [...row]);
        return index === 0 ? [...rows, ...rows] : rows;
      });
    try {
      const output = await service.execute(
        {
          projectRef: { storeId: 'github.com', projectId: 'repo@owner' },
          definition: {
            ...sqlDefinition(),
            federation: { ovdbBaseUrl: 'https://db.example', tables: [] },
          },
          target: { kind: 'ovdb-federation' },
        },
        { maxRows: 3 },
      );
      expect(output.recordset.rows).toHaveLength(3);
      expect(getPage.mock.calls.map(([index]) => index)).toEqual([0, 1]);
      expect(dispose).toHaveBeenCalledOnce();
    } finally {
      run.mockRestore();
      getPage.mockRestore();
      dispose.mockRestore();
    }
  });

  it('owns federation pages and cancellation independently for concurrent sessions', async () => {
    const owners: FederatedQueryService[] = [];
    const disposed = new Set<FederatedQueryService>();
    const run = vi
      .spyOn(FederatedQueryService.prototype, 'run')
      .mockImplementation(async function (this: FederatedQueryService) {
        owners.push(this);
        return result as Awaited<ReturnType<FederatedQueryService['run']>>;
      });
    const getPage = vi
      .spyOn(FederatedQueryService.prototype, 'getPage')
      .mockImplementation(async function (this: FederatedQueryService) {
        return [[{ type: 'string', value: owners.indexOf(this).toString() }]];
      });
    const dispose = vi
      .spyOn(FederatedQueryService.prototype, 'dispose')
      .mockImplementation(async function (this: FederatedQueryService) {
        disposed.add(this);
      });
    try {
      const request: QueryDispatchRequest = {
        projectRef: { storeId: 'github.com', projectId: 'repo@owner' },
        definition: {
          ...sqlDefinition(),
          federation: { ovdbBaseUrl: 'https://db.example', tables: [] },
        },
        target: { kind: 'ovdb-federation' },
      };
      const first = service.start(request);
      const second = service.start(request);
      await Promise.all([first.result, second.result]);
      expect(owners).toHaveLength(2);
      expect(owners[0]).not.toBe(owners[1]);
      expect(await first.getPage?.(0)).toEqual([
        [{ type: 'string', value: '0' }],
      ]);
      expect(await second.getPage?.(0)).toEqual([
        [{ type: 'string', value: '1' }],
      ]);
      await first.cancel();
      expect(disposed.has(owners[0])).toBe(true);
      expect(disposed.has(owners[1])).toBe(false);
      expect(await second.getPage?.(1)).toEqual([
        [{ type: 'string', value: '1' }],
      ]);
      await second.dispose();
    } finally {
      run.mockRestore();
      getPage.mockRestore();
      dispose.mockRestore();
    }
  });

  const providerScope = {
    principal: 'alice',
    projectRef: { storeId: 'github.com', projectId: 'repo@owner' },
    environment: 'dev',
  };
  const providerProfile = normalizeBrowserProviderProfile({
    id: 'browser-provider-55555555-5555-5555-5555-555555555555',
    providerId: 'postgrest',
    endpoint: 'https://db.example.test/rest/v1',
    resource: 'public.customers',
    schema: { tables: [{ name: 'customers', fields: ['id', 'name'] }] },
  });
  const providerDefinition = (): IQueryDef => ({
    ...sqlDefinition(),
    request: {
      queryType: QueryType.TugQL,
      representation: 'yaml',
      text: 'from: {name: customers}\nlimit: 1000',
    } as ITextQueryRequest,
    recordsets: [
      {
        name: 'customers',
        columns: [
          { name: 'id', type: 'integer' },
          { name: 'name', type: 'string' },
        ],
      },
    ],
  });
  const providerRows = (from: number, count: number) =>
    Array.from({ length: count }, (_, offset) => ({
      key: [] as never,
      exists: true as const,
      data: { id: from + offset, name: `row-${from + offset}` },
    }));

  it('runs a saved structured TugQL query through an explicitly selected provider runtime without Go or OVDB transport', async () => {
    const queryWithSignal = vi.fn(async () => ({
      records: [{ key: [], exists: true, data: { id: 1, name: 'Ada' } }],
    }));
    const registry = TestBed.inject(BrowserProviderRuntimeRegistry);
    const handle = registry.register({
      scope: providerScope,
      profile: providerProfile,
      executor: { queryWithSignal } as unknown as BrowserProviderQueryExecutor,
    });
    const output = await service.execute({
      projectRef: providerScope.projectRef,
      principal: providerScope.principal,
      environment: providerScope.environment,
      queryId: 'folder/customers',
      definition: providerDefinition(),
      target: { kind: 'browser-provider' },
      runtimeSelectionId: handle.selectionId,
    });
    expect(queryWithSignal).toHaveBeenCalledTimes(1);
    expect(output.recordset.rows[0]).toEqual([
      { type: 'integer', value: '1' },
      { type: 'string', value: 'Ada' },
    ]);
    expect(output.browserExecution).toEqual({
      runtime: 'browser-provider',
      providerId: 'postgrest',
      profileId: providerProfile.id,
    });
    expect(output.provenance.queryId).toBe('folder/customers');
    expect(catalog).not.toHaveBeenCalled();
    expect(github).not.toHaveBeenCalled();
    expect(browser).not.toHaveBeenCalled();
    expect(hosted).not.toHaveBeenCalled();
    http.expectNone((call) => call.url.includes('/exec/run_query'));
    await handle.dispose();
  });

  it('cancels an in-flight provider call through the dispatch session', async () => {
    let adapterSignal: AbortSignal | undefined;
    const queryWithSignal = vi.fn(
      async (_query: unknown, signal: AbortSignal) => {
        adapterSignal = signal;
        return new Promise((_resolve, reject) => {
          signal.addEventListener(
            'abort',
            () => reject(new DOMException('Cancelled', 'AbortError')),
            { once: true },
          );
        });
      },
    );
    const registry = TestBed.inject(BrowserProviderRuntimeRegistry);
    const handle = registry.register({
      scope: providerScope,
      profile: providerProfile,
      executor: { queryWithSignal } as unknown as BrowserProviderQueryExecutor,
    });
    const session = service.start({
      projectRef: providerScope.projectRef,
      principal: providerScope.principal,
      environment: providerScope.environment,
      queryId: 'folder/customers',
      definition: providerDefinition(),
      target: { kind: 'browser-provider' },
      runtimeSelectionId: handle.selectionId,
    });
    await vi.waitFor(() => expect(queryWithSignal).toHaveBeenCalledTimes(1));
    await session.cancel();
    await expect(session.result).rejects.toMatchObject({ name: 'AbortError' });
    expect(adapterSignal?.aborted).toBe(true);
    expect(queryWithSignal).toHaveBeenCalledTimes(1);
    await handle.dispose();
  });

  it('refuses a provider runtime opened for a different principal', async () => {
    const registry = TestBed.inject(BrowserProviderRuntimeRegistry);
    const handle = registry.register({
      scope: providerScope,
      profile: providerProfile,
      executor: {
        queryWithSignal: async () => ({ records: [] }),
      } as unknown as BrowserProviderQueryExecutor,
    });
    await expect(
      service.execute({
        projectRef: providerScope.projectRef,
        principal: 'bob',
        environment: providerScope.environment,
        queryId: 'folder/customers',
        definition: providerDefinition(),
        target: { kind: 'browser-provider' },
        runtimeSelectionId: handle.selectionId,
      }),
    ).rejects.toThrow(/closed or no longer matches/u);
    await handle.dispose();
  });

  it('aborts a pending continuation when a completed provider session is disposed', async () => {
    let calls = 0;
    let continuationSignal: AbortSignal | undefined;
    const queryWithSignal = vi.fn(
      async (
        query: { startAfter?: { values: readonly unknown[] } },
        signal: AbortSignal,
      ) => {
        calls++;
        if (!query.startAfter)
          return {
            records: providerRows(0, 120),
            nextCursor: { values: [120] },
          };
        continuationSignal = signal;
        return new Promise((_resolve, reject) => {
          signal.addEventListener(
            'abort',
            () => reject(new DOMException('Cancelled', 'AbortError')),
            { once: true },
          );
        });
      },
    );
    const dispose = vi.fn(async () => undefined);
    const registry = TestBed.inject(BrowserProviderRuntimeRegistry);
    const handle = registry.register({
      scope: providerScope,
      profile: providerProfile,
      executor: {
        queryWithSignal,
        dispose,
      } as unknown as BrowserProviderQueryExecutor,
    });
    const session = service.start({
      projectRef: providerScope.projectRef,
      principal: providerScope.principal,
      environment: providerScope.environment,
      queryId: 'folder/customers',
      definition: providerDefinition(),
      target: { kind: 'browser-provider' },
      runtimeSelectionId: handle.selectionId,
    });
    const result = await session.result;
    expect(result.recordset.rows).toHaveLength(100);
    expect(result.hasMore).toBe(true);
    const pending = session.getPage?.(1);
    await vi.waitFor(() => expect(calls).toBe(2));
    await session.dispose();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(continuationSignal?.aborted).toBe(true);
    expect(calls).toBe(2);
    expect(dispose).not.toHaveBeenCalled();
    await handle.dispose();
  });

  it('returns atomic page metadata for a late safety row stop through the real dispatcher session', async () => {
    let calls = 0;
    const queryWithSignal = vi.fn(
      async (query: { startAfter?: { values: readonly unknown[] } }) => {
        calls++;
        if (!query.startAfter)
          return {
            records: providerRows(0, 120),
            nextCursor: { values: [120] },
          };
        return {
          records: providerRows(120, 120),
          nextCursor: { values: [240] },
        };
      },
    );
    const registry = TestBed.inject(BrowserProviderRuntimeRegistry);
    const handle = registry.register({
      scope: providerScope,
      profile: providerProfile,
      executor: { queryWithSignal } as unknown as BrowserProviderQueryExecutor,
      capabilities: { pagination: 'cursor', maxRows: 150 },
    });
    const session = service.start({
      projectRef: providerScope.projectRef,
      principal: providerScope.principal,
      environment: providerScope.environment,
      queryId: 'folder/customers',
      definition: providerDefinition(),
      target: { kind: 'browser-provider' },
      runtimeSelectionId: handle.selectionId,
    });
    const first = await session.result;
    expect(first.hasMore).toBe(true);
    expect(first.truncated).toBe(false);
    const page = await session.getPageWithMetadata?.(1);
    expect(page?.rows).toHaveLength(50);
    expect(page?.hasMore).toBe(false);
    expect(page?.truncated).toBe(true);
    expect(page?.totalRows).toBe(150);
    expect(page?.limitations[0]?.policy).toMatch(/row budget/u);
    await expect(session.getPageWithMetadata?.(2)).rejects.toThrow(
      /budget|truncated page/u,
    );
    expect(calls).toBe(2);
    await session.dispose();
    await handle.dispose();
  });

  it('returns true semantic completion metadata through the real dispatcher session', async () => {
    let calls = 0;
    const queryWithSignal = vi.fn(
      async (query: { startAfter?: { values: readonly unknown[] } }) => {
        calls++;
        const after = query.startAfter?.values[0];
        const from = typeof after === 'number' ? after : 0;
        return {
          records: providerRows(from, 30),
          nextCursor: { values: [from + 30] },
        };
      },
    );
    const limited = {
      ...providerDefinition(),
      request: {
        queryType: QueryType.TugQL,
        representation: 'yaml',
        text: 'from: {name: customers}\nlimit: 101',
      } as ITextQueryRequest,
    };
    const registry = TestBed.inject(BrowserProviderRuntimeRegistry);
    const handle = registry.register({
      scope: providerScope,
      profile: providerProfile,
      executor: { queryWithSignal } as unknown as BrowserProviderQueryExecutor,
      capabilities: { pagination: 'cursor' },
    });
    const session = service.start({
      projectRef: providerScope.projectRef,
      principal: providerScope.principal,
      environment: providerScope.environment,
      queryId: 'folder/customers',
      definition: limited,
      target: { kind: 'browser-provider' },
      runtimeSelectionId: handle.selectionId,
    });
    await session.result;
    const page = await session.getPageWithMetadata?.(1);
    expect(page?.rows).toHaveLength(1);
    expect(page?.hasMore).toBe(false);
    expect(page?.truncated).toBe(false);
    expect(page?.totalRows).toBe(101);
    expect(page?.limitations).toEqual([]);
    expect(calls).toBe(4);
    await session.dispose();
    await handle.dispose();
  });

  it('keeps a second query running on a shared adapter and disposes it only on runtime removal', async () => {
    let calls = 0;
    const dispose = vi.fn(async () => undefined);
    const registry = TestBed.inject(BrowserProviderRuntimeRegistry);
    const handle = registry.register({
      scope: providerScope,
      profile: providerProfile,
      executor: {
        dispose,
        queryWithSignal: async () => {
          calls++;
          return { records: providerRows(calls, 1) };
        },
      } as unknown as BrowserProviderQueryExecutor,
    });
    const request = {
      projectRef: providerScope.projectRef,
      principal: providerScope.principal,
      environment: providerScope.environment,
      queryId: 'folder/customers',
      definition: providerDefinition(),
      target: { kind: 'browser-provider' as const },
      runtimeSelectionId: handle.selectionId,
    };
    const first = service.start(request);
    const second = service.start(request);
    await Promise.all([first.result, second.result]);
    await first.cancel();
    expect(dispose).not.toHaveBeenCalled();
    expect(await second.getPage?.(0)).toEqual([
      [
        { type: 'integer', value: '2' },
        { type: 'string', value: 'row-2' },
      ],
    ]);
    await second.dispose();
    const third = service.start(request);
    await third.result;
    await third.dispose();
    expect(calls).toBe(3);
    expect(dispose).not.toHaveBeenCalled();
    await handle.dispose();
    expect(dispose).toHaveBeenCalledTimes(1);
    await expect(service.execute(request)).rejects.toThrow(
      /closed or no longer matches/u,
    );
  });
});

describe('bounded board result assembly', () => {
  const request = {
    projectRef: { storeId: 'github', projectId: 'demo' },
    definition: sqlDefinition(),
  } as QueryDispatchRequest;
  const row = [{ type: 'integer' as const, value: '1' }];
  it('assembles all 830 retained rows before disposing the one execution session', async () => {
    const service = Object.create(
      QueryDispatchService.prototype,
    ) as QueryDispatchService;
    const getPage = vi.fn(async (index: number) =>
      Array.from({ length: Math.min(100, 830 - index * 100) }, () => row),
    );
    const dispose = vi.fn(async () => undefined);
    service.start = vi.fn().mockReturnValue({
      result: Promise.resolve({
        ...result,
        totalRows: 830,
        recordset: {
          ...result.recordset,
          rows: Array.from({ length: 100 }, () => row),
        },
      }),
      getPage,
      dispose,
    });
    expect(
      (await service.execute(request, { maxRows: 1000 })).recordset.rows,
    ).toHaveLength(830);
    expect(service.start).toHaveBeenCalledOnce();
    expect(getPage).toHaveBeenCalledTimes(9);
    expect(dispose).toHaveBeenCalledOnce();
  });
  it.each([1001, -1, 1.5])(
    'rejects invalid or excessive total %s before reading pages',
    async (totalRows) => {
      const service = Object.create(
        QueryDispatchService.prototype,
      ) as QueryDispatchService;
      const dispose = vi.fn(async () => undefined);
      const getPage = vi.fn();
      service.start = vi.fn().mockReturnValue({
        result: Promise.resolve({ ...result, totalRows }),
        getPage,
        dispose,
      });
      await expect(
        service.execute(request, { maxRows: 1000 }),
      ).rejects.toThrow();
      expect(getPage).not.toHaveBeenCalled();
      expect(dispose).toHaveBeenCalledOnce();
    },
  );
  it('rejects missing retained pages without publishing a partial result', async () => {
    const service = Object.create(
      QueryDispatchService.prototype,
    ) as QueryDispatchService;
    const dispose = vi.fn(async () => undefined);
    service.start = vi.fn().mockReturnValue({
      result: Promise.resolve({ ...result, totalRows: 830 }),
      getPage: async () => [],
      dispose,
    });
    await expect(service.execute(request, { maxRows: 1000 })).rejects.toThrow(
      'incomplete',
    );
    expect(dispose).toHaveBeenCalledOnce();
  });
});

describe('QueryDispatchService Cloud project catalog memo', () => {
  let service: QueryDispatchService;
  const catalog = vi.fn();
  let connectionsChanged: Subject<IProjectRef>;
  const spaceRef = {
    storeId: 'firestore',
    spaceID: 'space-1',
    projectId: 'p1',
  };
  const chinook = { id: 'chinook-sqlite', storage: 'sqlite' };
  const needing = (connectionId: string): QueryDispatchRequest => ({
    projectRef: spaceRef,
    definition: { ...sqlDefinition(), connectionId },
  });

  beforeEach(() => {
    catalog.mockReset();
    connectionsChanged = new Subject<IProjectRef>();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        {
          provide: ProjectQueryApiService,
          useValue: { connectionCatalog: catalog },
        },
        {
          provide: GithubProjectReaderService,
          useValue: { getRawJson: vi.fn() },
        },
        { provide: BrowserSqliteQueryService, useValue: { execute: vi.fn() } },
        {
          provide: DetectiveClientService,
          useValue: { runHostedQuery: vi.fn() },
        },
        {
          provide: CloudProjectApiService,
          useValue: { connectionsChanged: connectionsChanged },
        },
      ],
    });
    service = TestBed.inject(QueryDispatchService);
  });

  it('reads the catalog to find a browser Firestore query on a Space project, whose server owns its other sources', async () => {
    const request = {
      projectRef: spaceRef,
      definition: {
        id: 'mine',
        title: 'Mine',
        connectionId: 'datatug',
        request: { queryType: QueryType.TugQL, text: 'from: x' },
      },
    } as Parameters<QueryDispatchService['readsBrowserFirestore']>[0];
    catalog.mockReturnValue(
      of({ connections: [{ id: 'datatug', storage: 'firestore' }] }),
    );
    await expect(service.readsBrowserFirestore(request)).resolves.toBe(true);
    await expect(
      service.readsBrowserFirestore({
        ...request,
        definition: { ...request.definition, connectionId: 'other' },
      }),
    ).resolves.toBe(false);
    catalog.mockClear();
    await expect(
      service.readsBrowserFirestore({
        ...request,
        definition: {
          ...request.definition,
          federation: {},
        } as typeof request.definition,
      }),
    ).resolves.toBe(false);
    expect(catalog).not.toHaveBeenCalled();
  });

  it("drops a project's shared catalog read when the Cloud API announces a saved connection, before later listeners read", async () => {
    catalog.mockReturnValue(of({ connections: [chinook] }));
    const reread: unknown[] = [];
    await service.connectionCatalog({ projectRef: spaceRef });
    expect(catalog).toHaveBeenCalledTimes(1);
    // A list that subscribes after the dispatcher re-reads through it and must see a fresh read.
    connectionsChanged.subscribe(
      () =>
        void service
          .connectionCatalog({ projectRef: spaceRef })
          .then((value) => reread.push(value)),
    );
    connectionsChanged.next({ ...spaceRef, projectId: 'other' });
    await Promise.resolve();
    expect(catalog).toHaveBeenCalledTimes(1);
    connectionsChanged.next(spaceRef);
    expect(catalog).toHaveBeenCalledTimes(2);
    await vi.waitFor(() => expect(reread).toHaveLength(2));
  });

  it("shares one read, and reads again once the project's catalog is invalidated", async () => {
    catalog.mockReturnValue(of({ connections: [chinook] }));
    expect(await service.connectionCatalog({ projectRef: spaceRef })).toEqual([
      chinook,
    ]);
    expect(await service.connectionCatalog({ projectRef: spaceRef })).toEqual([
      chinook,
    ]);
    expect(catalog).toHaveBeenCalledTimes(1);

    // Another project's invalidation leaves this project's read shared.
    service.invalidateConnectionCatalog({ ...spaceRef, projectId: 'other' });
    await service.connectionCatalog({ projectRef: spaceRef });
    expect(catalog).toHaveBeenCalledTimes(1);

    service.invalidateConnectionCatalog({ ...spaceRef });
    await service.connectionCatalog({ projectRef: spaceRef });
    expect(catalog).toHaveBeenCalledTimes(2);
  });

  it('bypasses a shared read that lacks the wanted connection and reads once more', async () => {
    catalog
      .mockReturnValueOnce(of({ connections: [] }))
      .mockReturnValueOnce(of({ connections: [chinook] }));
    expect(await service.connectionCatalog({ projectRef: spaceRef })).toEqual(
      [],
    );
    // The memo predates the save: the declaration lookup reads again and finds the new connection.
    await expect(
      service.availableWorkingCopies(needing('chinook-sqlite')),
    ).resolves.toEqual([]);
    expect(catalog).toHaveBeenCalledTimes(2);
    // The fresh read is shared again.
    expect(await service.connectionCatalog({ projectRef: spaceRef })).toEqual([
      chinook,
    ]);
    expect(catalog).toHaveBeenCalledTimes(2);
  });

  it('reads only once more for a connection that is still missing, and never re-reads a fresh read', async () => {
    catalog.mockReturnValue(of({ connections: [chinook] }));
    await expect(
      service.availableWorkingCopies(needing('northwind-sqlite')),
    ).rejects.toThrow('missing or ambiguous');
    // The first lookup made the read itself: a miss on a fresh read is final.
    expect(catalog).toHaveBeenCalledTimes(1);
    await expect(
      service.availableWorkingCopies(needing('northwind-sqlite')),
    ).rejects.toThrow('missing or ambiguous');
    // A memo hit without the connection: exactly one more read.
    expect(catalog).toHaveBeenCalledTimes(2);
    // That read is marked: every further widget asking for the missing connection reuses it.
    for (let widget = 0; widget < 5; widget++) {
      await expect(
        service.availableWorkingCopies(needing('northwind-sqlite')),
      ).rejects.toThrow('missing or ambiguous');
    }
    expect(catalog).toHaveBeenCalledTimes(2);
  });
});
