import 'fake-indexeddb/auto';
import { CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ModalController } from '@ionic/angular';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BROWSER_PROVIDER_FACTORIES,
} from './browser-provider-catalog';
import { BrowserProviderConnectionCoordinator } from './browser-provider-connection.service';
import { BrowserProviderConnectionDialogComponent } from './browser-provider-connection-dialog.component';
import { BrowserProviderFailure } from './browser-provider-factory';
import type {
  BrowserProviderCandidate,
  BrowserProviderDiscoveredResource,
} from './browser-provider-factory';
import type { BrowserProviderScope } from './browser-provider-profile';
import { normalizeBrowserProviderProfile } from './browser-provider-profile';
import { DeviceBrowserProviderProfiles } from './browser-provider-profiles';
import {
  controlledBrowserProvider,
  controlledDiscoveredResources,
  deferred,
  type ControlledBrowserProvider,
} from './browser-provider-factory.spec-helper';
import { provideMockErrorLogger } from '../testing/error-logger.spec-helper';

const PROFILE_DATABASE = 'datatug-browser-provider-profiles';

const scope = (
  overrides: Partial<BrowserProviderScope> = {},
): BrowserProviderScope => ({
  principal: 'alice',
  projectRef: { storeId: 'github.com', projectId: 'acme/datatug' },
  environment: 'dev',
  ...overrides,
});

const deleteProfilesDatabase = (): Promise<void> =>
  new Promise((resolve) => {
    const request = indexedDB.deleteDatabase(PROFILE_DATABASE);
    request.onsuccess = () => resolve();
    request.onerror = () => resolve();
    request.onblocked = () => resolve();
  });

