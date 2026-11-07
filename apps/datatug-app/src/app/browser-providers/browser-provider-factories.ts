import type { BrowserProviderFactory } from '@datatug/browser-provider';
import {
  couchDbBrowserProviderDefinition,
  libsqlBrowserProviderDefinition,
  postgrestBrowserProviderDefinition,
  supabaseBrowserProviderDefinition,
} from './browser-provider-definitions';
import { lazyBrowserProvider } from './browser-provider-lazy';

/**
 * The real browser database providers this production app build offers.
 *
 * This is an immutable, explicit list: the library's own default token stays
 * empty, there is no preview/test flag, and no test double is registered by a
 * production build. Each entry exposes only metadata; its vendor factory module
 * is imported by an explicit trusted loader the first time Test, Connect or
 * Discover is used for that selected provider.
 */
export const productionBrowserProviderFactories: readonly BrowserProviderFactory[] =
  Object.freeze([
    lazyBrowserProvider(couchDbBrowserProviderDefinition, () =>
      import('./browser-provider-couchdb.factory').then(
        (module) => module.couchDbBrowserProviderFactory,
      ),
    ),
    lazyBrowserProvider(postgrestBrowserProviderDefinition, () =>
      import('./browser-provider-postgrest.factory').then(
        (module) => module.postgrestBrowserProviderFactory,
      ),
    ),
    lazyBrowserProvider(supabaseBrowserProviderDefinition, () =>
      import('./browser-provider-supabase.factory').then(
        (module) => module.supabaseBrowserProviderFactory,
      ),
    ),
    lazyBrowserProvider(libsqlBrowserProviderDefinition, () =>
      import('./browser-provider-libsql.factory').then(
        (module) => module.libsqlBrowserProviderFactory,
      ),
    ),
  ]);
