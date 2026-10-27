import 'fake-indexeddb/auto';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryType, type IQueryDef, type ITextQueryRequest } from '../models/definition/query-def';
import type { QueryDispatchPlan, QueryDispatchRequest } from './query-dispatch';
import { BROWSER_PROVIDER_FACTORIES } from './browser-provider-catalog';
import {
  BrowserProviderConnectionCoordinator,
  type BrowserProviderConnectDraft,
} from './browser-provider-connection.service';
import {
  BrowserProviderFailure,
  type BrowserProviderCandidate,
  type BrowserProviderCredentials,
} from './browser-provider-factory';
import {
  DeviceBrowserProviderProfiles,
  type StoredBrowserProviderProfile,
} from './browser-provider-profiles';
import type {
  BrowserProviderProfile,
  BrowserProviderScope,
} from './browser-provider-profile';
import { BrowserProviderQueryService } from './browser-provider-query.service';
import { BrowserProviderRuntimeRegistry } from './browser-provider-runtime.service';
import {
  controlledBrowserProvider,
  deferred,
  type ControlledBrowserProvider,
} from './browser-provider-factory.spec-helper';

const PROFILE_DATABASE = 'datatug-browser-provider-profiles';

const scope = (overrides: Partial<BrowserProviderScope> = {}): BrowserProviderScope => ({
  principal: 'alice',
  projectRef: { storeId: 'github.com', projectId: 'acme/datatug' },
  environment: 'dev',
  ...overrides,
});

const credentials = (
  overrides: Partial<BrowserProviderCredentials> = {},
): BrowserProviderCredentials => ({
  username: 'alice',
  password: 'session-secret-value',
  ...overrides,
});

const definition = (): IQueryDef => ({
  id: 'queries/products',
  title: 'Products',
  request: {
    queryType: QueryType.TugQL,
    representation: 'yaml',
    text: 'from: {name: products}\nlimit: 10',
  } as ITextQueryRequest,
  recordsets: [
    {
      name: 'products',
      columns: [
        { name: 'id', type: 'integer' },
        { name: 'name', type: 'string' },
      ],
    },
  ],
});

const draft = (
  overrides: Partial<BrowserProviderConnectDraft> = {},
): BrowserProviderConnectDraft => ({
  providerId: 'test-db',
  endpoint: 'https://db.example.test',
  credentials: credentials(),
  resource: 'products',
  schema: {
    tables: [{ name: 'products', fields: ['id', 'name'] }],
  },
  ...overrides,
});

const deleteProfilesDatabase = (): Promise<void> =>
  new Promise((resolve) => {
    const request = indexedDB.deleteDatabase(PROFILE_DATABASE);
    request.onsuccess = () => resolve();
    request.onerror = () => resolve();
    request.onblocked = () => resolve();
  });

interface Setup {
  readonly coordinator: BrowserProviderConnectionCoordinator;
  readonly registry: BrowserProviderRuntimeRegistry;
  readonly store: DeviceBrowserProviderProfiles;
  readonly provider: ControlledBrowserProvider;
}

async function setup(
  provider = controlledBrowserProvider(),
  factories = [provider.factory],
): Promise<Setup> {
  await TestBed.configureTestingModule({
    providers: [{ provide: BROWSER_PROVIDER_FACTORIES, useValue: factories }],
  }).compileComponents();
  return {
    coordinator: TestBed.inject(BrowserProviderConnectionCoordinator),
    registry: TestBed.inject(BrowserProviderRuntimeRegistry),
    store: TestBed.inject(DeviceBrowserProviderProfiles),
    provider,
  };
}

function storedOf(
  connection: { profile: BrowserProviderProfile; revision: number },
): StoredBrowserProviderProfile {
  return { profile: connection.profile, revision: connection.revision };
}

function expectDefined<T>(value: T | undefined | null, what: string): T {
  if (value === undefined || value === null)
    throw new Error(`Expected ${what} to be defined.`);
  return value;
}

