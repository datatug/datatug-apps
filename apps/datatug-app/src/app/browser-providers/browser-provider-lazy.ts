import type {
  BrowserProviderCandidate,
  BrowserProviderConnectRequest,
  BrowserProviderConnectionRequest,
  BrowserProviderDiscoveredResource,
  BrowserProviderFactory,
} from '@datatug/browser-provider';
import type { BrowserProviderDefinition } from './browser-provider-definitions';

/**
 * An explicit, trusted module loader. The registry always hands in a literal
 * `() => import('./browser-provider-….factory')`; nothing here builds a module
 * path from user input or imports an all-providers barrel.
 */
export type BrowserProviderFactoryLoader = () => Promise<BrowserProviderFactory>;

function abortError(title: string): Error {
  const error = new Error(`The ${title} operation was cancelled.`);
  error.name = 'AbortError';
  return error;
}

/** Never echoes a loader error: a dynamic-import failure may carry a URL. */
function loadFailure(title: string): Error {
  return new Error(`The ${title} provider could not be loaded in this browser.`);
}

function validFactory(
  loaded: BrowserProviderFactory,
  definition: BrowserProviderDefinition,
): boolean {
  if (!loaded || loaded.id !== definition.id) return false;
  if (typeof loaded.testConnection !== 'function') return false;
  if (typeof loaded.connect !== 'function') return false;
  if (definition.discovery === 'resources' && typeof loaded.discover !== 'function')
    return false;
  return true;
}

/**
 * A metadata-only factory facade for one production provider.
 *
 * Only the selected provider's factory module is imported, and only when an
 * action is invoked. The import promise is cached (never a session or
 * credential); a failed import is forgotten so a later action can retry.
 * Aborting an action settles its own promise without waiting for the import and
 * guarantees the real factory is never called for that action.
 */
export function lazyBrowserProvider(
  definition: BrowserProviderDefinition,
  loader: BrowserProviderFactoryLoader,
): BrowserProviderFactory {
  let pending: Promise<BrowserProviderFactory> | undefined;

  const factory = (): Promise<BrowserProviderFactory> => {
    if (!pending) {
      const attempt = Promise.resolve()
        .then(loader)
        .then((loaded) => {
          if (!validFactory(loaded, definition))
            throw loadFailure(definition.title);
          return loaded;
        });
      pending = attempt;
      // Retry only a failed load; a successful module import stays cached for
      // every concurrent and later action.
      void attempt.catch(() => {
        if (pending === attempt) pending = undefined;
      });
    }
    return pending;
  };

  const loadFor = (
    signal: AbortSignal,
  ): Promise<BrowserProviderFactory> => {
    if (signal.aborted) return Promise.reject(abortError(definition.title));
    const loading = factory();
    return new Promise((resolve, reject) => {
      let settled = false;
      const onAbort = (): void => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        reject(abortError(definition.title));
      };
      const finish = (settle: () => void): void => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        settle();
      };
      signal.addEventListener('abort', onAbort, { once: true });
      loading.then(
        (loaded) => finish(() => resolve(loaded)),
        () => finish(() => reject(loadFailure(definition.title))),
      );
    });
  };

  const run = async <T>(
    signal: AbortSignal,
    action: (loaded: BrowserProviderFactory) => Promise<T>,
  ): Promise<T> => {
    const loaded = await loadFor(signal);
    // A late abort must never let a cancelled action reach the real factory.
    if (signal.aborted) throw abortError(definition.title);
    return action(loaded);
  };

  const facade: BrowserProviderFactory = {
    ...definition,
    testConnection: (
      request: BrowserProviderConnectionRequest,
    ): Promise<void> =>
      run(request.signal, (loaded) => loaded.testConnection(request)),
    connect: (
      request: BrowserProviderConnectRequest,
    ): Promise<BrowserProviderCandidate> =>
      run(request.signal, (loaded) => loaded.connect(request)),
    ...(definition.discovery === 'resources'
      ? {
          discover: (
            request: BrowserProviderConnectionRequest,
          ): Promise<readonly BrowserProviderDiscoveredResource[]> =>
            run(request.signal, (loaded) => {
              if (!loaded.discover) throw loadFailure(definition.title);
              return loaded.discover(request);
            }),
        }
      : {}),
  };
  return Object.freeze(facade);
}
