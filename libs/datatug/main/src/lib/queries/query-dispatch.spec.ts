import { QueryType, type IQueryDef } from '../models/definition/query-def';
import type { QueryDispatchRequest } from './query-dispatch';
import { resolveQueryDispatchPlan } from './query-dispatch';
import type { BrowserProviderRuntimeBinding } from './browser-provider-contract';
import { normalizeBrowserProviderProfile } from './browser-provider-profile';

const definition = (overrides: Partial<IQueryDef> = {}): IQueryDef => ({
  id: 'reports/by-region',
  title: 'By region',
  connectionId: 'customer-ledger-v2',
  request: {
    queryType: QueryType.SQL,
    text: 'select Region from Account',
  } as import('../models/definition/query-def').ISqlQueryRequest,
  ...overrides,
});

const request = (
  overrides: Partial<QueryDispatchRequest> = {},
): QueryDispatchRequest => ({
  projectRef: {
    storeId: 'github.com',
    projectId: 'acme/ledger',
    branch: 'feature/ledger',
  },
  definition: definition(),
  environment: 'qa',
  ...overrides,
});

const catalog = {
  connections: [
    {
      id: 'customer-ledger-v2',
      storage: 'sqlite',
      source: 'warehouse',
      environment: 'qa',
      fixtureSha256: 'a'.repeat(64),
      browserFixture: {
        url: 'https://fixtures.example.test/account.sqlite',
        bytes: 128,
      },
    },
  ],
};

