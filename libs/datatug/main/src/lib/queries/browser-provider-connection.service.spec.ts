import 'fake-indexeddb/auto';
import { TestBed } from '@angular/core/testing';
import { SneatAuthStateService } from '@sneat/auth-core';
import { BehaviorSubject } from 'rxjs';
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
import {
  type BrowserProviderProfile,
  type BrowserProviderScope,
  normalizeBrowserProviderProfile,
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
  readonly auth: BehaviorSubject<{
    readonly status: string;
    readonly user?: { readonly uid?: string };
  }>;
}

async function setup(
  provider = controlledBrowserProvider(),
  factories = [provider.factory],
): Promise<Setup> {
  const auth = new BehaviorSubject<{
    readonly status: string;
    readonly user?: { readonly uid?: string };
  }>({ status: 'authenticated', user: { uid: 'alice' } });
  await TestBed.configureTestingModule({
    providers: [
      { provide: BROWSER_PROVIDER_FACTORIES, useValue: factories },
      { provide: SneatAuthStateService, useValue: { authState: auth.asObservable() } },
    ],
  }).compileComponents();
  return {
    coordinator: TestBed.inject(BrowserProviderConnectionCoordinator),
    registry: TestBed.inject(BrowserProviderRuntimeRegistry),
    store: TestBed.inject(DeviceBrowserProviderProfiles),
    provider,
    auth,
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

  it('never lets a superseded dialog failure overwrite the current owner status', async () => {
    const { coordinator, provider } = await setup();
    const ownerA = coordinator.claimOwner();
    const testGate = deferred<void>();
    provider.state.testGate = testGate.promise;
    const testingA = coordinator.testConnection(
      scope(),
      'test-db',
      'https://db.example.test',
      credentials(),
      ownerA,
    );
    await vi.waitFor(() => expect(provider.state.testCalls).toHaveLength(1));

    const ownerB = coordinator.claimOwner();
    provider.state.testGate = undefined;
    expect(
      await coordinator.testConnection(
        scope(),
        'test-db',
        'https://db.example.test',
        credentials(),
        ownerB,
      ),
    ).toBe(true);
    expect(coordinator.message()).toBe('Connection test succeeded.');

    provider.state.testFailure = new BrowserProviderFailure(
      'auth',
      'The stale dialog was rejected.',
    );
    testGate.resolve();
    await expect(testingA).resolves.toBe(false);
    expect(coordinator.error()).toBeUndefined();
    expect(coordinator.message()).toBe('Connection test succeeded.');
    expect(coordinator.isOwnerCurrent(ownerA)).toBe(false);
  });

  it('never lets a delayed save failure overwrite the current owner status', async () => {
    const { coordinator, store, provider } = await setup();
    const saveGate = deferred<StoredBrowserProviderProfile>();
    const save = vi.spyOn(store, 'save').mockImplementationOnce(() => saveGate.promise);
    const connecting = coordinator.connect(scope(), draft());
    await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());

    const ownerB = coordinator.claimOwner();
    expect(
      await coordinator.testConnection(
        scope(),
        'test-db',
        'https://db.example.test',
        credentials(),
        ownerB,
      ),
    ).toBe(true);
    saveGate.reject(new Error('storage unavailable'));
    await expect(connecting).resolves.toBeUndefined();
    expect(coordinator.message()).toBe('Connection test succeeded.');
    expect(coordinator.error()).toBeUndefined();
    expect(provider.state.candidateDisposals).toBeGreaterThan(0);
    save.mockRestore();
  });

  it('never lets a delayed registration failure overwrite the current owner status', async () => {
    const { coordinator, registry, store, provider } = await setup();
    const saveGate = deferred<StoredBrowserProviderProfile>();
    const save = vi.spyOn(store, 'save').mockImplementationOnce(() => saveGate.promise);
    const register = vi
      .spyOn(registry, 'register')
      .mockImplementationOnce(() => {
        throw new Error('registry unavailable');
      });
    const connecting = coordinator.connect(scope(), draft());
    await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());

    const ownerB = coordinator.claimOwner();
    expect(
      await coordinator.testConnection(
        scope(),
        'test-db',
        'https://db.example.test',
        credentials(),
        ownerB,
      ),
    ).toBe(true);
    const profile = normalizeBrowserProviderProfile({
      id: 'browser-provider-88888888-8888-8888-8888-888888888888',
      providerId: 'test-db',
      endpoint: 'https://db.example.test',
      resource: 'products',
      schema: { tables: [{ name: 'products', fields: ['id', 'name'] }] },
    });
    saveGate.resolve({ profile, revision: 1 });
    await expect(connecting).resolves.toBeUndefined();
    expect(coordinator.message()).toBe('Connection test succeeded.');
    expect(coordinator.error()).toBeUndefined();
    expect(provider.state.candidateDisposals).toBeGreaterThan(0);
    expect(await store.list(scope())).toEqual([]);
    save.mockRestore();
    register.mockRestore();
  });

  it('derives the connected marker from surviving handles during delayed profile disposal', async () => {
    const { coordinator, registry, provider } = await setup();
    const oldDisposalGate = deferred<void>();
    provider.state.connectGate = Promise.resolve({
      executor: {
        ...provider.executor,
        dispose: vi.fn(async () => {
          await oldDisposalGate.promise;
        }),
      },
      dispose: vi.fn(async () => undefined),
    });
    const first = expectDefined(
      await coordinator.connect(scope(), draft()),
      'first connection',
    );
    provider.state.connectGate = undefined;

    const replacing = coordinator.reopen(scope(), storedOf(first), credentials());
    await vi.waitFor(() => expect(provider.state.connectCalls).toHaveLength(2));
    const newest = expectDefined(
      await coordinator.reopen(scope(), storedOf(first), credentials()),
      'newest connection',
    );
    expect(newest.profile.id).toBe(first.profile.id);
    expect(coordinator.connectedProfileIds().has(first.profile.id)).toBe(true);

    oldDisposalGate.resolve();
    await replacing;
    expect(coordinator.connectedProfileIds().has(first.profile.id)).toBe(true);
    expect(registry.candidates(scope())).toHaveLength(1);
  });

  it('settles a cancelled initial load without clearing a newer load spinner', async () => {
    const { coordinator, store } = await setup();
    const ownerA = coordinator.claimOwner();
    const listA = deferred<readonly StoredBrowserProviderProfile[]>();
    const list = vi.spyOn(store, 'list').mockImplementationOnce(() => listA.promise);
    const loadingA = coordinator.loadProfiles(scope(), ownerA);
    await vi.waitFor(() => expect(list).toHaveBeenCalledOnce());
    expect(coordinator.profilesLoading()).toBe(true);

    coordinator.cancel(ownerA);
    listA.resolve([]);
    await loadingA;
    expect(coordinator.profilesLoading()).toBe(false);

    const ownerB = coordinator.claimOwner();
    const listB = deferred<readonly StoredBrowserProviderProfile[]>();
    list.mockImplementationOnce(() => listB.promise);
    const loadingB = coordinator.loadProfiles(scope(), ownerB);
    await vi.waitFor(() => expect(list).toHaveBeenCalledTimes(2));
    expect(coordinator.profilesLoading()).toBe(true);

    // A stale cancel can never clear the newer owner's spinner.
    coordinator.cancel(ownerA);
    expect(coordinator.profilesLoading()).toBe(true);
    listB.resolve([]);
    await loadingB;
    expect(coordinator.profilesLoading()).toBe(false);
    list.mockRestore();
  });

  it('aborts only the owning dialog work and keeps an accepted runtime after owner release', async () => {
    const { coordinator, registry, provider } = await setup();
    const owner = coordinator.claimOwner();
    const testGate = deferred<void>();
    provider.state.testGate = testGate.promise;
    const testing = coordinator.testConnection(
      scope(),
      'test-db',
      'https://db.example.test',
      credentials(),
      owner,
    );
    await vi.waitFor(() => expect(provider.state.testCalls).toHaveLength(1));
    coordinator.cancel(owner);
    await expect(testing).resolves.toBe(false);
    expect(provider.state.testCalls[0].signal.aborted).toBe(true);
    testGate.resolve();

    const connection = expectDefined(
      await coordinator.connect(scope(), draft(), owner),
      'accepted connection',
    );
    coordinator.releaseOwner(owner);
    expect(coordinator.isOwnerCurrent(owner)).toBe(false);
    expect(
      registry.resolve(connection.selectionId, scope())?.profile.id,
    ).toBe(connection.profile.id);
    expect(
      coordinator.activeConnections().map((item) => item.selectionId),
    ).toContain(connection.selectionId);
  });

  it('stops owned vendor work when the public owner is revoked directly', async () => {
    const { coordinator, registry, store, provider } = await setup();
    const owner = coordinator.claimOwner();
    await coordinator.beginScope(scope(), owner);

    const testGate = deferred<void>();
    provider.state.testGate = testGate.promise;
    const testing = coordinator.testConnection(
      scope(),
      'test-db',
      'https://db.example.test',
      credentials(),
      owner,
    );
    await vi.waitFor(() => expect(provider.state.testCalls).toHaveLength(1));
    owner.revoke();
    await expect(testing).resolves.toBe(false);
    expect(provider.state.testCalls[0].signal.aborted).toBe(true);
    expect(coordinator.isOwnerCurrent(owner)).toBe(false);
    testGate.resolve();

    const nextOwner = coordinator.claimOwner();
    await coordinator.beginScope(scope(), nextOwner);
    const connectGate = deferred<BrowserProviderCandidate>();
    provider.state.testGate = undefined;
    provider.state.connectGate = connectGate.promise;
    const connecting = coordinator.connect(scope(), draft(), nextOwner);
    await vi.waitFor(() => expect(provider.state.connectCalls).toHaveLength(1));

    nextOwner.revoke();
    const lateDispose = vi.fn(async () => undefined);
    connectGate.resolve({
      executor: provider.executor,
      dispose: lateDispose,
    });
    await expect(connecting).resolves.toBeUndefined();
    await vi.waitFor(() => expect(lateDispose).toHaveBeenCalledOnce());

    expect(await store.list(scope())).toEqual([]);
    expect(registry.candidates(scope())).toEqual([]);
    expect(coordinator.activeConnections()).toEqual([]);
  });

  it('never cancels a current owner when a superseded owner is revoked directly', async () => {
    const { coordinator, provider } = await setup();
    const ownerA = coordinator.claimOwner();
    await coordinator.beginScope(scope(), ownerA);
    const ownerB = coordinator.claimOwner();
    await coordinator.beginScope(scope(), ownerB);

    const testGate = deferred<void>();
    provider.state.testGate = testGate.promise;
    const testingB = coordinator.testConnection(
      scope(),
      'test-db',
      'https://db.example.test',
      credentials(),
      ownerB,
    );
    await vi.waitFor(() => expect(provider.state.testCalls).toHaveLength(1));

    ownerA.revoke();
    testGate.resolve();
    await expect(testingB).resolves.toBe(true);
    expect(coordinator.isOwnerCurrent(ownerB)).toBe(true);
    expect(coordinator.message()).toBe('Connection test succeeded.');
  });

  it('does not republish a cancelled status after the begin-scope continuation', async () => {
    const noDiscovery = controlledBrowserProvider({ discovery: false });
    const { coordinator } = await setup(noDiscovery);
    const owner = coordinator.claimOwner();
    await coordinator.beginScope(scope(), owner);

    const discovering = coordinator.discover(
      scope(),
      'test-db',
      'https://db.example.test',
      credentials(),
      owner,
    );
    // cancel() runs synchronously before discover() resumes from beginScope;
    // the stale lease must not republish the unsupported status it would have
    // written before any operation even started.
    coordinator.cancel(owner);
    await expect(discovering).resolves.toBeUndefined();

    expect(coordinator.discoveryState()).toBe('idle');
    expect(coordinator.discovery()).toBeUndefined();
    expect(coordinator.message()).toBeUndefined();
    expect(coordinator.error()).toBeUndefined();
    expect(noDiscovery.state.discoverCalls).toHaveLength(0);
  });

  it('keeps a published discovery list while fencing a fresh discover in the pre-operation await gap', async () => {
    const { coordinator, provider } = await setup();
    const owner = coordinator.claimOwner();
    const published = expectDefined(
      await coordinator.discover(
        scope(),
        'test-db',
        'https://db.example.test',
        credentials(),
        owner,
      ),
      'published discovery',
    );
    expect(coordinator.discoveryState()).toBe('ready');
    expect(provider.state.discoverCalls).toHaveLength(1);

    // The dialog starts a fresh discovery, then edits the form synchronously,
    // before the coordinator resumes from beginScope and registers an
    // operation for the superseded form revision.
    const stale = coordinator.discover(
      scope(),
      'test-db',
      'https://db.example.test',
      credentials(),
      owner,
    );
    coordinator.cancelPending(owner);
    await expect(stale).resolves.toBeUndefined();

    expect(provider.state.discoverCalls).toHaveLength(1);
    expect(coordinator.discoveryState()).toBe('ready');
    expect(coordinator.discovery()).toEqual(published);
    expect(coordinator.discovery()?.[1]?.schema.tables).toEqual([
      { name: 'orders', fields: ['id', 'product_id', 'quantity'] },
    ]);
    expect(coordinator.message()).toBeUndefined();
    expect(coordinator.error()).toBeUndefined();
    expect(coordinator.isOwnerCurrent(owner)).toBe(true);

    // An operation started from the settled form gets a fresh lease.
    expect(
      await coordinator.discover(
        scope(),
        'test-db',
        'https://db.example.test',
        credentials(),
        owner,
      ),
    ).toEqual(published);
    expect(provider.state.discoverCalls).toHaveLength(2);
  });

  it('never starts, saves or publishes a connect fenced in the pre-operation await gap', async () => {
    const { coordinator, registry, store, provider } = await setup();
    const owner = coordinator.claimOwner();
    const published = expectDefined(
      await coordinator.discover(
        scope(),
        'test-db',
        'https://db.example.test',
        credentials(),
        owner,
      ),
      'published discovery',
    );

    // The edit supersedes the form revision before connect registers its
    // operation, so no vendor call, save or activation may happen.
    const stale = coordinator.connect(scope(), draft(), owner);
    coordinator.cancelPending(owner);
    await expect(stale).resolves.toBeUndefined();

    expect(provider.state.testCalls).toHaveLength(0);
    expect(provider.state.connectCalls).toHaveLength(0);
    expect(await store.list(scope())).toEqual([]);
    expect(registry.candidates(scope())).toEqual([]);
    expect(coordinator.connectedProfileIds().size).toBe(0);
    expect(coordinator.discoveryState()).toBe('ready');
    expect(coordinator.discovery()).toEqual(published);

    // The settled form's later connect still commits normally.
    const connection = expectDefined(
      await coordinator.connect(scope(), draft(), owner),
      'fresh connection',
    );
    expect(provider.state.testCalls).toHaveLength(1);
    expect(provider.state.connectCalls).toHaveLength(1);
    expect(await store.list(scope())).toHaveLength(1);
    expect(registry.resolve(connection.selectionId, scope())?.profile.id).toBe(
      connection.profile.id,
    );
  });

  it('settles the profiles spinner when a form edit advances the generation mid-load', async () => {
    const { coordinator, store } = await setup();
    const owner = coordinator.claimOwner();
    const listGate = deferred<readonly StoredBrowserProviderProfile[]>();
    const list = vi.spyOn(store, 'list').mockImplementationOnce(() => listGate.promise);
    const loading = coordinator.loadProfiles(scope(), owner);
    await vi.waitFor(() => expect(list).toHaveBeenCalledOnce());
    expect(coordinator.profilesLoading()).toBe(true);

    coordinator.cancelPending(owner);
    listGate.resolve([]);
    await loading;
    expect(coordinator.profilesLoading()).toBe(false);
    expect(coordinator.profiles()).toEqual([]);
    list.mockRestore();
  });

  it('does not let a superseded owner cancel pending work or close an accepted runtime', async () => {
    const { coordinator, registry, store, provider } = await setup();
    const owner = coordinator.claimOwner();
    const accepted = expectDefined(
      await coordinator.connect(scope(), draft(), owner),
      'accepted connection',
    );
    const nextOwner = coordinator.claimOwner();
    const baseline = provider.state.testCalls.length;
    const testGate = deferred<void>();
    provider.state.testGate = testGate.promise;
    const testing = coordinator.testConnection(
      scope(),
      'test-db',
      'https://db.example.test',
      credentials(),
      nextOwner,
    );
    await vi.waitFor(() =>
      expect(provider.state.testCalls).toHaveLength(baseline + 1),
    );

    coordinator.cancelPending(owner);
    testGate.resolve();
    await expect(testing).resolves.toBe(true);
    expect(coordinator.message()).toBe('Connection test succeeded.');
    expect(registry.resolve(accepted.selectionId, scope())?.profile.id).toBe(
      accepted.profile.id,
    );
    expect(
      coordinator.activeConnections().map((item) => item.selectionId),
    ).toContain(accepted.selectionId);
    expect(await store.list(scope())).toHaveLength(1);
  });

  it('clears old principal credentials on logout without a query page and never resets a matching principal', async () => {
    const { coordinator, registry, provider, auth } = await setup();
    const connection = expectDefined(
      await coordinator.connect(scope(), draft()),
      'connection',
    );
    auth.next({ status: 'authenticated', user: { uid: 'alice' } });
    await Promise.resolve();
    expect(coordinator.scope()?.principal).toBe('alice');
    expect(registry.resolve(connection.selectionId, scope())).toBeDefined();

    auth.next({ status: 'notAuthenticated' });
    await vi.waitFor(() => expect(coordinator.scope()).toBeUndefined());
    expect(registry.candidates(scope())).toEqual([]);
    expect(coordinator.activeConnections()).toEqual([]);
    expect(provider.state.executorDisposals).toBeGreaterThan(0);
  });

  describe('configured metadata provider', () => {
    const metadata = Object.freeze({
      kind: 'postgrest-known-relation' as const,
      identity: Object.freeze({
        column: 'id',
        unique: true as const,
        nonNull: true as const,
        source: 'user-guarantee' as const,
      }),
    });

    const configuredDraft = (
      overrides: Partial<BrowserProviderConnectDraft> = {},
    ): BrowserProviderConnectDraft =>
      draft({
        providerId: 'supabase',
        endpoint: 'https://project.supabase.co/rest/v1',
        resource: 'orders',
        schema: { tables: [{ name: 'orders', fields: ['id', 'title'] }] },
        configuredMetadata: metadata,
        ...overrides,
      });

    const configuredProvider = () =>
      controlledBrowserProvider({
        id: 'supabase',
        configuredMetadata: 'postgrest-known-relation',
      });

    it('threads the contract through Test, Connect, save and reopen without storing credentials', async () => {
      const provider = configuredProvider();
      const { coordinator, store } = await setup(provider, [provider.factory]);
      const tested = await coordinator.testConnection(
        scope(),
        'supabase',
        'https://project.supabase.co/rest/v1',
        credentials(),
        undefined,
        {
          resource: 'orders',
          schema: { tables: [{ name: 'orders', fields: ['id', 'title'] }] },
          configuredMetadata: metadata,
        },
      );
      expect(tested).toBe(true);
      expect(provider.state.testCalls[0]).toMatchObject({
        resource: 'orders',
        schema: { tables: [{ name: 'orders', fields: ['id', 'title'] }] },
        configuredMetadata: metadata,
      });

      const testCallsBeforeConnect = provider.state.testCalls.length;
      const connection = expectDefined(
        await coordinator.connect(scope(), configuredDraft()),
        'connection',
      );
      // A normal configured Connect does not repeat the factory Test: its
      // factory.connect performs the one validated bounded access read.
      expect(provider.state.testCalls).toHaveLength(testCallsBeforeConnect);
      expect(provider.state.connectCalls).toHaveLength(1);
      expect(provider.state.connectCalls.at(-1)).toMatchObject({
        resource: 'orders',
        configuredMetadata: metadata,
      });
      expect(connection.profile.configuredMetadata).toEqual(metadata);
      const saved = await store.read(scope(), connection.profile.id);
      expect(saved.profile.configuredMetadata).toEqual(metadata);
      expect(JSON.stringify(saved)).not.toContain('session-secret-value');

      provider.state.testCalls.length = 0;
      provider.state.connectCalls.length = 0;
      const reopened = expectDefined(
        await coordinator.reopen(scope(), saved, credentials()),
        'reopened connection',
      );
      expect(reopened.profile.id).toBe(saved.profile.id);
      expect(reopened.profile.createdAt).toBe(saved.profile.createdAt);
      expect(reopened.revision).toBe(saved.revision + 1);
      expect(provider.state.testCalls).toHaveLength(0);
      expect(provider.state.connectCalls).toHaveLength(1);
      expect(provider.state.connectCalls[0]).toMatchObject({
        resource: 'orders',
        configuredMetadata: metadata,
      });
    });

    it('lets the configured Connect read fail without a preliminary probe, saved profile or runtime', async () => {
      const provider = configuredProvider();
      const { coordinator, store } = await setup(provider, [provider.factory]);
      provider.state.connectFailure = new BrowserProviderFailure(
        'invalid',
        'The configured table does not expose the “title” column.',
      );

      expect(
        await coordinator.connect(scope(), configuredDraft()),
      ).toBeUndefined();
      expect(provider.state.testCalls).toHaveLength(0);
      expect(provider.state.connectCalls).toHaveLength(1);
      expect(coordinator.error()).toContain('“title”');
      expect(coordinator.activeConnections()).toEqual([]);
      expect(await store.list(scope())).toEqual([]);
    });

    it('refuses a qualified configured table in Test and Connect before any provider call', async () => {
      const provider = configuredProvider();
      const { coordinator, store } = await setup(provider, [provider.factory]);
      for (const schema of [
        { tables: [{ name: 'orders', schema: 'private', fields: ['id', 'title'] }] },
        { tables: [{ name: 'orders', database: 'analytics', fields: ['id', 'title'] }] },
      ]) {
        expect(
          await coordinator.testConnection(
            scope(),
            'supabase',
            'https://project.supabase.co/rest/v1',
            credentials(),
            undefined,
            { resource: 'orders', schema, configuredMetadata: metadata },
          ),
        ).toBe(false);
        expect(
          await coordinator.connect(scope(), configuredDraft({ schema })),
        ).toBeUndefined();
      }
      expect(coordinator.error()).toMatch(
        /default profile|schema or database|qualifier/iu,
      );
      expect(provider.state.testCalls).toHaveLength(0);
      expect(provider.state.connectCalls).toHaveLength(0);
      expect(await store.list(scope())).toEqual([]);
    });

    it('refuses a configured Test or Connect without the contract before any provider call', async () => {
      const provider = configuredProvider();
      const { coordinator, store } = await setup(provider, [provider.factory]);

      expect(
        await coordinator.testConnection(
          scope(),
          'supabase',
          'https://project.supabase.co/rest/v1',
          credentials(),
        ),
      ).toBe(false);
      expect(coordinator.error()).toMatch(/known table|guarantee/iu);
      expect(provider.state.testCalls).toHaveLength(0);

      expect(
        await coordinator.connect(
          scope(),
          configuredDraft({ configuredMetadata: undefined }),
        ),
      ).toBeUndefined();
      expect(coordinator.error()).toMatch(/known table|guarantee/iu);
      expect(provider.state.testCalls).toHaveLength(0);
      expect(provider.state.connectCalls).toHaveLength(0);
      expect(await store.list(scope())).toEqual([]);
    });

    it('refuses a stray configured contract for a metadata-discovering provider', async () => {
      const { coordinator, provider } = await setup();
      expect(
        await coordinator.testConnection(
          scope(),
          'test-db',
          'https://db.example.test',
          credentials(),
          undefined,
          {
            resource: 'products',
            schema: { tables: [{ name: 'products', fields: ['id', 'name'] }] },
            configuredMetadata: metadata,
          },
        ),
      ).toBe(false);
      expect(coordinator.error()).toMatch(/not supported by this browser provider/iu);
      expect(provider.state.testCalls).toHaveLength(0);
    });
  });
});