describe('BrowserProviderConnectionCoordinator', () => {
  beforeEach(async () => {
    await deleteProfilesDatabase();
  });

  it('tests a connection and keeps a raw vendor failure out of the message', async () => {
    const { coordinator, provider } = await setup();
    provider.state.testFailure = new BrowserProviderFailure(
      'auth',
      'The database rejected these credentials. Check them and try again.',
    );
    expect(
      await coordinator.testConnection(
        scope(),
        'test-db',
        'https://db.example.test',
        credentials(),
      ),
    ).toBe(false);
    expect(coordinator.error()).toContain('rejected these credentials');
    expect(provider.state.testCalls).toHaveLength(1);
    expect(provider.state.testCalls[0].credentials).toEqual(credentials());
    expect(provider.state.testCalls[0].endpoint).toBe('https://db.example.test/');

    provider.state.testFailure = new Error(
      '401 Unauthorized: Bearer raw-token password=session-secret-value',
    );
    expect(
      await coordinator.testConnection(
        scope(),
        'test-db',
        'https://db.example.test',
        credentials(),
      ),
    ).toBe(false);
    expect(coordinator.error()).not.toContain('Bearer');
    expect(coordinator.error()).not.toContain('session-secret-value');
    expect(coordinator.error()).toContain('connection test failed');
  });

  it('separates unavailable discovery from a database that is genuinely empty', async () => {
    const noDiscovery = controlledBrowserProvider({ discovery: false });
    const first = await setup(noDiscovery);
    expect(
      await first.coordinator.discover(
        scope(),
        'test-db',
        'https://db.example.test',
        credentials(),
      ),
    ).toBeUndefined();
    expect(first.coordinator.discoveryState()).toBe('unsupported');
    expect(first.coordinator.message()).toContain('cannot list databases');

    TestBed.resetTestingModule();
    const empty = controlledBrowserProvider({ resources: [] });
    const second = await setup(empty);
    expect(
      await second.coordinator.discover(
        scope(),
        'test-db',
        'https://db.example.test',
        credentials(),
      ),
    ).toEqual([]);
    expect(second.coordinator.discoveryState()).toBe('ready');
    expect(second.coordinator.message()).toContain('No databases were found');
  });

  it('redacts a discovery failure and refuses to call it an empty database', async () => {
    const { coordinator, provider } = await setup();
    provider.state.discoverFailure = new Error(
      '403 Forbidden at https://db.example.test?token=raw-secret',
    );
    expect(
      await coordinator.discover(
        scope(),
        'test-db',
        'https://db.example.test',
        credentials(),
      ),
    ).toBeUndefined();
    expect(coordinator.discoveryState()).toBe('failed');
    expect(coordinator.discovery()).toBeUndefined();
    expect(coordinator.error()).not.toContain('403');
    expect(coordinator.error()).not.toContain('raw-secret');
    expect(coordinator.error()).toContain('database list could not be loaded');
  });

  it('connects, saves only non-secret profile fields and exposes one scoped runtime', async () => {
    const { coordinator, registry, store, provider } = await setup();
    const connection = expectDefined(
      await coordinator.connect(scope(), draft()),
      'connection',
    );
    expect(connection.title).toBe('Test Database · products');
    expect(connection.profile.providerId).toBe('test-db');
    expect(connection.profile.endpoint).toBe('https://db.example.test/');
    expect(provider.state.testCalls).toHaveLength(1);
    expect(provider.state.connectCalls).toHaveLength(1);
    expect(provider.state.connectCalls[0].credentials).toEqual(credentials());
    expect(provider.state.connectCalls[0].resource).toBe('products');
    expect(provider.state.connectCalls[0].schema).toEqual({
      tables: [{ name: 'products', fields: ['id', 'name'] }],
    });

    const saved = await store.list(scope());
    expect(saved).toHaveLength(1);
    expect(Object.keys(saved[0].profile).sort()).toEqual([
      'createdAt',
      'endpoint',
      'id',
      'providerId',
      'resource',
      'schema',
    ]);
    expect(JSON.stringify(saved[0])).not.toContain('session-secret-value');
    expect(JSON.stringify(saved[0])).not.toContain('username');

    const binding = registry.resolve(connection.selectionId, scope());
    expect(binding?.profile.id).toBe(connection.profile.id);
    expect(registry.candidates(scope())).toEqual([
      { selectionId: connection.selectionId, title: 'Test Database · products' },
    ]);
    expect(coordinator.resolveConnection(connection.selectionId)?.profile.id).toBe(
      connection.profile.id,
    );
    expect(coordinator.connectedProfileIds().has(connection.profile.id)).toBe(true);
  });

  it('cancels a pending test, discovery and connect without saving or activating', async () => {
    const { coordinator, store, provider } = await setup();
    const testGate = deferred<void>();
    provider.state.testGate = testGate.promise;
    const testing = coordinator.testConnection(
      scope(),
      'test-db',
      'https://db.example.test',
      credentials(),
    );
    await vi.waitFor(() => expect(provider.state.testCalls).toHaveLength(1));
    coordinator.cancel();
    await expect(testing).resolves.toBe(false);
    expect(provider.state.testCalls[0].signal.aborted).toBe(true);

    const discoverGate = deferred<readonly never[]>();
    provider.state.testGate = undefined;
    provider.state.discoverGate = discoverGate.promise;
    const discovering = coordinator.discover(
      scope(),
      'test-db',
      'https://db.example.test',
      credentials(),
    );
    await vi.waitFor(() => expect(provider.state.discoverCalls).toHaveLength(1));
    coordinator.cancel();
    await expect(discovering).resolves.toBeUndefined();
    expect(provider.state.discoverCalls[0].signal.aborted).toBe(true);
    discoverGate.resolve([]);

    const connectGate = deferred<BrowserProviderCandidate>();
    provider.state.discoverGate = undefined;
    provider.state.connectGate = connectGate.promise;
    const connecting = coordinator.connect(scope(), draft());
    await vi.waitFor(() => expect(provider.state.connectCalls).toHaveLength(1));
    coordinator.cancel();
    await expect(connecting).resolves.toBeUndefined();
    expect(provider.state.connectCalls[0].signal.aborted).toBe(true);
    connectGate.resolve({
      executor: provider.executor,
      dispose: vi.fn(async () => undefined),
    });
    expect(await store.list(scope())).toEqual([]);
    expect(coordinator.activeConnections()).toEqual([]);
  });

  it('disposes a late candidate and saves nothing when the scope changes mid-connect', async () => {
    const { coordinator, store, registry, provider } = await setup();
    const connectGate = deferred<BrowserProviderCandidate>();
    provider.state.connectGate = connectGate.promise;
    const dispose = vi.fn(async () => undefined);
    const connecting = coordinator.connect(scope(), draft());
    await vi.waitFor(() => expect(provider.state.connectCalls).toHaveLength(1));
    await coordinator.beginScope(scope({ environment: 'prod' }));
    const candidate: BrowserProviderCandidate = {
      executor: provider.executor,
      dispose,
    };
    connectGate.resolve(candidate);
    await expect(connecting).resolves.toBeUndefined();
    await vi.waitFor(() => expect(dispose).toHaveBeenCalled());
    expect(await store.list(scope())).toEqual([]);
    expect(registry.candidates(scope())).toEqual([]);
    expect(coordinator.activeConnections()).toEqual([]);
  });

  it('never starts a stale operation after an overlapping reset wins during delayed disposal', async () => {
    const { coordinator, provider } = await setup();
    const disposalGate = deferred<void>();
    const executorDispose = vi.fn(async () => {
      await disposalGate.promise;
    });
    provider.state.connectGate = Promise.resolve({
      executor: { ...provider.executor, dispose: executorDispose },
      dispose: vi.fn(async () => undefined),
    });
    const first = expectDefined(
      await coordinator.connect(scope(), draft()),
      'first connection',
    );
    expect(first.profile.resource).toBe('products');
    provider.state.connectGate = undefined;

    // This beginScope must dispose the first runtime before it can start a
    // test, and that disposal is held open across a second scope change.
    const testing = coordinator.testConnection(
      scope({ environment: 'prod' }),
      'test-db',
      'https://db.example.test',
      credentials(),
    );
    await vi.waitFor(() => expect(executorDispose).toHaveBeenCalledOnce());
    await coordinator.beginScope(scope({ environment: 'qa' }));
    disposalGate.resolve();

    await expect(testing).resolves.toBe(false);
    expect(provider.state.testCalls).toHaveLength(1);
    expect(coordinator.scope()?.environment).toBe('qa');
    expect(coordinator.activeConnections()).toEqual([]);
    expect(coordinator.resolveConnection(first.selectionId)).toBeUndefined();
  });

  it('disposes a replacement candidate once when cancellation wins during delayed runtime replacement', async () => {
    const { coordinator, registry, store, provider } = await setup();
    const oldDisposalGate = deferred<void>();
    const oldExecutorDispose = vi.fn(async () => {
      await oldDisposalGate.promise;
    });
    provider.state.connectGate = Promise.resolve({
      executor: { ...provider.executor, dispose: oldExecutorDispose },
      dispose: vi.fn(async () => undefined),
    });
    const first = expectDefined(
      await coordinator.connect(scope(), draft()),
      'first connection',
    );
    provider.state.connectGate = undefined;

    const newCandidateDispose = vi.fn(async () => undefined);
    const newExecutorDispose = vi.fn(async () => undefined);
    provider.state.connectGate = Promise.resolve({
      executor: { ...provider.executor, dispose: newExecutorDispose },
      dispose: newCandidateDispose,
    });
    const reconnecting = coordinator.reopen(
      scope(),
      storedOf(first),
      credentials(),
    );
    await vi.waitFor(() => expect(oldExecutorDispose).toHaveBeenCalledOnce());
    coordinator.cancel();
    oldDisposalGate.resolve();

    await expect(reconnecting).resolves.toBeUndefined();
    expect(newCandidateDispose).toHaveBeenCalledOnce();
    expect(newExecutorDispose).toHaveBeenCalledOnce();
    expect(oldExecutorDispose).toHaveBeenCalledOnce();
    expect(registry.candidates(scope())).toEqual([]);
    expect(coordinator.activeConnections()).toEqual([]);
    const saved = await store.list(scope());
    expect(saved).toHaveLength(1);
    expect(saved[0].profile.resource).toBe('products');
  });

  it('never publishes profiles read for a superseded principal', async () => {
    const { coordinator, store } = await setup();
    const first = expectDefined(
      await coordinator.connect(scope(), draft()),
      'first connection',
    );
    const listGate = deferred<readonly StoredBrowserProviderProfile[]>();
    const list = vi
      .spyOn(store, 'list')
      .mockImplementationOnce(() => listGate.promise);
    const loading = coordinator.loadProfiles(scope());
    await vi.waitFor(() => expect(list).toHaveBeenCalledOnce());
    await coordinator.beginScope(scope({ principal: 'bob' }));
    listGate.resolve([storedOf(first)]);
    await loading;

    expect(coordinator.scope()?.principal).toBe('bob');
    expect(coordinator.profiles()).toEqual([]);
    expect(coordinator.profilesError()).toBeUndefined();
    expect(coordinator.profilesLoading()).toBe(false);
    list.mockRestore();
  });

  it('does not reset a newer principal after a stale profile-removal failure', async () => {
    const { coordinator, store } = await setup();
    const first = expectDefined(
      await coordinator.connect(scope(), draft()),
      'first connection',
    );
    const removalGate = deferred<never>();
    const remove = vi
      .spyOn(store, 'remove')
      .mockImplementationOnce(() => removalGate.promise);
    const removing = coordinator.removeProfile(scope(), storedOf(first));
    await vi.waitFor(() => expect(remove).toHaveBeenCalledOnce());
    await coordinator.beginScope(scope({ principal: 'bob' }));
    removalGate.reject(new Error('storage unavailable'));
    await removing;

    expect(coordinator.scope()?.principal).toBe('bob');
    expect(coordinator.profiles()).toEqual([]);
    expect(coordinator.profilesError()).toBeUndefined();
    remove.mockRestore();
  });

  it('reopens a saved profile with fresh credentials, re-tests and keeps its identity', async () => {
    const { coordinator, registry, store, provider } = await setup();
    const first = expectDefined(
      await coordinator.connect(scope(), draft()),
      'first connection',
    );
    const stored = storedOf(first);
    expect(provider.state.testCalls).toHaveLength(1);

    const reopened = await coordinator.reopen(
      scope(),
      stored,
      credentials({ username: 'bob', password: 'second-session-secret' }),
    );
    const reopenedConnection = expectDefined(reopened, 'reopened connection');
    expect(reopenedConnection.profile.id).toBe(stored.profile.id);
    expect(reopenedConnection.profile.createdAt).toBe(stored.profile.createdAt);
    expect(reopenedConnection.selectionId).not.toBe(first.selectionId);
    expect(provider.state.testCalls).toHaveLength(2);
    expect(provider.state.testCalls[1].credentials).toEqual({
      username: 'bob',
      password: 'second-session-secret',
    });
    const saved = await store.list(scope());
    expect(saved).toHaveLength(1);
    expect(saved[0].revision).toBe(stored.revision + 1);
    expect(JSON.stringify(saved[0])).not.toContain('second-session-secret');
    expect(registry.candidates(scope())).toHaveLength(1);
    expect(registry.resolve(first.selectionId, scope())).toBeUndefined();
  });

  it('reports an optimistic profile conflict without activating a second runtime', async () => {
    const { coordinator, registry, store, provider } = await setup();
    const first = expectDefined(
      await coordinator.connect(scope(), draft()),
      'first connection',
    );
    const stored = storedOf(first);
    // Another tab saves a new revision after this dialog read the profile.
    await store.save(
      scope(),
      {
        ...stored.profile,
        resource: 'orders',
        schema: { tables: [{ name: 'orders', fields: ['id'] }] },
      },
      stored.revision,
    );
    const connecting = await coordinator.connect(
      scope(),
      draft({
        profileId: stored.profile.id,
        expectedRevision: stored.revision,
        previous: stored.profile,
        resource: 'archive',
        schema: { tables: [{ name: 'archive', fields: ['id'] }] },
      }),
    );
    expect(connecting).toBeUndefined();
    expect(coordinator.error()).toContain('changed in another tab');
    expect(registry.candidates(scope())).toHaveLength(1);
    expect(registry.resolve(first.selectionId, scope())).toBeDefined();
    expect(provider.state.candidateDisposals).toBeGreaterThan(0);
    const saved = await store.list(scope());
    expect(saved).toHaveLength(1);
    expect(saved[0].profile.resource).toBe('orders');
    expect(saved[0].revision).toBe(stored.revision + 1);
  });

  it('disconnect and profile removal abort an active query and clear runtime credentials', async () => {
    const { coordinator, registry, store, provider } = await setup();
    const connection = expectDefined(
      await coordinator.connect(scope(), draft()),
      'connection',
    );
    const binding = expectDefined(
      registry.resolve(connection.selectionId, scope()),
      'runtime binding',
    );
    const queryDefinition = definition();
    const request: QueryDispatchRequest = {
      projectRef: scope().projectRef,
      principal: scope().principal,
      environment: scope().environment,
      definition: queryDefinition,
      queryId: queryDefinition.id,
      target: { kind: 'browser-provider' },
      browserProviderRuntime: binding,
    };
    const plan: QueryDispatchPlan = {
      projectRef: scope().projectRef,
      definition: queryDefinition,
      target: { kind: 'browser-provider' },
      browserProviderRuntime: binding,
      environment: scope().environment,
    };
    const queryService = TestBed.inject(BrowserProviderQueryService);
    const session = queryService.start(request, plan);
    await vi.waitFor(() => expect(provider.state.querySignals).toHaveLength(1));
    await coordinator.disconnect(scope(), connection.selectionId);
    await expect(session.result).rejects.toMatchObject({ name: 'AbortError' });
    expect(provider.state.executorDisposals).toBeGreaterThan(0);
    expect(registry.candidates(scope())).toEqual([]);

    await coordinator.removeProfile(scope(), storedOf(connection));
    expect(await store.list(scope())).toEqual([]);

    const second = expectDefined(
      await coordinator.connect(scope(), draft()),
      'second connection',
    );
    const secondBinding = registry.resolve(second.selectionId, scope());
    const secondRequest: QueryDispatchRequest = {
      ...request,
      browserProviderRuntime: secondBinding,
    };
    const secondPlan: QueryDispatchPlan = {
      ...plan,
      browserProviderRuntime: secondBinding,
    };
    const secondSession = queryService.start(secondRequest, secondPlan);
    await vi.waitFor(() => expect(provider.state.querySignals).toHaveLength(2));
    const stored = storedOf(second);
    await coordinator.removeProfile(scope(), stored);
    await expect(secondSession.result).rejects.toMatchObject({ name: 'AbortError' });
    expect(await store.list(scope())).toEqual([]);
    expect(registry.candidates(scope())).toEqual([]);
    expect(coordinator.connectedProfileIds().size).toBe(0);
  });

  it('keeps a query page connection valid until its principal, project or environment changes', async () => {
    const { coordinator, registry, provider } = await setup();
    const connection = expectDefined(
      await coordinator.connect(scope(), draft()),
      'connection',
    );
    const other = scope({ principal: 'bob' });
    expect(registry.resolve(connection.selectionId, other)).toBeUndefined();
    expect(coordinator.resolveConnection(connection.selectionId)?.profile.id).toBe(
      connection.profile.id,
    );
    await coordinator.invalidateScope(other);
    expect(provider.state.executorDisposals).toBeGreaterThan(0);
    expect(registry.candidates(scope())).toEqual([]);
    expect(coordinator.resolveConnection(connection.selectionId)).toBeUndefined();
    expect(coordinator.activeConnections()).toEqual([]);

    TestBed.resetTestingModule();
    const withoutScope = await setup(provider);
    const scoped = await withoutScope.coordinator.connect(scope(), draft());
    expect(scoped).toBeDefined();
    await withoutScope.coordinator.reset();
    expect(withoutScope.registry.candidates(scope())).toEqual([]);
    expect(withoutScope.coordinator.activeConnections()).toEqual([]);
  });
});
