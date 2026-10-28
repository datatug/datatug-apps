import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { SneatAuthStateService } from '@sneat/auth-core';
import type { TugQLSchema } from '@dalgo/core';
import {
  BROWSER_PROVIDER_FACTORIES,
  BrowserProviderCatalog,
  type BrowserProviderCatalogEntry,
} from './browser-provider-catalog';
import {
  BrowserProviderFailure,
  type BrowserProviderCandidate,
  type BrowserProviderConfiguredMetadata,
  type BrowserProviderCredentials,
  type BrowserProviderDiscoveredResource,
  type BrowserProviderFactory,
} from './browser-provider-factory';
import {
  browserProviderScopeKey,
  isBrowserProviderProfileId,
  normalizeBrowserProviderConfiguredMetadata,
  normalizeBrowserProviderEndpoint,
  normalizeBrowserProviderProfile,
  normalizeBrowserProviderResource,
  normalizeBrowserProviderSchema,
  validateBrowserProviderScope,
  type BrowserProviderProfile,
  type BrowserProviderScope,
} from './browser-provider-profile';
import {
  BrowserProviderRuntimeRegistry,
  type BrowserProviderRuntimeHandle,
} from './browser-provider-runtime.service';
import type {
  BrowserProviderQueryExecutor,
  BrowserProviderRuntimeOption,
  BrowserProviderStructuredQuery,
} from './browser-provider-contract';
import { QueryDispatchError } from './query-dispatch';
import type { StoredBrowserProviderProfile } from './browser-provider-profiles';
import { DeviceBrowserProviderProfiles } from './browser-provider-profiles';

export type BrowserProviderWorkStage = 'test' | 'discover' | 'connect';

export type BrowserProviderDiscoveryState =
  | 'idle'
  | 'loading'
  | 'ready'
  | 'failed'
  | 'unsupported';

/** A live connection this page may select as its query source. */
export interface BrowserProviderConnection {
  readonly selectionId: string;
  readonly title: string;
  readonly scope: BrowserProviderScope;
  readonly profile: BrowserProviderProfile;
  readonly revision: number;
}

export interface BrowserProviderConnectDraft {
  readonly providerId: string;
  readonly endpoint: string;
  readonly credentials: BrowserProviderCredentials;
  readonly resource: string;
  readonly schema: TugQLSchema;
  /** The owner-guaranteed identity contract for a configured provider. */
  readonly configuredMetadata?: BrowserProviderConfiguredMetadata;
  /** Reopening a device profile keeps its identity and optimistic revision. */
  readonly profileId?: string;
  readonly expectedRevision?: number;
  readonly createdAt?: string;
  /** The stored configuration an edit started from, for stale-save rollback. */
  readonly previous?: BrowserProviderProfile;
}

/**
 * The non-secret form state a Test may need for a configured provider. It is
 * optional for every metadata-discovering provider, whose Test stays endpoint +
 * credentials only.
 */
export interface BrowserProviderTestConfiguration {
  readonly resource?: string;
  readonly schema?: TugQLSchema;
  readonly configuredMetadata?: BrowserProviderConfiguredMetadata;
}

interface OwnedRuntime {
  readonly scopeKey: string;
  readonly profileId: string;
  readonly revision: number;
  readonly handle: BrowserProviderRuntimeHandle;
}

interface ActiveOperation {
  readonly controller: AbortController;
  readonly generation: number;
  readonly ownerToken?: string;
}

/**
 * One opaque lifetime per connection dialog. Claiming a newer owner supersedes
 * an older one even when both work in the same principal/project/environment;
 * revoking it aborts only the work that owner started.
 */
export interface BrowserProviderDialogOwner {
  readonly token: string;
  readonly signal: AbortSignal;
  /** Aborts everything still running for this owner; committed runtimes stay. */
  readonly revoke: () => void;
}

/**
 * The scope a caller entered and the coordinator generation that authorized it.
 * A lease is valid only while both still match; every completed reset or cancel
 * advances the generation, so a caller that waited through another reset can
 * never start work under the newer generation with its older scope. A dialog
 * lease additionally pins the opaque owner that entered it.
 */
export interface ScopeLease {
  readonly key: string;
  readonly generation: number;
  readonly ownerToken?: string;
}

const abortError = (): Error => {
  const error = new Error('The browser provider operation was cancelled.');
  error.name = 'AbortError';
  return error;
};

const isAbort = (error: unknown): boolean =>
  error instanceof Error && error.name === 'AbortError';

/** A provider's own safe failure message, or the caller's redacted fallback. */
const providerFailureText = (error: unknown, fallback: string): string =>
  error instanceof BrowserProviderFailure && !!error.message.trim()
    ? error.message
    : fallback;

const storageFailureText = (error: unknown, fallback: string): string =>
  error instanceof QueryDispatchError ||
  (error instanceof Error && !!error.message.trim())
    ? error.message
    : fallback;

/**
 * Binds one in-flight operation to the coordinator's cancellation lifetime.
 * A vendor call may ignore an abort signal, so waiting also stops here.
 */
function abortable<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(abortError());
  return new Promise<T>((resolve, reject) => {
    const aborted = () => reject(abortError());
    signal.addEventListener('abort', aborted, { once: true });
    void operation.then(resolve, reject).finally(() =>
      signal.removeEventListener('abort', aborted),
    );
  });
}