describe('BrowserProviderConnectionDialogComponent', () => {
  let fixture: ComponentFixture<BrowserProviderConnectionDialogComponent>;
  let component: BrowserProviderConnectionDialogComponent;
  let provider: ControlledBrowserProvider;
  let dismiss: ReturnType<typeof vi.fn>;

  const create = async (
    factories = [provider.factory],
    scopes: {
      entered?: BrowserProviderScope;
      input?: BrowserProviderScope;
    } = {},
  ) => {
    await TestBed.configureTestingModule({
      imports: [BrowserProviderConnectionDialogComponent],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
      providers: [
        provideMockErrorLogger(),
        { provide: BROWSER_PROVIDER_FACTORIES, useValue: factories },
        { provide: ModalController, useValue: { dismiss } },
      ],
    })
      .overrideComponent(BrowserProviderConnectionDialogComponent, {
        set: { imports: [], schemas: [CUSTOM_ELEMENTS_SCHEMA] },
      })
      .compileComponents();
    // The page enters the scope before presenting the dialog; a dialog opened
    // for a stale scope deliberately does not load profiles.
    await TestBed.inject(BrowserProviderConnectionCoordinator).beginScope(
      scopes.entered ?? scope(),
    );
    fixture = TestBed.createComponent(BrowserProviderConnectionDialogComponent);
    component = fixture.componentInstance;
    fixture.componentRef.setInput('scope', scopes.input ?? scope());
    fixture.detectChanges();
    await vi.waitFor(() => expect(component.profilesLoading()).toBe(false));
    fixture.detectChanges();
    return fixture;
  };

  const text = (): string =>
    (fixture.nativeElement as HTMLElement).textContent ?? '';

  const byTestId = (id: string): string =>
    (fixture.nativeElement as HTMLElement)
      .querySelector(`[data-testid="${id}"]`)
      ?.textContent?.trim() ?? '';

  const enterCredentials = (username = 'alice', password = 'session-secret') => {
    component.credentialChanged('username', username);
    component.credentialChanged('password', password);
  };

  const chooseAndFill = async () => {
    enterForm(component);
    fixture.detectChanges();
  };

  const enterForm = (target: BrowserProviderConnectionDialogComponent) => {
    const entry = target.entries[0];
    target.chooseProvider(entry);
    target.endpointChanged('https://db.example.test');
    target.credentialChanged('username', 'alice');
    target.credentialChanged('password', 'session-secret');
  };

  const mountDialog = async (
    scopeValue: BrowserProviderScope = scope(),
    modalId?: string,
  ): Promise<ComponentFixture<BrowserProviderConnectionDialogComponent>> => {
    const created = TestBed.createComponent(
      BrowserProviderConnectionDialogComponent,
    );
    created.componentRef.setInput('scope', scopeValue);
    if (modalId) created.componentRef.setInput('modalId', modalId);
    created.detectChanges();
    await vi.waitFor(() =>
      expect(created.componentInstance.profilesLoading()).toBe(false),
    );
    created.detectChanges();
    return created;
  };

  beforeEach(async () => {
    await deleteProfilesDatabase();
    provider = controlledBrowserProvider();
    dismiss = vi.fn(() => Promise.resolve(true));
  });

  it('shows a designed state when no provider is installed', async () => {
    await create([]);
    expect(
      (fixture.nativeElement as HTMLElement).querySelector(
        '[data-testid="browser-provider-none"]',
      ),
    ).not.toBeNull();
    expect(component.entries).toEqual([]);
  });

  it('does not reload or reset the coordinator for a scope the page already superseded', async () => {
    await create([provider.factory], {
      entered: scope({ principal: 'bob' }),
      input: scope(),
    });

    expect(coordinator().scope()?.principal).toBe('bob');
    expect(component.profilesLoading()).toBe(false);
    expect(coordinator().profiles()).toEqual([]);
    expect(coordinator().profilesError()).toBeUndefined();
  });

  it('tests, discovers, selects fields and connects with only non-secret profile data saved', async () => {
    await create();
    await chooseAndFill();
    expect(component.selectedProvider()?.id).toBe('test-db');

    await component.test();
    fixture.detectChanges();
    expect(component.tested()).toBe(true);
    expect(text()).toContain('Connection test succeeded');

    await component.discover();
    fixture.detectChanges();
    expect(component.discoveryState()).toBe('ready');
    expect(component.resource()).toBe('products');
    expect(component.discoveredTables()).toHaveLength(1);
    component.selectFields(0, ['id', 'name']);
    fixture.detectChanges();

    await component.connect();
    expect(dismiss).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Test Database · products' }),
      'confirm',
      undefined,
    );
    const store = TestBed.inject(DeviceBrowserProviderProfiles);
    const saved = await store.list(scope());
    expect(saved).toHaveLength(1);
    expect(JSON.stringify(saved[0])).not.toContain('session-secret');
    expect(JSON.stringify(saved[0])).not.toContain('alice');
    expect(provider.state.testCalls.at(-1)?.credentials).toEqual({
      username: 'alice',
      password: 'session-secret',
    });
    expect(coordinator().connectedProfileIds().has(saved[0].profile.id)).toBe(true);
  });

  it('shows an actionable redacted message for bad credentials', async () => {
    await create();
    await chooseAndFill();
    provider.state.testFailure = new BrowserProviderFailure(
      'auth',
      'The username or password was rejected.',
    );
    await component.test();
    fixture.detectChanges();
    expect(component.tested()).toBe(false);
    expect(text()).toContain('The username or password was rejected.');

    provider.state.testFailure = new Error(
      '401: Bearer raw-token password=session-secret',
    );
    await component.test();
    fixture.detectChanges();
    expect(text()).toContain('The connection test failed');
    expect(text()).not.toContain('Bearer');
    expect(text()).not.toContain('session-secret');
  });

  it('does not present unavailable discovery as an empty database', async () => {
    const manual = controlledBrowserProvider({ discovery: false });
    provider = manual;
    await create([manual.factory]);
    await chooseAndFill();
    await component.test();
    await component.discover();
    fixture.detectChanges();
    expect(component.discoveryState()).toBe('unsupported');
    expect(text()).toContain('cannot list databases');
    expect(text()).not.toContain('No databases were found');
    expect(byTestId('browser-provider-manual')).toContain(
      'Or enter the details yourself',
    );
  });

  it('reports a genuinely empty discovery result distinctly', async () => {
    const empty = controlledBrowserProvider({ resources: [] });
    provider = empty;
    await create([empty.factory]);
    await chooseAndFill();
    await component.test();
    await component.discover();
    fixture.detectChanges();
    expect(component.discoveryState()).toBe('ready');
    expect(text()).toContain('No databases were found');
    expect(text()).not.toContain('cannot list databases');
  });

  it('reopens a saved profile without credentials, restores its settings and re-tests', async () => {
    await create();
    await chooseAndFill();
    await component.test();
    await component.discover();
    await component.connect();
    const saved = coordinator().profiles()[0];
    expect(saved).toBeDefined();

    component.backToSources();
    expect(component.credentialPresence()).toEqual({});
    component.openSaved(saved);
    expect(component.endpoint()).toBe('https://db.example.test/');
    expect(component.resource()).toBe('products');
    expect(component.manualTables()).toEqual([
      { name: 'products', fields: 'id, name, price' },
    ]);
    expect(component.credentialPresence()).toEqual({});
    expect(component.tested()).toBe(false);

    enterCredentials('bob', 'second-secret');
    await component.test();
    expect(component.tested()).toBe(true);
    await component.connect();
    expect(provider.state.testCalls).toHaveLength(4);
    expect(provider.state.testCalls.at(-1)?.credentials).toEqual({
      username: 'bob',
      password: 'second-secret',
    });
    expect(dismiss).toHaveBeenLastCalledWith(
      expect.objectContaining({ profile: expect.objectContaining({ id: saved.profile.id }) }),
      'confirm',
      undefined,
    );
  });

  it('cancels without saving, clears the session credentials and leaves the draft alone', async () => {
    await create();
    await chooseAndFill();
    component.cancel();
    expect(dismiss).toHaveBeenCalledWith(undefined, 'cancel', undefined);
    expect(component.credentialPresence()).toEqual({});
    expect(provider.state.testCalls).toHaveLength(0);
    expect(provider.state.connectCalls).toHaveLength(0);
    const store = TestBed.inject(DeviceBrowserProviderProfiles);
    expect(await store.list(scope())).toEqual([]);
  });

  it('invalidates a passed test when the endpoint or a credential changes', async () => {
    await create();
    await chooseAndFill();
    await component.test();
    expect(component.tested()).toBe(true);
    component.endpointChanged('https://other.example.test');
    expect(component.tested()).toBe(false);
    await component.test();
    expect(component.tested()).toBe(true);
    component.credentialChanged('password', 'changed');
    expect(component.tested()).toBe(false);
  });

  it('requires a second action before deleting a saved profile', async () => {
    await create();
    await chooseAndFill();
    await component.test();
    await component.discover();
    await component.connect();
    const saved = coordinator().profiles()[0];
    component.backToSources();
    expect(component.profiles().map((item) => item.profile.id)).toContain(
      saved.profile.id,
    );
    component.armDelete(saved.profile.id);
    expect(component.deleteCandidate()).toBe(saved.profile.id);
    expect(coordinator().profiles()).toHaveLength(1);
    const remove = vi
      .spyOn(coordinator(), 'removeProfile')
      .mockResolvedValue(undefined);
    await component.confirmDelete(saved);
    expect(remove).toHaveBeenCalledWith(
      scope(),
      saved,
      expect.objectContaining({ token: expect.any(String) }),
    );
    expect(component.deleteCandidate()).toBeUndefined();
    component.armDelete(saved.profile.id);
    component.armDelete(saved.profile.id);
    expect(component.deleteCandidate()).toBeUndefined();
  });

  it('lets a newer dialog supersede an older one in the same scope and finish its own work', async () => {
    await create();
    fixture.componentRef.setInput('modalId', 'modal-a');
    enterForm(component);
    fixture.detectChanges();

    const testGate = deferred<void>();
    provider.state.testGate = testGate.promise;
    const testingA = component.test();
    await vi.waitFor(() => expect(provider.state.testCalls).toHaveLength(1));

    const secondFixture = await mountDialog(scope(), 'modal-b');
    const second = secondFixture.componentInstance;
    enterForm(second);
    secondFixture.detectChanges();

    provider.state.testGate = undefined;
    await second.test();
    expect(second.tested()).toBe(true);

    testGate.resolve();
    await testingA;
    expect(component.tested()).toBe(false);
    expect(second.tested()).toBe(true);
    expect(component.credentialPresence()).not.toEqual({});
  });

  it('survives an older dialog being destroyed after a newer one starts in another scope', async () => {
    await create();
    enterForm(component);
    fixture.detectChanges();
    const testGate = deferred<void>();
    provider.state.testGate = testGate.promise;
    const testingA = component.test();
    await vi.waitFor(() => expect(provider.state.testCalls).toHaveLength(1));

    const otherScope = scope({ environment: 'prod' });
    const secondFixture = await mountDialog(otherScope, 'modal-b');
    const second = secondFixture.componentInstance;
    enterForm(second);
    secondFixture.detectChanges();
    provider.state.testGate = undefined;
    await second.test();
    expect(second.tested()).toBe(true);

    fixture.destroy();
    testGate.resolve();
    await testingA;
    expect(component.tested()).toBe(false);
    expect(second.tested()).toBe(true);
    expect(coordinator().isScopeCurrent(otherScope)).toBe(true);
  });

  it('does not dismiss a newer dialog or leave an unaccepted runtime after a stale connect', async () => {
    await create();
    fixture.componentRef.setInput('modalId', 'modal-a');
    enterForm(component);
    component.resourceChanged('products');
    component.manualTableName(0, 'products');
    component.manualTableFields(0, 'id');
    fixture.detectChanges();

    const store = TestBed.inject(DeviceBrowserProviderProfiles);
    const saveGate = deferred<{
      readonly profile: ReturnType<typeof normalizeBrowserProviderProfile>;
      readonly revision: number;
    }>();
    const save = vi.spyOn(store, 'save').mockImplementationOnce(() => saveGate.promise);
    const connectingA = component.connect();
    await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());

    const secondFixture = await mountDialog(scope(), 'modal-b');
    const second = secondFixture.componentInstance;
    enterForm(second);
    secondFixture.detectChanges();

    const profile = normalizeBrowserProviderProfile({
      id: 'browser-provider-99999999-9999-9999-9999-999999999999',
      providerId: 'test-db',
      endpoint: 'https://db.example.test',
      resource: 'products',
      schema: { tables: [{ name: 'products', fields: ['id'] }] },
    });
    saveGate.resolve({ profile, revision: 1 });
    await connectingA;

    expect(dismiss).not.toHaveBeenCalled();
    expect(second.tested()).toBe(false);
    expect(coordinator().activeConnections()).toEqual([]);
    expect(provider.state.candidateDisposals).toBeGreaterThan(0);
    expect(secondFixture.componentInstance).toBe(second);
    save.mockRestore();
  });

  it('keeps a successful connection only when the dialog still owns the form revision', async () => {
    await create();
    fixture.componentRef.setInput('modalId', 'modal-a');
    enterForm(component);
    component.resourceChanged('products');
    component.manualTableName(0, 'products');
    component.manualTableFields(0, 'id');
    fixture.detectChanges();

    const store = TestBed.inject(DeviceBrowserProviderProfiles);
    const saveGate = deferred<{
      readonly profile: ReturnType<typeof normalizeBrowserProviderProfile>;
      readonly revision: number;
    }>();
    const save = vi.spyOn(store, 'save').mockImplementationOnce(() => saveGate.promise);
    const connecting = component.connect();
    await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());

    // Editing the form after the save started makes this success unaccepted.
    component.resourceChanged('archive');
    const profile = normalizeBrowserProviderProfile({
      id: 'browser-provider-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      providerId: 'test-db',
      endpoint: 'https://db.example.test',
      resource: 'products',
      schema: { tables: [{ name: 'products', fields: ['id'] }] },
    });
    saveGate.resolve({ profile, revision: 1 });
    await connecting;

    expect(dismiss).not.toHaveBeenCalled();
    expect(coordinator().activeConnections()).toEqual([]);
    expect(provider.state.candidateDisposals).toBeGreaterThan(0);
    save.mockRestore();
  });

  it('does not accept a delayed test or discovery result after the form changed', async () => {
    await create();
    const testGate = deferred<void>();
    provider.state.testGate = testGate.promise;
    await chooseAndFill();
    const testing = component.test();
    await vi.waitFor(() => expect(provider.state.testCalls).toHaveLength(1));
    component.resourceChanged('orders');
    testGate.resolve();
    await testing;
    expect(component.tested()).toBe(false);
    expect(component.discoveredTables()).toEqual([]);

    provider.state.testGate = undefined;
    await component.test();
    expect(component.tested()).toBe(true);
    const discoverGate = deferred<readonly never[]>();
    provider.state.discoverGate = discoverGate.promise;
    const discovering = component.discover();
    await vi.waitFor(() => expect(provider.state.discoverCalls).toHaveLength(1));
    component.resourceChanged('archive');
    discoverGate.resolve([]);
    await discovering;
    expect(component.resource()).toBe('archive');
    expect(component.discoveredTables()).toEqual([]);
  });

  it('keeps the manual schema and controls when an edit cancels pending discovery', async () => {
    await create();
    await chooseAndFill();
    await component.test();
    const owner = component['dialogOwner'];
    if (!owner) throw new Error('Expected the dialog to own a lifetime.');

    component.resourceChanged('orders');
    component.manualTableName(0, 'orders');
    component.manualTableFields(0, 'id, total');
    fixture.detectChanges();
    expect(component.schema()).toEqual({
      tables: [{ name: 'orders', fields: ['id', 'total'] }],
    });

    const discoverGate = deferred<readonly BrowserProviderDiscoveredResource[]>();
    provider.state.discoverGate = discoverGate.promise;
    const discovering = component.discover();
    await vi.waitFor(() => expect(provider.state.discoverCalls).toHaveLength(1));

    component.resourceChanged('archive');
    expect(coordinator().isOwnerCurrent(owner)).toBe(true);
    component.manualTableName(0, 'archive');
    component.manualTableFields(0, 'id');
    discoverGate.resolve(controlledDiscoveredResources);
    await discovering;
    fixture.detectChanges();

    // The stale list never publishes, so the effective schema stays manual and
    // its controls remain usable instead of silently disappearing.
    expect(component.discovery()).toBeUndefined();
    expect(component.discoveryState()).toBe('idle');
    expect(component.schema()).toEqual({
      tables: [{ name: 'archive', fields: ['id'] }],
    });
    expect(byTestId('browser-provider-manual')).toContain(
      'Or enter the details yourself',
    );

    // A later discovery started from the settled form still works.
    provider.state.discoverGate = undefined;
    await component.discover();
    fixture.detectChanges();
    expect(component.discoveryState()).toBe('ready');
    expect(component.resource()).toBe('products');
    expect(component.schema()).toEqual({
      tables: [{ name: 'products', fields: ['id', 'name', 'price'] }],
    });
  });

  it('fences a fresh discovery started before a same-task edit and keeps the published list usable', async () => {
    await create();
    await chooseAndFill();
    await component.test();
    await component.discover();
    fixture.detectChanges();
    expect(component.discoveryState()).toBe('ready');
    const published = component.discovery();
    const discoverCalls = provider.state.discoverCalls.length;

    // A fresh discovery is requested, then the user changes the selection in
    // the same task, before the coordinator resumes from its begin-scope await.
    provider.state.resources = [
      {
        resource: 'archive',
        label: 'Archive',
        schema: { tables: [{ name: 'archive', fields: ['id'] }] },
      },
    ];
    const discovering = component.discover();
    component.selectDiscoveredResource('orders');
    await discovering;
    fixture.detectChanges();

    expect(component.discoveryState()).toBe('ready');
    expect(component.discovery()).toEqual(published);
    expect(provider.state.discoverCalls).toHaveLength(discoverCalls);
    expect(component.resource()).toBe('orders');
    expect(component.schema()).toEqual({
      tables: [{ name: 'orders', fields: ['id', 'product_id', 'quantity'] }],
    });
    expect(component.discoveredTables()).toEqual([
      {
        name: 'orders',
        available: ['id', 'product_id', 'quantity'],
        fields: ['id', 'product_id', 'quantity'],
        enabled: true,
      },
    ]);

    // A later discovery from the settled form still publishes and selects.
    provider.state.resources = controlledDiscoveredResources;
    await component.discover();
    fixture.detectChanges();
    expect(component.discoveryState()).toBe('ready');
    expect(component.discovery()).toEqual(controlledDiscoveredResources);
    expect(component.resource()).toBe('products');
    expect(provider.state.discoverCalls).toHaveLength(discoverCalls + 1);
  });

  it('ends its owner and form epoch synchronously before the cancel dismissal', async () => {
    await create();
    await chooseAndFill();
    await component.test();
    const owner = component['dialogOwner'];
    if (!owner) throw new Error('Expected the dialog to own a lifetime.');

    const discoverGate = deferred<readonly BrowserProviderDiscoveredResource[]>();
    provider.state.discoverGate = discoverGate.promise;
    const discovering = component.discover();
    await vi.waitFor(() => expect(provider.state.discoverCalls).toHaveLength(1));

    component.cancel();
    expect(dismiss).toHaveBeenCalledWith(undefined, 'cancel', undefined);
    expect(component['dialogOwner']).toBeUndefined();
    expect(coordinator().isOwnerCurrent(owner)).toBe(false);
    expect(provider.state.discoverCalls[0].signal.aborted).toBe(true);

    discoverGate.resolve(controlledDiscoveredResources);
    await discovering;
    fixture.detectChanges();
    expect(component.discovery()).toBeUndefined();
    expect(component.discoveryState()).toBe('idle');
    expect(component.discoveredTables()).toEqual([]);
    expect(component.credentialPresence()).toEqual({});
  });

  it('cannot register a delayed connect after the terminal cancel', async () => {
    await create();
    await chooseAndFill();
    await component.test();
    component.resourceChanged('products');
    component.manualTableName(0, 'products');
    component.manualTableFields(0, 'id, name');
    fixture.detectChanges();

    const connectGate = deferred<BrowserProviderCandidate>();
    provider.state.connectGate = connectGate.promise;
    const connecting = component.connect();
    await vi.waitFor(() => expect(provider.state.connectCalls).toHaveLength(1));

    component.cancel();
    const lateDispose = vi.fn(async () => undefined);
    connectGate.resolve({
      executor: provider.executor,
      dispose: lateDispose,
    });
    await connecting;
    await vi.waitFor(() => expect(lateDispose).toHaveBeenCalledOnce());

    const store = TestBed.inject(DeviceBrowserProviderProfiles);
    expect(await store.list(scope())).toEqual([]);
    expect(coordinator().activeConnections()).toEqual([]);
    expect(coordinator().connectedProfileIds().size).toBe(0);
  });

  it('keeps an accepted runtime after the completed dialog is destroyed', async () => {
    await create();
    await chooseAndFill();
    await component.test();
    await component.discover();
    await component.connect();
    const selectionId = coordinator().activeConnections()[0]?.selectionId;
    expect(selectionId).toBeDefined();

    fixture.destroy();

    expect(
      coordinator()
        .activeConnections()
        .map((item) => item.selectionId),
    ).toContain(selectionId);
    expect(coordinator().resolveConnection(selectionId as string)).toBeDefined();
  });

  it('targets only its own modal identity when cancelling beside a newer dialog', async () => {
    await create();
    fixture.componentRef.setInput('modalId', 'modal-a');
    enterForm(component);
    fixture.detectChanges();
    const secondFixture = await mountDialog(scope(), 'modal-b');
    const second = secondFixture.componentInstance;
    enterForm(second);
    secondFixture.detectChanges();

    component.cancel();
    expect(dismiss).toHaveBeenCalledWith(undefined, 'cancel', 'modal-a');
    expect(dismiss).not.toHaveBeenCalledWith(undefined, 'cancel', 'modal-b');
    expect(second.credentialPresence()).not.toEqual({});
    second.cancel();
    expect(dismiss).toHaveBeenCalledWith(undefined, 'cancel', 'modal-b');
  });

  it('does not clear a newer form when a delayed delete resolves after the form changed', async () => {
    await create();
    await chooseAndFill();
    await component.test();
    await component.discover();
    await component.connect();
    const saved = coordinator().profiles()[0];
    component.backToSources();
    component.armDelete(saved.profile.id);
    const removal = deferred<void>();
    const remove = vi
      .spyOn(coordinator(), 'removeProfile')
      .mockImplementationOnce(() => removal.promise);
    const confirming = component.confirmDelete(saved);
    await vi.waitFor(() => expect(remove).toHaveBeenCalledOnce());
    component.manualTableName(0, 'another');
    removal.resolve();
    await confirming;
    expect(component.deleteCandidate()).toBe(saved.profile.id);
  });

  it('removes credentials from the component when it is destroyed', async () => {
    await create();
    await chooseAndFill();
    expect(component.credentialPresence()).not.toEqual({});
    fixture.destroy();
    expect(component.credentialPresence()).toEqual({});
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

    const configured = () =>
      controlledBrowserProvider({
        id: 'supabase',
        configuredMetadata: 'postgrest-known-relation',
      });

    const chooseConfigured = (target: BrowserProviderConnectionDialogComponent) => {
      target.chooseProvider(target.entries[0]);
      target.endpointChanged('https://project.supabase.co/rest/v1');
      target.resourceChanged('orders');
      target.manualTableFields(0, 'id, title');
      target.identityColumnChanged('id');
      target.credentialChanged('username', 'alice');
      target.credentialChanged('password', 'session-secret');
    };

    it('requires a known table, an identity selected from the columns and the owner guarantee', async () => {
      provider = configured();
      await create([provider.factory]);
      chooseConfigured(component);
      fixture.detectChanges();

      expect(component.configuredProvider()).toBe(true);
      expect(component.canTest()).toBe(false);
      expect(component.configuredMetadata()).toBeUndefined();
      expect(byTestId('browser-provider-test-success')).toBe('');
      // No discovery action and no extra-table control in configured mode.
      expect(
        (fixture.nativeElement as HTMLElement).querySelector(
          '[data-testid="browser-provider-discover"]',
        ),
      ).toBeNull();
      expect(text()).not.toContain('Add another');

      component.identityGuaranteeChanged(true);
      fixture.detectChanges();
      expect(component.configuredMetadata()).toEqual(metadata);
      expect(component.canTest()).toBe(true);

      await component.test();
      expect(component.tested()).toBe(true);
      expect(provider.state.testCalls[0]).toMatchObject({
        resource: 'orders',
        schema: { tables: [{ name: 'orders', fields: ['id', 'title'] }] },
        configuredMetadata: metadata,
      });
    });

    it('invalidates the guarantee and Test on endpoint, relation, identity and column edits', async () => {
      provider = configured();
      await create([provider.factory]);
      chooseConfigured(component);
      component.identityGuaranteeChanged(true);
      await component.test();
      expect(component.tested()).toBe(true);

      component.endpointChanged('https://other.supabase.co/rest/v1');
      expect(component.tested()).toBe(false);
      expect(component.identityGuaranteed()).toBe(false);

      component.identityGuaranteeChanged(true);
      await component.test();
      component.resourceChanged('archive');
      expect(component.tested()).toBe(false);
      expect(component.identityGuaranteed()).toBe(false);

      component.resourceChanged('orders');
      component.identityGuaranteeChanged(true);
      await component.test();
      component.identityColumnChanged('title');
      expect(component.tested()).toBe(false);
      expect(component.identityGuaranteed()).toBe(false);
      expect(component.canTest()).toBe(false);

      component.identityColumnChanged('id');
      component.identityGuaranteeChanged(true);
      await component.test();
      expect(component.tested()).toBe(true);
      component.manualTableFields(0, 'title');
      expect(component.identityColumn()).toBe('');
      expect(component.identityGuaranteed()).toBe(false);
      expect(component.tested()).toBe(false);
      expect(component.canTest()).toBe(false);
    });

    it('keeps an invalid or duplicate configured column declaration and blocks Test and Connect without saving', async () => {
      provider = configured();
      await create([provider.factory]);
      chooseConfigured(component);
      component.identityGuaranteeChanged(true);
      fixture.detectChanges();

      const longColumn = `c_${'x'.repeat(127)}`;
      const original = `id, ${longColumn}, title`;
      component.manualTableFields(0, original);
      fixture.detectChanges();

      // The declaration the person typed is preserved: a long column is not
      // silently removed and the partial remainder is not admitted.
      expect(component.manualTables()[0]?.fields).toBe(original);
      expect(component.canTest()).toBe(false);
      expect(component.canConnect()).toBe(false);
      expect(component.configuredFieldsProblem()).toMatch(/column 2|simple name/iu);
      const errorElement = (fixture.nativeElement as HTMLElement).querySelector(
        '[data-testid="browser-provider-configured-columns-error"]',
      );
      expect(errorElement).not.toBeNull();
      // The rendered label carries the message; this environment's custom
      // element wrapper does not expose it through `textContent`.
      expect(errorElement?.innerHTML).toMatch(/column 2|simple name/iu);

      await component.test();
      await component.connect();
      expect(provider.state.testCalls).toHaveLength(0);
      expect(provider.state.connectCalls).toHaveLength(0);
      expect(
        await TestBed.inject(DeviceBrowserProviderProfiles).list(scope()),
      ).toEqual([]);

      component.manualTableFields(0, 'id, title, title');
      fixture.detectChanges();
      expect(component.manualTables()[0]?.fields).toBe('id, title, title');
      expect(component.canTest()).toBe(false);
      expect(component.configuredFieldsProblem()).toMatch(/twice|duplicate/iu);
      expect(
        (fixture.nativeElement as HTMLElement).querySelector(
          '[data-testid="browser-provider-configured-columns-error"]',
        )?.innerHTML,
      ).toMatch(/twice|duplicate/iu);
      await component.test();
      await component.connect();
      expect(provider.state.testCalls).toHaveLength(0);
      expect(provider.state.connectCalls).toHaveLength(0);
      expect(
        await TestBed.inject(DeviceBrowserProviderProfiles).list(scope()),
      ).toEqual([]);
    });

    it('connects with the contract, then reopens non-secrets with fresh credentials and a reset Test', async () => {
      provider = configured();
      await create([provider.factory]);
      chooseConfigured(component);
      component.identityGuaranteeChanged(true);
      await component.test();
      await component.connect();

      expect(provider.state.connectCalls[0]).toMatchObject({
        resource: 'orders',
        configuredMetadata: metadata,
      });
      expect(dismiss).toHaveBeenCalledWith(
        expect.objectContaining({
          profile: expect.objectContaining({ configuredMetadata: metadata }),
        }),
        'confirm',
        undefined,
      );
      const saved = coordinator().profiles()[0];
      expect(saved).toBeDefined();
      expect(JSON.stringify(saved)).not.toContain('session-secret');

      component.backToSources();
      component.openSaved(saved);
      fixture.detectChanges();
      expect(component.resource()).toBe('orders');
      expect(component.manualTables()).toEqual([
        { name: 'orders', fields: 'id, title' },
      ]);
      expect(component.identityColumn()).toBe('id');
      expect(component.identityGuaranteed()).toBe(true);
      expect(component.credentialPresence()).toEqual({});
      expect(component.tested()).toBe(false);
      expect(component.canTest()).toBe(false);

      component.credentialChanged('username', 'bob');
      component.credentialChanged('password', 'second-secret');
      fixture.detectChanges();
      expect(component.canTest()).toBe(true);
      await component.test();
      expect(component.tested()).toBe(true);
      await component.connect();
      expect(provider.state.connectCalls.at(-1)).toMatchObject({
        resource: 'orders',
        configuredMetadata: metadata,
      });
      // The same saved profile keeps its identity and revision on reopen.
      expect(
        coordinator()
          .profiles()
          .map((item) => item.profile.id),
      ).toContain(saved.profile.id);
    });

    it('cancels with the form unchanged and saves nothing', async () => {
      provider = configured();
      await create([provider.factory]);
      chooseConfigured(component);
      component.identityGuaranteeChanged(true);
      await component.test();
      const before = {
        resource: component.resource(),
        columns: component.manualTables()[0]?.fields,
        identity: component.identityColumn(),
      };
      component.cancel();
      expect(dismiss).toHaveBeenCalledWith(undefined, 'cancel', undefined);
      expect({
        resource: component.resource(),
        columns: component.manualTables()[0]?.fields,
        identity: component.identityColumn(),
      }).toEqual(before);
      const store = TestBed.inject(DeviceBrowserProviderProfiles);
      expect(await store.list(scope())).toEqual([]);
    });
  });

  describe('native configured metadata provider', () => {
    const metadata = Object.freeze({
      kind: 'libsql-known-relation' as const,
      identity: Object.freeze({
        column: 'record_id',
        type: 'integer' as const,
        unique: true as const,
        nonNull: true as const,
        source: 'user-guarantee' as const,
      }),
    });

    const native = () =>
      controlledBrowserProvider({
        id: 'libsql',
        configuredMetadata: 'libsql-known-relation',
      });

    const chooseNative = (
      target: BrowserProviderConnectionDialogComponent,
    ) => {
      target.chooseProvider(target.entries[0]);
      target.endpointChanged('http://127.0.0.1:8080');
      target.resourceChanged('items');
      target.manualTableFields(0, 'record_id, title, amount');
      target.identityColumnChanged('record_id');
      target.credentialChanged('username', 'reader');
      target.credentialChanged('password', 'reader-token');
    };

    const typeControl = (): Element | null =>
      (fixture.nativeElement as HTMLElement).querySelector(
        '[data-testid="browser-provider-identity-type"]',
      );

    it('derives a required native storage class from the provider kind', async () => {
      provider = native();
      await create([provider.factory]);
      chooseNative(component);
      fixture.detectChanges();

      expect(component.configuredProvider()).toBe(true);
      expect(component.requiresIdentityType()).toBe(true);
      expect(component.configuredSpec()?.identityTypes).toEqual([
        'text',
        'integer',
        'real',
      ]);
      expect(typeControl()).not.toBeNull();

      component.identityGuaranteeChanged(true);
      fixture.detectChanges();
      // The guarantee alone is not the whole contract: the storage class is
      // the owner's separate statement and is required before any Test.
      expect(component.configuredMetadata()).toBeUndefined();
      expect(component.canTest()).toBe(false);
      expect(
        (fixture.nativeElement as HTMLElement)
          .querySelector(
            '[data-testid="browser-provider-identity-type-required"]',
          )
          ?.innerHTML ?? '',
      ).toMatch(/storage class/iu);

      // A class outside the declared set is never retained or guessed.
      component.identityTypeChanged('boolean');
      expect(component.identityType()).toBe('');
      expect(component.canTest()).toBe(false);

      component.identityTypeChanged('integer');
      // Changing the declared class invalidates the previous guarantee, so it
      // must be restated for this identity contract.
      expect(component.identityGuaranteed()).toBe(false);
      expect(component.canTest()).toBe(false);
      component.identityGuaranteeChanged(true);
      fixture.detectChanges();
      expect(component.configuredMetadata()).toEqual(metadata);
      expect(component.canTest()).toBe(true);
      await component.test();
      expect(component.tested()).toBe(true);
      expect(provider.state.testCalls[0]).toMatchObject({
        resource: 'items',
        schema: {
          tables: [
            { name: 'items', fields: ['record_id', 'title', 'amount'] },
          ],
        },
        configuredMetadata: metadata,
      });
    });

    it('restores the native storage class on reopen but not the credentials', async () => {
      provider = native();
      await create([provider.factory]);
      chooseNative(component);
      component.identityTypeChanged('integer');
      component.identityGuaranteeChanged(true);
      await component.test();
      await component.connect();
      expect(provider.state.connectCalls[0]).toMatchObject({
        endpoint: 'http://127.0.0.1:8080/',
        configuredMetadata: metadata,
      });

      component.backToSources();
      const saved = coordinator().profiles()[0];
      if (!saved) throw new Error('The saved libSQL profile is required.');
      component.openSaved(saved);
      fixture.detectChanges();
      expect(component.identityType()).toBe('integer');
      expect(component.identityColumn()).toBe('record_id');
      expect(component.identityGuaranteed()).toBe(true);
      expect(component.credentialPresence()).toEqual({});
      expect(component.tested()).toBe(false);
      expect(component.canTest()).toBe(false);

      component.credentialChanged('username', 'reader');
      component.credentialChanged('password', 'rotated-token');
      await component.test();
      expect(provider.state.testCalls.at(-1)).toMatchObject({
        configuredMetadata: metadata,
      });
    });

    it('leaves the PostgREST kind without a native storage-class control', async () => {
      provider = controlledBrowserProvider({
        id: 'supabase',
        configuredMetadata: 'postgrest-known-relation',
      });
      await create([provider.factory]);
      component.chooseProvider(component.entries[0]);
      fixture.detectChanges();
      expect(component.configuredProvider()).toBe(true);
      expect(component.requiresIdentityType()).toBe(false);
      expect(component.configuredSpec()?.identityTypes).toEqual([]);
      expect(typeControl()).toBeNull();
    });
  });

  function coordinator(): BrowserProviderConnectionCoordinator {
    return TestBed.inject(BrowserProviderConnectionCoordinator);
  }
});
