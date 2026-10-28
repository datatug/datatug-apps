import type { BrowserProviderFactory } from '@datatug/browser-provider';
import { couchDbBrowserProviderFactory } from './browser-provider-couchdb.factory';
import { libsqlBrowserProviderFactory } from './browser-provider-libsql.factory';
import { postgrestBrowserProviderFactory } from './browser-provider-postgrest.factory';
import { supabaseBrowserProviderFactory } from './browser-provider-supabase.factory';

/**
 * The real browser database providers this production app build offers.
 *
 * This is an immutable, explicit list: the library's own default token stays
 * empty, there is no preview/test flag, and no test double is registered by a
 * production build. Each factory owns its vendor adapter, credentials, metadata
 * and query calls.
 */
export const productionBrowserProviderFactories: readonly BrowserProviderFactory[] =
  Object.freeze([
    couchDbBrowserProviderFactory,
    postgrestBrowserProviderFactory,
    supabaseBrowserProviderFactory,
    libsqlBrowserProviderFactory,
  ]);