/**
 * The single coordinator behind the connection dialog and the query page. It
 * owns scope changes, cancellation generations, profile persistence with
 * optimistic revisions, and the live runtime registry. Credentials are only
 * passed through to a provider call; this service never stores them.
 */
@Injectable({ providedIn: 'root' })
export class BrowserProviderConnectionCoordinator {
  private readonly catalog = inject(BrowserProviderCatalog);
  private readonly store = inject(DeviceBrowserProviderProfiles);
  private readonly registry = inject(BrowserProviderRuntimeRegistry);
  private readonly scopeState = signal<BrowserProviderScope | undefined>(undefined);

  private scopeKey = '';
  private generation = 0;
  private readonly operations = new Map<BrowserProviderWorkStage, ActiveOperation>();
  private readonly handles = new Map<string, OwnedRuntime>();
  private owner?: BrowserProviderDialogOwner;
  /** The load that currently owns `profilesLoading`, if any. */
  private loadingLease?: ScopeLease;

  constructor() {
    const auth = inject(SneatAuthStateService, { optional: true });
    if (!auth) return;
    const subscription = auth.authState.subscribe((state) => {
      const principal =
        state.status === 'authenticated' ? state.user?.uid ?? '' : '';
      this.invalidateForPrincipal(principal);
    });
    inject(DestroyRef).onDestroy(() => subscription.unsubscribe());
  }

  readonly scope = this.scopeState.asReadonly();
  readonly entries: readonly BrowserProviderCatalogEntry[] = this.catalog.list();
  readonly profiles = signal<readonly StoredBrowserProviderProfile[]>([]);
  readonly profilesLoading = signal(false);
  readonly profilesError = signal<string | undefined>(undefined);
  readonly stage = signal<BrowserProviderWorkStage | undefined>(undefined);
  readonly message = signal<string | undefined>(undefined);
  readonly error = signal<string | undefined>(undefined);
  readonly discovery = signal<readonly BrowserProviderDiscoveredResource[] | undefined>(undefined);
  readonly discoveryState = signal<BrowserProviderDiscoveryState>('idle');
  readonly connectedProfileIds = signal<ReadonlySet<string>>(new Set());
  readonly activeConnections = computed<readonly BrowserProviderRuntimeOption[]>(() => {
    this.registry.revision();
    const scope = this.scopeState();
    return scope ? this.registry.candidates(scope) : [];
  });

  /**
   * Establishes the scope the dialog is working in. A different principal,
   * project or environment discards every pending operation and live runtime
   * before the new scope is used. The same scope is a no-op, so reopening the
   * dialog never closes an existing connection.
   *
   * Returns the lease the caller must re-check after every later await. A
   * concurrent reset that wins while old runtimes are still being disposed
   * invalidates this call, so it never starts work for an older scope under the
   * newer generation.
   */
  async beginScope(
    scope: BrowserProviderScope,
    owner?: BrowserProviderDialogOwner,
  ): Promise<ScopeLease | undefined> {
    if (!this.isOwnerCurrent(owner)) return undefined;
    validateBrowserProviderScope(scope);
    const key = browserProviderScopeKey(scope);
    if (key === this.scopeKey) {
      this.scopeState.set(scope);
      return { key, generation: this.generation, ...(owner ? { ownerToken: owner.token } : {}) };
    }
    const generation = await this.resetScope(key, scope, !!owner);
    if (!this.isOwnerCurrent(owner)) return undefined;
    if (this.scopeKey !== key || this.generation !== generation) return undefined;
    return { key, generation, ...(owner ? { ownerToken: owner.token } : {}) };
  }

  /** Creates an owner lifetime without making it current. */
  createOwner(): BrowserProviderDialogOwner {
    const controller = new AbortController();
    const owner: BrowserProviderDialogOwner = {
      token: `browser-provider-dialog-${crypto.randomUUID()}`,
      signal: controller.signal,
      revoke: () => controller.abort(),
    };
    // A caller may revoke the public owner directly. Wire that signal to the
    // vendor-work lifetimes it owns so the abort reaches the provider I/O
    // instead of only flipping a flag checked after the next await.
    controller.signal.addEventListener(
      'abort',
      () => {
        this.abortOperations(owner.token);
        if (this.owner?.token !== owner.token) return;
        this.owner = undefined;
        this.settleTransientState();
      },
      { once: true },
    );
    return Object.freeze(owner);
  }

  /**
   * Makes one dialog the current owner. Claiming B supersedes A even in the
   * same scope: A's pending work is aborted before B starts.
   */
  claimOwner(owner?: BrowserProviderDialogOwner): BrowserProviderDialogOwner {
    const claimed = owner ?? this.createOwner();
    if (claimed.signal.aborted) return claimed;
    const previous = this.owner;
    if (previous && previous.token !== claimed.token) {
      this.owner = undefined;
      previous.revoke();
      this.abortOperations(previous.token);
      this.settleTransientState();
    }
    this.owner = claimed;
    return claimed;
  }

  /** True only while this exact owner still owns the coordinator dialog. */
  isOwnerCurrent(owner?: BrowserProviderDialogOwner): boolean {
    return (
      owner === undefined ||
      (this.owner?.token === owner.token && !owner.signal.aborted)
    );
  }

