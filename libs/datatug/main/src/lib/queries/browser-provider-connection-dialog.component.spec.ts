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
import type { BrowserProviderScope } from './browser-provider-profile';
import { DeviceBrowserProviderProfiles } from './browser-provider-profiles';
import {
  controlledBrowserProvider,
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
    const entry = component.entries[0];
    component.chooseProvider(entry);
    component.endpointChanged('https://db.example.test');
    enterCredentials();
    fixture.detectChanges();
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
    expect(remove).toHaveBeenCalledWith(scope(), saved);
    expect(component.deleteCandidate()).toBeUndefined();
    component.armDelete(saved.profile.id);
    component.armDelete(saved.profile.id);
    expect(component.deleteCandidate()).toBeUndefined();
  });

  it('removes credentials from the component when it is destroyed', async () => {
    await create();
    await chooseAndFill();
    expect(component.credentialPresence()).not.toEqual({});
    fixture.destroy();
    expect(component.credentialPresence()).toEqual({});
  });

  function coordinator(): BrowserProviderConnectionCoordinator {
    return TestBed.inject(BrowserProviderConnectionCoordinator);
  }
});
