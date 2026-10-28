import type {
  BrowserProviderCandidate,
  BrowserProviderConfiguredMetadataKind,
  BrowserProviderConnectRequest,
  BrowserProviderConnectionRequest,
  BrowserProviderDiscoveredResource,
  BrowserProviderFactory,
} from './browser-provider-factory';
import type {
  BrowserProviderQueryExecutor,
  BrowserProviderQueryPage,
} from './browser-provider-contract';

export interface ControlledBrowserProviderOptions {
  readonly id?: string;
  readonly discovery?: boolean;
  readonly resources?: readonly BrowserProviderDiscoveredResource[];
  /**
   * Registers the provider as requiring configured metadata (no discovery),
   * exactly like the real configured Supabase/libSQL providers.
   */
  readonly configuredMetadata?: BrowserProviderConfiguredMetadataKind;
}

export interface ControlledBrowserProviderState {
  readonly testCalls: BrowserProviderConnectionRequest[];
  readonly discoverCalls: BrowserProviderConnectionRequest[];
  readonly connectCalls: BrowserProviderConnectRequest[];
  readonly candidates: BrowserProviderCandidate[];
  readonly querySignals: AbortSignal[];
  readonly queryPages: BrowserProviderQueryPage[];
  testGate: Promise<void> | undefined;
  discoverGate: Promise<readonly BrowserProviderDiscoveredResource[]> | undefined;
  connectGate: Promise<BrowserProviderCandidate> | undefined;
  testFailure: unknown;
  discoverFailure: unknown;
  connectFailure: unknown;
  resources: readonly BrowserProviderDiscoveredResource[];
  executorDisposals: number;
  candidateDisposals: number;
}

export interface ControlledBrowserProvider {
  readonly factory: BrowserProviderFactory;
  readonly state: ControlledBrowserProviderState;
  readonly executor: BrowserProviderQueryExecutor;
}

export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

export const controlledDiscoveredResources: readonly BrowserProviderDiscoveredResource[] =
  Object.freeze([
    Object.freeze({
      resource: 'products',
      label: 'Product catalogue',
      schema: Object.freeze({
        tables: Object.freeze([
          Object.freeze({
            name: 'products',
            fields: Object.freeze(['id', 'name', 'price']),
          }),
        ]),
      }),
    }),
    Object.freeze({
      resource: 'orders',
      label: 'Orders',
      schema: Object.freeze({
        tables: Object.freeze([
          Object.freeze({
            name: 'orders',
            fields: Object.freeze(['id', 'product_id', 'quantity']),
          }),
        ]),
      }),
    }),
  ]);

/**
 * A deliberately test-only provider double. It is never registered by the
 * library; specs use it to prove the coordinator and dialog seam before real
 * vendor factories are pinned.
 */
export function controlledBrowserProvider(
  options: ControlledBrowserProviderOptions = {},
): ControlledBrowserProvider {
  const state: ControlledBrowserProviderState = {
    testCalls: [],
    discoverCalls: [],
    connectCalls: [],
    candidates: [],
    querySignals: [],
    queryPages: [],
    testGate: undefined,
    discoverGate: undefined,
    connectGate: undefined,
    testFailure: undefined,
    discoverFailure: undefined,
    connectFailure: undefined,
    resources: options.resources ?? controlledDiscoveredResources,
    executorDisposals: 0,
    candidateDisposals: 0,
  };

  const executor: BrowserProviderQueryExecutor = {
    async queryWithSignal(_query, signal) {
      state.querySignals.push(signal);
      const page = state.queryPages.shift();
      if (page) return page;
      return new Promise<BrowserProviderQueryPage>((_resolve, reject) => {
        signal.addEventListener(
          'abort',
          () => {
            const error = new Error('The controlled provider query was cancelled.');
            error.name = 'AbortError';
            reject(error);
          },
          { once: true },
        );
      });
    },
    async dispose() {
      state.executorDisposals++;
    },
    capabilities: { structuredTugQL: true, pagination: 'cursor', maxRows: 100 },
  };

  const factory: BrowserProviderFactory = {
    id: options.id ?? 'test-db',
    title: 'Test Database',
    summary: 'A controlled test database.',
    credentials: [
      { id: 'username', label: 'Username', secret: false, required: true },
      { id: 'password', label: 'Password', secret: true, required: true },
    ],
    resource: {
      resourceLabel: 'Database',
      tableLabel: 'Table',
      fieldLabel: 'Field',
      resourcePlaceholder: 'products',
    },
    ...(options.discovery === false || options.configuredMetadata
      ? {}
      : { discovery: 'resources' as const }),
    ...(options.configuredMetadata
      ? { configuredMetadata: options.configuredMetadata }
      : {}),
    capabilities: { structuredTugQL: true, pagination: 'cursor' },
    async testConnection(request) {
      state.testCalls.push(request);
      if (state.testGate) await state.testGate;
      if (state.testFailure) throw state.testFailure;
    },
    ...(options.discovery === false || options.configuredMetadata
      ? {}
      : {
          async discover(request: BrowserProviderConnectionRequest) {
            state.discoverCalls.push(request);
            if (state.discoverGate) return state.discoverGate;
            if (state.discoverFailure) throw state.discoverFailure;
            return state.resources;
          },
        }),
    async connect(request) {
      state.connectCalls.push(request);
      if (state.connectGate) return state.connectGate;
      if (state.connectFailure) throw state.connectFailure;
      return candidate();
    },
  };

  function candidate(): BrowserProviderCandidate {
    const created: BrowserProviderCandidate = {
      executor: { ...executor },
      async dispose() {
        state.candidateDisposals++;
      },
    };
    state.candidates.push(created);
    return created;
  }

  return { factory, state, executor };
}