  /**
   * Revokes ownership. A stale owner only aborts work it started; it can never
   * clear the newer owner's state. Committed runtimes are never released here.
   */
  releaseOwner(owner?: BrowserProviderDialogOwner): void {
    if (!owner) {
      const current = this.owner;
      if (!current) return;
      this.owner = undefined;
      current.revoke();
      this.abortOperations(current.token);
      this.settleTransientState();
      return;
    }
    owner.revoke();
    this.abortOperations(owner.token);
    if (this.owner?.token !== owner.token) return;
    this.owner = undefined;
    this.settleTransientState();
  }

  /** Drops pending work and live runtimes when the page context changes. */
  async invalidateScope(scope: BrowserProviderScope): Promise<void> {
    await this.beginScope(scope);
  }

  /** True only while this exact scope owns the coordinator. */
  isScopeCurrent(scope: BrowserProviderScope): boolean {
    return this.scopeKey === browserProviderScopeKey(scope);
  }

  /** Cancels in-flight test/discovery/connect work without closing a runtime. */
  cancel(owner?: BrowserProviderDialogOwner): void {
    if (!this.isOwnerCurrent(owner)) return;
    this.abortOperations(owner?.token);
    this.generation++;
    this.stage.set(undefined);
    this.message.set(undefined);
    this.error.set(undefined);
    this.discovery.set(undefined);
    this.discoveryState.set('idle');
  }

  /**
   * Stops the in-flight work this owner started without discarding a discovery
   * result that already completed. A form edit uses it so a pending result can
   * never publish against the newer form, while another owner's work and every
   * committed runtime stay untouched.
   */
  cancelPending(owner?: BrowserProviderDialogOwner): void {
    if (!this.isOwnerCurrent(owner)) return;
    const hadOperations = this.hasOwnedOperations(owner?.token);
    this.abortOperations(owner?.token);
    // Advance the generation even when no operation has registered yet: a
    // caller still waiting in beginScope holds the superseded form's lease and
    // must not start vendor work or publish for it. The already published
    // discovery list and committed runtimes are not part of that lifetime.
    this.generation++;
    if (hadOperations) {
      this.message.set(undefined);
      this.error.set(undefined);
    }
    if (!this.operations.size) this.stage.set(undefined);
    // A discovery that was still loading reverts to manual entry; an already
    // published list is a completed result and stays selectable.
    if (this.discoveryState() === 'loading') {
      this.discovery.set(undefined);
      this.discoveryState.set('idle');
    }
  }

  /** Drops every pending operation and live runtime, leaving no active scope. */
  async reset(): Promise<void> {
    await this.resetScope('', undefined);
  }

  async loadProfiles(
    scope: BrowserProviderScope,
    owner?: BrowserProviderDialogOwner,
  ): Promise<void> {
    if (!this.isOwnerCurrent(owner)) return;
    const lease = await this.beginScope(scope, owner);
    if (!lease || !this.isOwnerCurrent(owner)) return;
    await this.loadProfilesFor(scope, lease);
  }

  async testConnection(
    scope: BrowserProviderScope,
    providerId: string,
    endpoint: string,
    credentials: BrowserProviderCredentials,
    owner?: BrowserProviderDialogOwner,
    configuration?: BrowserProviderTestConfiguration,
  ): Promise<boolean> {
    if (!this.isOwnerCurrent(owner)) return false;
    const lease = await this.beginScope(scope, owner);
    if (!lease || !this.isOwnerCurrent(owner) || !this.isLeaseCurrent(lease))
      return false;
    const factory = this.factory(providerId, owner);
    if (!factory) return false;
    let normalizedEndpoint: string;
    let normalizedCredentials: BrowserProviderCredentials;
    let requested: {
      readonly resource?: string;
      readonly schema?: TugQLSchema;
      readonly configuredMetadata?: BrowserProviderConfiguredMetadata;
    };
    try {
      normalizedEndpoint = normalizeBrowserProviderEndpoint(endpoint);
      normalizedCredentials = this.acceptedCredentials(factory, credentials);
      requested = this.acceptedTestConfiguration(factory, configuration);
    } catch (error) {
      if (!this.isOwnerCurrent(owner)) return false;
      this.fail(storageFailureText(error, 'Check the database address and credentials.'));
      return false;
    }
    const operation = this.startOperation('test', lease, owner);
    if (!operation) return false;
    try {
      await abortable(
        factory.testConnection({
          endpoint: normalizedEndpoint,
          credentials: normalizedCredentials,
          signal: operation.controller.signal,
          ...requested,
        }),
        operation.controller.signal,
      );
      if (!this.isCurrent(operation)) return false;
      this.message.set('Connection test succeeded.');
      return true;
    } catch (error) {
      if (!this.isCurrent(operation) || isAbort(error)) return false;
      this.fail(
        providerFailureText(
          error,
          'The connection test failed. Check the database address and credentials, then try again.',
        ),
      );
      return false;
    } finally {
      this.finishOperation('test', operation);
    }
  }