describe('query dispatch planning', () => {
  it.each([{ readiness: 'not-published' }, { query: 'admission-required' }])(
    'refuses an explicitly unavailable selected declaration before any target inference: %s',
    (unavailable) => {
      const selected = { ...catalog.connections[0], ...unavailable };
      for (const target of [undefined, { kind: 'browser-sqlite' as const }]) {
        expect(() =>
          resolveQueryDispatchPlan(request({ target }), {
            connections: [
              selected,
              { ...catalog.connections[0], id: 'another-ready' },
            ],
          }),
        ).toThrow('not published');
      }
    },
  );
  it('does not interpret a ready label as a runtime admission grant', () => {
    expect(() =>
      resolveQueryDispatchPlan(request(), {
        connections: [
          { id: 'customer-ledger-v2', storage: 'sqlite', readiness: 'ready' },
        ],
      }),
    ).toThrow('supported execution target');
  });
  describe('browser-firestore', () => {
    const firestoreCatalog = {
      connections: [
        { id: 'datatug', storage: 'firestore', source: 'sneat-eur3-1' },
      ],
    };
    const tugql = definition({
      connectionId: 'datatug',
      request: {
        queryType: QueryType.TugQL,
        text: 'from users\nwhere __key__ = @SneatUserID\n',
      } as import('../models/definition/query-def').ITextQueryRequest,
    });

    it('runs a TugQL query of a Firestore connection in the browser', () => {
      const plan = resolveQueryDispatchPlan(
        request({ definition: tugql, environment: undefined }),
        firestoreCatalog,
      );
      expect(plan.target).toEqual({ kind: 'browser-firestore' });
      expect(plan.connection).toEqual(firestoreCatalog.connections[0]);
    });

    it('refuses SQL and a non-Firestore connection on the browser-firestore target', () => {
      expect(() =>
        resolveQueryDispatchPlan(
          request({
            definition: definition({ connectionId: 'datatug' }),
            environment: undefined,
          }),
          firestoreCatalog,
        ),
      ).toThrow(/runs TugQL queries only/u);
      expect(() =>
        resolveQueryDispatchPlan(
          request({ target: { kind: 'browser-firestore' } }),
          catalog,
        ),
      ).toThrow(/not a browser Firestore connection/u);
    });
  });

  it('selects a pinned browser fixture for an arbitrary connection ID in the selected environment', () => {
    expect(resolveQueryDispatchPlan(request(), catalog).target).toEqual({
      kind: 'browser-sqlite',
    });
  });

  it('rejects missing and ambiguous connection declarations', () => {
    expect(() => resolveQueryDispatchPlan(request(), undefined)).toThrow(
      /missing from this project/u,
    );
    expect(() =>
      resolveQueryDispatchPlan(request(), {
        connections: [...catalog.connections, ...catalog.connections],
      }),
    ).toThrow(/ambiguous/u);
  });

  it('rejects a descriptor outside the selected environment', () => {
    expect(() =>
      resolveQueryDispatchPlan(request({ environment: 'prod' }), catalog),
    ).toThrow(/unavailable in this environment/u);
    expect(() =>
      resolveQueryDispatchPlan(request({ environment: undefined }), catalog),
    ).toThrow(/Select an environment/u);
  });

  it('requires an explicit target when the catalog does not declare a browser runtime', () => {
    expect(() =>
      resolveQueryDispatchPlan(request(), {
        connections: [{ id: 'customer-ledger-v2', storage: 'sqlite' }],
      }),
    ).toThrow(/Choose a supported execution target/u);
  });

  it('does not let an explicit target silently fall back to the catalog runtime', () => {
    expect(() =>
      resolveQueryDispatchPlan(
        request({ target: { kind: 'hosted-cloud' } }),
        catalog,
      ),
    ).toThrow(/shared cloud project/u);
  });

  it('keeps a saved federation plan ahead of catalog inference and rejects a conflicting target', () => {
    const federated = definition({
      federation: { ovdbBaseUrl: 'https://db.example', tables: [] },
    });
    expect(
      resolveQueryDispatchPlan(request({ definition: federated }), catalog)
        .target,
    ).toEqual({ kind: 'ovdb-federation' });
    expect(() =>
      resolveQueryDispatchPlan(
        request({ definition: federated, target: { kind: 'browser-sqlite' } }),
        catalog,
      ),
    ).toThrow(/federation plan/u);
  });

  it('delegates hosted federated source admission to the saved-query API without a client catalog', () => {
    const hosted = request({
      projectRef: {
        storeId: 'firestore',
        projectId: 'paid-project',
        spaceID: 'space-1',
      },
      definition: definition({
        connectionId: 'paid-source-unknown-to-demo-catalog',
        federation: {
          ovdbBaseUrl: 'https://ovdb.demodb.dev',
          tables: [{ database: 'paid-db', name: 'Customers', fields: ['Id'] }],
        },
      }),
      queryId: 'reports/by-region',
      target: { kind: 'hosted-cloud' },
    });
    const plan = resolveQueryDispatchPlan(hosted, undefined);
    expect(plan.target).toEqual({ kind: 'hosted-cloud' });
    expect(plan.connection).toBeUndefined();
    expect(
      resolveQueryDispatchPlan({ ...hosted, target: undefined }, undefined)
        .target,
    ).toEqual({ kind: 'hosted-cloud' });
  });

  it('lets the local saved-query API admit its own source identity without a browser catalog', () => {
    const local = request({
      projectRef: {
        storeId: 'localhost:8989',
        projectId: 'paid-project',
        projectApi: 'local',
      },
      definition: definition({
        connectionId: 'server-owned-source',
        federation: { ovdbBaseUrl: 'https://db.example', tables: [] },
      }),
      queryId: 'reports/by-region',
      securityContextId: 'principal-1',
    });
    expect(resolveQueryDispatchPlan(local, undefined).target).toEqual({
      kind: 'local-agent',
      agentStoreId: 'localhost:8989',
    });
  });

  it('infers an unqualified local route without a catalog and keeps revision/security guards', () => {
    const local = request({
      projectRef: { storeId: 'http-127.0.0.1:18989', projectId: 'demo' },
      queryId: 'reports/by-region',
      securityContextId: 'principal-1',
    });
    expect(resolveQueryDispatchPlan(local, undefined).target).toEqual({
      kind: 'local-agent',
      agentStoreId: local.projectRef.storeId,
    });
    for (const missing of [
      { securityContextId: undefined },
      { environment: undefined },
      { queryId: undefined },
    ]) {
      expect(() =>
        resolveQueryDispatchPlan({ ...local, ...missing }, undefined),
      ).toThrow(/exact saved query path, environment and security context/u);
    }
    expect(() =>
      resolveQueryDispatchPlan(
        { ...local, projectRef: { ...local.projectRef, branch: 'feature' } },
        undefined,
      ),
    ).toThrow(/revision-aware runtime/u);
    expect(() =>
      resolveQueryDispatchPlan(
        { ...local, projectRef: { ...local.projectRef, projectApi: 'cloud' } },
        undefined,
      ),
    ).toThrow(/missing from this project/u);
    expect(
      resolveQueryDispatchPlan(
        { ...local, target: { kind: 'browser-sqlite' } },
        catalog,
      ).target,
    ).toEqual({ kind: 'browser-sqlite' });
  });

  it('rejects sending a GitHub branch definition to an unrelated or revision-unaware local agent', () => {
    expect(() =>
      resolveQueryDispatchPlan(
        request({
          queryId: 'queries/folder/query',
          environment: 'qa',
          securityContextId: 'principal-1',
          target: { kind: 'local-agent', agentStoreId: 'localhost:8989' },
        }),
        catalog,
      ),
    ).toThrow(/local agent cannot bind/u);
  });

  const providerProfile = normalizeBrowserProviderProfile({
    id: 'browser-provider-44444444-4444-4444-4444-444444444444',
    providerId: 'postgrest',
    endpoint: 'https://db.example.test/rest/v1',
    resource: 'public.accounts',
    schema: { tables: [{ name: 'Account', fields: ['Region'] }] },
  });
  const providerBinding = (
    overrides: Partial<BrowserProviderRuntimeBinding> = {},
  ): BrowserProviderRuntimeBinding => ({
    selectionId: 'provider-runtime-plan',
    title: 'PostgREST',
    scope: {
      principal: 'alice',
      projectRef: {
        storeId: 'github.com',
        projectId: 'acme/ledger',
        branch: 'feature/ledger',
      },
      environment: 'qa',
    },
    profile: providerProfile,
    capabilities: { pagination: 'cursor' },
    executor: { queryWithSignal: async () => ({ records: [] }) },
    ...overrides,
  });
  const providerDefinition = (overrides: Partial<IQueryDef> = {}): IQueryDef =>
    definition({
      request: {
        queryType: QueryType.TugQL,
        representation: 'yaml',
        text: 'from: {name: Account}\nlimit: 1',
      } as import('../models/definition/query-def').ITextQueryRequest,
      ...overrides,
    });

  it('selects an explicit browser provider runtime without inventing OVDB admission', () => {
    const binding = providerBinding();
    const planned = resolveQueryDispatchPlan(
      request({
        principal: 'alice',
        definition: providerDefinition(),
        target: { kind: 'browser-provider' },
        browserProviderRuntime: binding,
      }),
      catalog,
    );
    expect(planned.target).toEqual({ kind: 'browser-provider' });
    expect(planned.browserProviderRuntime).toBe(binding);
    expect(planned.connection).toEqual(
      expect.objectContaining({ id: 'customer-ledger-v2' }),
    );
  });

  it('infers the provider runtime from its binding but still requires the exact scope', () => {
    const binding = providerBinding();
    expect(
      resolveQueryDispatchPlan(
        request({
          principal: 'alice',
          definition: providerDefinition(),
          browserProviderRuntime: binding,
        }),
        catalog,
      ).target,
    ).toEqual({ kind: 'browser-provider' });
    expect(() =>
      resolveQueryDispatchPlan(
        request({
          principal: 'bob',
          definition: providerDefinition(),
          target: { kind: 'browser-provider' },
          browserProviderRuntime: binding,
        }),
        catalog,
      ),
    ).toThrow(/another principal/u);
    expect(() =>
      resolveQueryDispatchPlan(
        request({
          principal: 'alice',
          environment: 'prod',
          definition: providerDefinition({ connectionId: undefined }),
          target: { kind: 'browser-provider' },
          browserProviderRuntime: binding,
        }),
        catalog,
      ),
    ).toThrow(/another principal/u);
  });

  it('refuses provider-only operations before I/O and never applies a provider binding elsewhere', () => {
    expect(() =>
      resolveQueryDispatchPlan(
        request({
          principal: 'alice',
          definition: providerDefinition({
            request: {
              queryType: QueryType.SQL,
              text: 'select Region from Account',
            } as import('../models/definition/query-def').ITextQueryRequest,
          }),
          target: { kind: 'browser-provider' },
          browserProviderRuntime: providerBinding(),
        }),
        catalog,
      ),
    ).toThrow(/structured TugQL/u);
    expect(() =>
      resolveQueryDispatchPlan(
        request({
          principal: 'alice',
          definition: providerDefinition(),
          target: { kind: 'browser-sqlite' },
          browserProviderRuntime: providerBinding(),
        }),
        catalog,
      ),
    ).toThrow(/only run a browser provider execution plan/u);
  });
});