  async discover(
    scope: BrowserProviderScope,
    providerId: string,
    endpoint: string,
    credentials: BrowserProviderCredentials,
    owner?: BrowserProviderDialogOwner,
  ): Promise<readonly BrowserProviderDiscoveredResource[] | undefined> {
    if (!this.isOwnerCurrent(owner)) return undefined;
    const lease = await this.beginScope(scope, owner);
    if (!lease || !this.isOwnerCurrent(owner) || !this.isLeaseCurrent(lease))
      return undefined;
    const factory = this.factory(providerId, owner);
    if (!factory) return undefined;
    const entry = this.catalog.entry(providerId);
    if (entry?.discovery !== 'resources' || !factory.discover) {
      if (!this.isOwnerCurrent(owner)) return undefined;
      this.discovery.set(undefined);
      this.discoveryState.set('unsupported');
      this.message.set(
        `${entry?.title ?? 'This provider'} cannot list databases from the browser. Enter the ${entry?.resource.resourceLabel.toLowerCase() ?? 'database'} and its ${entry?.resource.tableLabel.toLowerCase() ?? 'tables'} yourself.`,
      );
      return undefined;
    }
    let normalizedEndpoint: string;
    let normalizedCredentials: BrowserProviderCredentials;
    try {
      normalizedEndpoint = normalizeBrowserProviderEndpoint(endpoint);
      normalizedCredentials = this.acceptedCredentials(factory, credentials);
    } catch (error) {
      if (!this.isOwnerCurrent(owner)) return undefined;
      this.fail(storageFailureText(error, 'Check the database address and credentials.'));
      return undefined;
    }
    const operation = this.startOperation('discover', lease, owner);
    if (!operation) return undefined;
    this.discovery.set(undefined);
    this.discoveryState.set('loading');
    let raw: readonly BrowserProviderDiscoveredResource[];
    try {
      raw = await abortable(
        factory.discover({
          endpoint: normalizedEndpoint,
          credentials: normalizedCredentials,
          signal: operation.controller.signal,
        }),
        operation.controller.signal,
      );
    } catch (error) {
      if (!this.isCurrent(operation) || isAbort(error)) return undefined;
      this.discoveryState.set('failed');
      this.fail(
        providerFailureText(
          error,
          'The database list could not be loaded. Check the connection and try again.',
        ),
      );
      return undefined;
    } finally {
      this.finishOperation('discover', operation);
    }
    if (!this.isCurrent(operation)) return undefined;
    let resources: readonly BrowserProviderDiscoveredResource[];
    try {
      resources = this.acceptedDiscovery(raw);
    } catch {
      this.discoveryState.set('failed');
      this.fail('The provider returned a database list this page cannot use. Check the connection and try again.');
      return undefined;
    }
    this.discovery.set(resources);
    this.discoveryState.set('ready');
    if (!resources.length)
      this.message.set('No databases were found for these credentials.');
    return resources;
  }

  async connect(
    scope: BrowserProviderScope,
    draft: BrowserProviderConnectDraft,
    owner?: BrowserProviderDialogOwner,
  ): Promise<BrowserProviderConnection | undefined> {
    if (!this.isOwnerCurrent(owner)) return undefined;
    const lease = await this.beginScope(scope, owner);
    if (!lease || !this.isOwnerCurrent(owner) || !this.isLeaseCurrent(lease))
      return undefined;
    const factory = this.factory(draft.providerId, owner);
    if (!factory) return undefined;
    const entry = this.catalog.entry(draft.providerId);
    if (!entry) return undefined;
    if (!this.isOwnerCurrent(owner)) return undefined;
    const profileId =
      draft.profileId ?? `browser-provider-${crypto.randomUUID()}`;
    if (!isBrowserProviderProfileId(profileId)) {
      this.fail('This saved database connection has an invalid identity.');
      return undefined;
    }
    const expectedRevision = draft.expectedRevision ?? 0;
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
      this.fail('This saved database connection has an invalid revision.');
      return undefined;
    }
    let endpoint: string;
    let credentials: BrowserProviderCredentials;
    let resource: string;
    let schema: TugQLSchema;
    let configuredMetadata: BrowserProviderConfiguredMetadata | undefined;
    let profile: BrowserProviderProfile;
    try {
      endpoint = normalizeBrowserProviderEndpoint(draft.endpoint);
      credentials = this.acceptedCredentials(factory, draft.credentials);
      resource = normalizeBrowserProviderResource(draft.resource);
      schema = normalizeBrowserProviderSchema(draft.schema);
      configuredMetadata = normalizeBrowserProviderConfiguredMetadata(
        draft.configuredMetadata,
        { providerId: factory.id, resource, schema },
      );
      profile = normalizeBrowserProviderProfile(
        {
          id: profileId,
          providerId: factory.id,
          endpoint,
          resource,
          schema,
          ...(configuredMetadata ? { configuredMetadata } : {}),
        },
        draft.createdAt,
      );
    } catch (error) {
      this.fail(storageFailureText(error, 'Check the database settings before connecting.'));
      return undefined;
    }

    const operation = this.startOperation('connect', lease, owner);
    if (!operation) return undefined;
    let candidate: BrowserProviderCandidate | undefined;
    let saved: StoredBrowserProviderProfile | undefined;
    let handle: BrowserProviderRuntimeHandle | undefined;
    let activated = false;
    // One candidate may be observed by both the abort race and the late-adapter
    // cleanup; dispose it exactly once either way.
    const disposals = new Map<BrowserProviderCandidate, Promise<void>>();
    const disposeOnce = (target: BrowserProviderCandidate): Promise<void> => {
      const existing = disposals.get(target);
      if (existing) return existing;
      const disposal = this.disposeCandidate(target);
      disposals.set(target, disposal);
      return disposal;
    };
    try {
      // A configured factory's contract is already normalized above and its
      // `connect` performs the one validated bounded access read itself.
      // Repeating the preliminary Test here would read the relation twice for
      // one normal Connect. Every metadata-discovering/legacy provider keeps
      // its preliminary Test unchanged.
      const connectOwnsValidatedRead =
        factory.configuredMetadata === 'postgrest-known-relation' &&
        configuredMetadata !== undefined;
      if (!connectOwnsValidatedRead) {
        await abortable(
          factory.testConnection({
            endpoint,
            credentials,
            signal: operation.controller.signal,
            // Only a configured provider's Test receives the known relation; the
            // metadata-discovering providers keep their endpoint + credentials
            // Test contract unchanged.
            ...(configuredMetadata ? { resource, schema, configuredMetadata } : {}),
          }),
          operation.controller.signal,
        );
      }
      if (!this.isCurrent(operation)) return undefined;
      const creation = factory.connect({
        endpoint,
        credentials,
        resource,
        schema,
        ...(configuredMetadata ? { configuredMetadata } : {}),
        signal: operation.controller.signal,
      });
      // If the caller cancels while the vendor is still creating its adapter,
      // the late candidate is disposed rather than leaked.
      void creation
        .then((late) => {
          if (!this.isCurrent(operation)) void disposeOnce(late);
        })
        .catch(() => undefined);
      candidate = await abortable(creation, operation.controller.signal);
      if (!this.isCurrent(operation)) {
        await disposeOnce(candidate);
        return undefined;
      }
      const executor = this.runtimeExecutor(candidate, entry);
      if (!executor) {
        await disposeOnce(candidate);
        if (!this.isCurrent(operation)) return undefined;
        this.fail(
          'The selected provider cannot run a query with cancellation. Choose another provider.',
        );
        return undefined;
      }
      try {
        saved = await this.store.save(scope, profile, expectedRevision);
      } catch (error) {
        await disposeOnce(candidate);
        if (!this.isCurrent(operation)) return undefined;
        this.fail(
          storageFailureText(
            error,
            'The database connection could not be saved on this device. Try again.',
          ),
        );
        return undefined;
      }
      if (!this.isCurrent(operation)) {
        await this.rollbackProfile(scope, saved, expectedRevision, draft.previous);
        await disposeOnce(candidate);
        return undefined;
      }
      const stored = saved;
      if (!stored) {
        await disposeOnce(candidate);
        return undefined;
      }
      try {
        handle = this.registry.register({
          scope,
          profile: stored.profile,
          executor,
          capabilities: candidate.executor.capabilities ?? entry.capabilities,
          title: `${entry.title} · ${stored.profile.resource}`,
        });
      } catch (error) {
        await this.rollbackProfile(scope, stored, expectedRevision, draft.previous);
        await disposeOnce(candidate);
        if (!this.isCurrent(operation)) return undefined;
        this.fail(
          storageFailureText(error, 'The database connection could not be opened. Try again.'),
        );
        return undefined;
      }
      // Take ownership before yielding. A cancel or reset during the old
      // runtime's disposal must find and dispose this credential-bearing
      // handle instead of leaking it into the newer scope.
      this.handles.set(handle.selectionId, {
        scopeKey: browserProviderScopeKey(scope),
        profileId: stored.profile.id,
        revision: stored.revision,
        handle,
      });
      await this.closeProfileRuntimes(scope, stored.profile.id, handle.selectionId);
      if (!this.isCurrent(operation)) {
        await this.releaseHandle(handle.selectionId);
        await this.rollbackProfile(scope, stored, expectedRevision, draft.previous);
        return undefined;
      }
      this.connectedProfileIds.update((current) => {
        const next = new Set(current);
        next.add(stored.profile.id);
        return next;
      });
      this.profiles.update((current) => {
        const others = current.filter((item) => item.profile.id !== stored.profile.id);
        return Object.freeze([...others, stored]);
      });
      this.message.set('Connected.');
      activated = true;
      return Object.freeze({
        selectionId: handle.selectionId,
        title: `${entry.title} · ${stored.profile.resource}`,
        scope: Object.freeze({
          principal: scope.principal,
          environment: scope.environment,
          projectRef: Object.freeze(structuredClone(scope.projectRef)),
        }),
        profile: stored.profile,
        revision: stored.revision,
      });
    } catch (error) {
      if (handle && !activated) {
        await this.releaseHandle(handle.selectionId);
        if (saved)
          await this.rollbackProfile(scope, saved, expectedRevision, draft.previous);
      } else if (candidate && !this.isCurrent(operation)) {
        await disposeOnce(candidate);
      }
      if (this.isCurrent(operation) && !isAbort(error))
        this.fail(
          providerFailureText(
            error,
            'The database connection could not be opened. Check the settings and try again.',
          ),
        );
      return undefined;
    } finally {
      this.finishOperation('connect', operation);
    }
  }

  async reopen(
    scope: BrowserProviderScope,
    stored: StoredBrowserProviderProfile,
    credentials: BrowserProviderCredentials,
    owner?: BrowserProviderDialogOwner,
  ): Promise<BrowserProviderConnection | undefined> {
    return this.connect(
      scope,
      {
        providerId: stored.profile.providerId,
        endpoint: stored.profile.endpoint,
        credentials,
        resource: stored.profile.resource,
        schema: stored.profile.schema,
        ...(stored.profile.configuredMetadata
          ? { configuredMetadata: stored.profile.configuredMetadata }
          : {}),
        profileId: stored.profile.id,
        expectedRevision: stored.revision,
        createdAt: stored.profile.createdAt,
        previous: stored.profile,
      },
      owner,
    );
  }

  /** Releases a runtime a dialog created but never handed to the page. */
  async discardConnection(connection: BrowserProviderConnection): Promise<void> {
    await this.releaseHandle(connection.selectionId);
  }

  async disconnect(scope: BrowserProviderScope, selectionId: string): Promise<void> {
    const key = browserProviderScopeKey(scope);
    const owned = this.handles.get(selectionId);
    if (!owned || owned.scopeKey !== key) return;
    this.handles.delete(selectionId);
    if (![...this.handles.values()].some((entry) => entry.profileId === owned.profileId))
      this.connectedProfileIds.update((current) => {
        const next = new Set(current);
        next.delete(owned.profileId);
        return next;
      });
    await owned.handle.dispose();
  }

  /** Closes every runtime opened for one saved profile in this scope. */
  async disconnectProfile(
    scope: BrowserProviderScope,
    profileId: string,
    owner?: BrowserProviderDialogOwner,
  ): Promise<void> {
    if (!this.isOwnerCurrent(owner)) return;
    await this.closeProfileRuntimes(scope, profileId);
  }

  async removeProfile(
    scope: BrowserProviderScope,
    stored: StoredBrowserProviderProfile,
    owner?: BrowserProviderDialogOwner,
  ): Promise<void> {
    if (!this.isOwnerCurrent(owner)) return;
    const lease = await this.beginScope(scope, owner);
    if (!lease || !this.isOwnerCurrent(owner)) return;
    await this.closeProfileRuntimes(scope, stored.profile.id);
    if (!this.isLeaseCurrent(lease)) return;
    try {
      await this.store.remove(scope, stored.profile.id, stored.revision);
    } catch (error) {
      // A stale failure must not re-authorize its old scope or overwrite the
      // newer principal's profile list and error.
      if (!this.isLeaseCurrent(lease)) return;
      this.profilesError.set(
        storageFailureText(
          error,
          'The saved database connection could not be removed. Try again.',
        ),
      );
      await this.loadProfilesFor(scope, lease);
      return;
    }
    if (!this.isLeaseCurrent(lease)) return;
    this.profiles.update((current) =>
      Object.freeze(current.filter((item) => item.profile.id !== stored.profile.id)),
    );
    this.connectedProfileIds.update((current) => {
      const next = new Set(current);
      next.delete(stored.profile.id);
      return next;
    });
  }

  resolveConnection(selectionId: string): BrowserProviderConnection | undefined {
    const scope = this.scopeState();
    if (!scope) return undefined;
    const binding = this.registry.resolve(selectionId, scope);
    if (!binding) return undefined;
    const owned = this.handles.get(selectionId);
    return Object.freeze({
      selectionId: binding.selectionId,
      title: binding.title,
      scope: binding.scope,
      profile: binding.profile,
      revision: owned?.revision ?? 0,
    });
  }

  private async resetScope(
    key: string,
    scope: BrowserProviderScope | undefined,
    preserveOwner = false,
  ): Promise<number> {
    if (!preserveOwner) this.releaseOwner();
    this.abortOperations();
    const generation = ++this.generation;
    // Delete ownership before awaiting disposal: a concurrent reset collects
    // its own handles and this call must not dispose them a second time.
    const disposals = [...this.handles.values()].map(({ handle }) => handle.dispose());
    this.handles.clear();
    this.connectedProfileIds.set(new Set());
    this.profiles.set([]);
    this.loadingLease = undefined;
    this.profilesLoading.set(false);
    this.profilesError.set(undefined);
    this.stage.set(undefined);
    this.message.set(undefined);
    this.error.set(undefined);
    this.discovery.set(undefined);
    this.discoveryState.set('idle');
    this.scopeKey = key;
    this.scopeState.set(scope);
    await Promise.all(disposals).catch(() => undefined);
    return generation;
  }

  /** Reads profiles only for the lease that entered this scope. */
  private async loadProfilesFor(
    scope: BrowserProviderScope,
    lease: ScopeLease,
  ): Promise<void> {
    if (!this.isLeaseCurrent(lease)) return;
    this.loadingLease = lease;
    this.profilesLoading.set(true);
    this.profilesError.set(undefined);
    try {
      const items = await this.store.list(scope);
      if (!this.isLeaseCurrent(lease)) return;
      this.profiles.set(items);
    } catch (error) {
      if (!this.isLeaseCurrent(lease)) return;
      this.profilesError.set(
        storageFailureText(error, 'Saved database connections could not be read on this device.'),
      );
    } finally {
      // The load that owns the spinner settles it even when a cancel advanced
      // the generation. A newer load already replaced the owner, so it survives.
      if (this.loadingLease === lease) {
        this.loadingLease = undefined;
        this.profilesLoading.set(false);
      }
    }
  }

  private abortOperations(ownerToken?: string): void {
    for (const [stage, operation] of this.operations) {
      if (ownerToken !== undefined && operation.ownerToken !== ownerToken) continue;
      operation.controller.abort();
      this.operations.delete(stage);
    }
  }

  /** True while at least one in-flight operation belongs to this owner. */
  private hasOwnedOperations(ownerToken?: string): boolean {
    if (ownerToken === undefined) return this.operations.size > 0;
    for (const operation of this.operations.values())
      if (operation.ownerToken === ownerToken) return true;
    return false;
  }

  private startOperation(
    stage: BrowserProviderWorkStage,
    lease: ScopeLease,
    owner?: BrowserProviderDialogOwner,
  ): ActiveOperation | undefined {
    if (!this.isLeaseCurrent(lease) || !this.isOwnerCurrent(owner)) return undefined;
    // Only one connection operation owns the dialog at a time; starting a new
    // stage stops an older one so it can never save or activate afterwards.
    this.abortOperations(owner?.token);
    const operation: ActiveOperation = {
      controller: new AbortController(),
      generation: lease.generation,
      ...(owner ? { ownerToken: owner.token } : {}),
    };
    this.operations.set(stage, operation);
    this.stage.set(stage);
    this.error.set(undefined);
    this.message.set(undefined);
    return operation;
  }

  private finishOperation(
    stage: BrowserProviderWorkStage,
    operation: ActiveOperation,
  ): void {
    if (this.operations.get(stage) === operation) this.operations.delete(stage);
    if (!this.operations.size) this.stage.set(undefined);
  }

  private isCurrent(operation: ActiveOperation): boolean {
    return (
      !operation.controller.signal.aborted &&
      operation.generation === this.generation &&
      operation.ownerToken === this.owner?.token &&
      !this.owner?.signal.aborted
    );
  }

  private isLeaseCurrent(lease: ScopeLease): boolean {
    return (
      lease.generation === this.generation &&
      lease.key === this.scopeKey &&
      (lease.ownerToken === undefined ||
        (lease.ownerToken === this.owner?.token &&
          !this.owner.signal.aborted))
    );
  }

  private factory(
    providerId: string,
    owner?: BrowserProviderDialogOwner,
  ): BrowserProviderFactory | undefined {
    const factory = this.catalog.factory(providerId);
    if (!factory) {
      if (this.isOwnerCurrent(owner))
        this.fail('This database provider is not available in this DataTug version.');
      return undefined;
    }
    return factory;
  }

  private acceptedCredentials(
    factory: BrowserProviderFactory,
    credentials: BrowserProviderCredentials,
  ): BrowserProviderCredentials {
    const fields = new Map(factory.credentials.map((field) => [field.id, field]));
    for (const [id, value] of Object.entries(credentials)) {
      if (!fields.has(id))
        throw new QueryDispatchError('The database credentials include an unsupported field.');
      if (typeof value !== 'string' || value.length > 8192)
        throw new QueryDispatchError('A database credential value is invalid.');
    }
    for (const field of factory.credentials) {
      if (field.required && !(credentials[field.id] ?? '').trim())
        throw new QueryDispatchError(
          `Enter a value for ${field.label.toLowerCase()}.`,
        );
    }
    return Object.freeze(
      Object.fromEntries(
        [...fields.keys()].flatMap((id) =>
          credentials[id] === undefined ? [] : [[id, credentials[id]]],
        ),
      ),
    );
  }

  private acceptedTestConfiguration(
    factory: BrowserProviderFactory,
    configuration: BrowserProviderTestConfiguration | undefined,
  ): {
    readonly resource?: string;
    readonly schema?: TugQLSchema;
    readonly configuredMetadata?: BrowserProviderConfiguredMetadata;
  } {
    const configured = factory.configuredMetadata;
    if (!configuration) {
      if (configured)
        throw new QueryDispatchError(
          'Enter the known table, its columns and the owner’s UNIQUE and NOT NULL identity guarantee before testing.',
        );
      return {};
    }
    const hasResource = configuration.resource !== undefined;
    const hasSchema = configuration.schema !== undefined;
    const hasMetadata = configuration.configuredMetadata !== undefined;
    if (!configured) {
      // A metadata-discovering provider's Test stays endpoint + credentials
      // only; a stray configured property is still refused, never stripped.
      if (hasMetadata)
        throw new QueryDispatchError(
          'Configured metadata is not supported by this browser provider.',
        );
      return {};
    }
    if (!hasResource && !hasSchema && !hasMetadata)
      throw new QueryDispatchError(
        'Enter the known table, its columns and the owner’s UNIQUE and NOT NULL identity guarantee before testing.',
      );
    const resource = hasResource
      ? normalizeBrowserProviderResource(configuration.resource)
      : undefined;
    const schema = hasSchema
      ? normalizeBrowserProviderSchema(configuration.schema as TugQLSchema)
      : undefined;
    if (resource === undefined || schema === undefined)
      throw new QueryDispatchError(
        'Testing a configured browser provider requires one known table and its columns.',
      );
    const configuredMetadata = normalizeBrowserProviderConfiguredMetadata(
      configuration.configuredMetadata,
      { providerId: factory.id, resource, schema },
    );
    return {
      resource,
      schema,
      ...(configuredMetadata ? { configuredMetadata } : {}),
    };
  }

  private acceptedDiscovery(
    resources: readonly BrowserProviderDiscoveredResource[],
  ): readonly BrowserProviderDiscoveredResource[] {
    if (!Array.isArray(resources) || resources.length > 64)
      throw new QueryDispatchError('The provider returned an unusable resource list.');
    const seen = new Set<string>();
    return Object.freeze(
      resources.map((resource) => {
        if (!resource || typeof resource !== 'object')
          throw new QueryDispatchError('The provider returned an unusable resource list.');
        const id = normalizeBrowserProviderResource(resource.resource);
        if (seen.has(id))
          throw new QueryDispatchError('The provider returned the same resource twice.');
        seen.add(id);
        const label = resource.label;
        if (label !== undefined && (typeof label !== 'string' || !label.trim() || label.length > 200))
          throw new QueryDispatchError('The provider returned an unusable resource name.');
        return Object.freeze({
          resource: id,
          ...(label ? { label } : {}),
          schema: normalizeBrowserProviderSchema(resource.schema),
        });
      }),
    );
  }

  private runtimeExecutor(
    candidate: BrowserProviderCandidate,
    entry: BrowserProviderCatalogEntry,
  ): BrowserProviderQueryExecutor | undefined {
    const executor = candidate?.executor;
    const run = executor?.queryWithSignal;
    if (!executor || typeof run !== 'function') return undefined;
    let disposed = false;
    return Object.freeze({
      queryWithSignal: (query: BrowserProviderStructuredQuery, signal: AbortSignal) =>
        run.call(executor, query, signal),
      capabilities: executor.capabilities ?? entry.capabilities,
      dispose: async () => {
        if (disposed) return;
        disposed = true;
        try {
          await candidate.dispose?.();
        } finally {
          await executor.dispose?.();
        }
      },
    });
  }

  private async disposeCandidate(candidate: BrowserProviderCandidate): Promise<void> {
    try {
      await candidate.dispose?.();
    } catch {
      // Candidate cleanup is best effort; credentials stay in memory only.
    }
    try {
      await candidate.executor?.dispose?.();
    } catch {
      // Candidate cleanup is best effort; credentials stay in memory only.
    }
  }

  private async rollbackProfile(
    scope: BrowserProviderScope,
    saved: StoredBrowserProviderProfile,
    expectedRevision: number,
    previous: BrowserProviderProfile | undefined,
  ): Promise<void> {
    try {
      if (expectedRevision === 0 && saved.revision === 1)
        await this.store.remove(scope, saved.profile.id, saved.revision);
      else if (previous)
        await this.store.save(scope, previous, saved.revision);
    } catch {
      // A stale completion must not activate, but storage repair stays best effort.
    }
  }

  /**
   * Removes one owned runtime and disposes it exactly once. A reset that ran
   * while this handle was being created or replaced may already have taken it
   * from the map; the registry handle itself is idempotent.
   */
  private async releaseHandle(selectionId: string): Promise<void> {
    const owned = this.handles.get(selectionId);
    if (!owned) return;
    this.handles.delete(selectionId);
    if (![...this.handles.values()].some((entry) => entry.profileId === owned.profileId))
      this.connectedProfileIds.update((current) => {
        const next = new Set(current);
        next.delete(owned.profileId);
        return next;
      });
    await owned.handle.dispose();
  }

  private async closeProfileRuntimes(
    scope: BrowserProviderScope,
    profileId: string,
    exceptSelectionId?: string,
  ): Promise<void> {
    const key = browserProviderScopeKey(scope);
    const matching = [...this.handles.entries()].filter(
      ([selectionId, owned]) =>
        selectionId !== exceptSelectionId &&
        owned.scopeKey === key &&
        owned.profileId === profileId,
    );
    for (const [selectionId, owned] of matching) {
      this.handles.delete(selectionId);
      await owned.handle.dispose();
    }
    // Derive the marker from the handles that still exist after disposal. A
    // replacement opened while the old runtime was closing keeps its marker.
    const stillOwned = [...this.handles.values()].some(
      (owned) => owned.scopeKey === key && owned.profileId === profileId,
    );
    this.connectedProfileIds.update((current) => {
      if (current.has(profileId) === stillOwned) return current;
      const next = new Set(current);
      if (stillOwned) next.add(profileId);
      else next.delete(profileId);
      return next;
    });
  }

  /**
   * The one shared principal invalidation path. A principal change clears the
   * old dialog and its credentials; an emission for the principal that already
   * owns the scope leaves that newer scope alone.
   */
  private invalidateForPrincipal(principal: string): void {
    const current = this.scopeState();
    if (!current || current.principal === principal) return;
    void this.reset();
  }

  private settleTransientState(): void {
    if (this.operations.size) return;
    this.stage.set(undefined);
    this.message.set(undefined);
    this.error.set(undefined);
    this.discovery.set(undefined);
    this.discoveryState.set('idle');
  }

  private fail(message: string): void {
    this.message.set(undefined);
    this.error.set(message);
  }
}

/** Re-exported so the app can register this catalog token from one import. */
export { BROWSER_PROVIDER_FACTORIES };
