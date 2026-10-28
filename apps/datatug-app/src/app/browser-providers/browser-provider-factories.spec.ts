import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { productionBrowserProviderFactories } from './browser-provider-factories';
import { couchDbBrowserProviderFactory } from './browser-provider-couchdb.factory';
import { libsqlBrowserProviderFactory } from './browser-provider-libsql.factory';
import { postgrestBrowserProviderFactory } from './browser-provider-postgrest.factory';
import { supabaseBrowserProviderFactory } from './browser-provider-supabase.factory';

const appRoot = existsSync(join(process.cwd(), 'apps/datatug-app'))
  ? join(process.cwd(), 'apps/datatug-app')
  : resolve(process.cwd(), '../..');
const source = (path: string): string => readFileSync(join(appRoot, path), 'utf8');

describe('production browser provider registration', () => {
  it('offers exactly the real CouchDB, PostgREST and configured Supabase/libSQL factories', () => {
    expect(productionBrowserProviderFactories.map((factory) => factory.id)).toEqual([
      'couchdb',
      'postgrest',
      'supabase',
      'libsql',
    ]);
    expect(productionBrowserProviderFactories).toContain(couchDbBrowserProviderFactory);
    expect(productionBrowserProviderFactories).toContain(postgrestBrowserProviderFactory);
    expect(productionBrowserProviderFactories).toContain(supabaseBrowserProviderFactory);
    expect(productionBrowserProviderFactories).toContain(libsqlBrowserProviderFactory);
    for (const factory of productionBrowserProviderFactories) {
      expect(factory.testConnection).toBeTypeOf('function');
      expect(factory.connect).toBeTypeOf('function');
      expect(factory.id).not.toMatch(/test|mock|fixture|preview/u);
    }
    // The two metadata-discovering providers keep their resource discovery;
    // the configured providers must never offer one.
    for (const factory of [couchDbBrowserProviderFactory, postgrestBrowserProviderFactory]) {
      expect(factory.discover).toBeTypeOf('function');
      expect(factory.discovery).toBe('resources');
      expect(factory.configuredMetadata).toBeUndefined();
    }
    expect(supabaseBrowserProviderFactory.discover).toBeUndefined();
    expect(supabaseBrowserProviderFactory.discovery).toBeUndefined();
    expect(supabaseBrowserProviderFactory.configuredMetadata).toBe(
      'postgrest-known-relation',
    );
    expect(libsqlBrowserProviderFactory.discover).toBeUndefined();
    expect(libsqlBrowserProviderFactory.discovery).toBeUndefined();
    expect(libsqlBrowserProviderFactory.configuredMetadata).toBe(
      'libsql-known-relation',
    );
    expect(productionBrowserProviderFactories.map((factory) => factory.id)).not.toContain(
      'test-db',
    );
    // The provider page budget is 1000; the caller's semantic total limit stays
    // a separate bound in the query service.
    for (const factory of productionBrowserProviderFactories)
      expect(factory.capabilities?.maxLimit).toBe(1000);
  });

  it('registers metadata the catalog contract accepts (a >300-char summary rejects the whole provider)', () => {
    for (const factory of productionBrowserProviderFactories) {
      expect(factory.id).toMatch(/^[a-z][a-z0-9-]{0,39}$/u);
      expect(factory.title.trim().length).toBeGreaterThan(0);
      expect(factory.title.length).toBeLessThanOrEqual(120);
      expect(factory.summary.trim().length).toBeGreaterThan(0);
      expect(factory.summary.length).toBeLessThanOrEqual(300);
    }
  });

  it('is wired into the production application bootstrap, not left at the empty default', () => {
    const bootstrap = source('src/main-application.ts');
    expect(bootstrap).toMatch(
      /provide:\s*BROWSER_PROVIDER_FACTORIES,\s*useValue:\s*productionBrowserProviderFactories/u,
    );
  });

  it('factories import the merged adapter packages rather than a browser test double', () => {
    const couch = source('src/app/browser-providers/browser-provider-couchdb.factory.ts');
    const postgrest = source(
      'src/app/browser-providers/browser-provider-postgrest.factory.ts',
    );
    const supabase = source(
      'src/app/browser-providers/browser-provider-supabase.factory.ts',
    );
    const libsql = source('src/app/browser-providers/browser-provider-libsql.factory.ts');
    expect(couch).toContain("from '@dal-go/dalgo2couchdb'");
    expect(postgrest).toContain("from '@dal-go/dalgo2postgrest'");
    expect(supabase).toContain('browser-provider-postgrest-auth');
    // The configured path must never call the adapter's metadata or discovery
    // APIs; it only uses queryWithSignal on the known relation.
    expect(supabase).not.toContain('.discover(');
    expect(supabase).not.toContain('.testConnection(');
    for (const factory of [couch, postgrest, supabase, libsql]) {
      expect(factory).not.toContain('browser-provider-factory.spec-helper');
      expect(factory).not.toContain('@sneat/testing');
      expect(factory).not.toMatch(/preview\s*[:=]\s*true/u);
    }
    // libSQL is the read-only native facade, never the managed write facade,
    // and it also reads one known relation instead of discovering metadata.
    expect(libsql).toContain('NativeLibSQLDatabase');
    expect(libsql).toContain('browser-provider-libsql-session');
    expect(libsql).not.toMatch(
      /import\s*\{[^}]*\bLibSQLDatabase\b[^}]*\}\s*from/iu,
    );
    expect(libsql).not.toContain('.discover(');
    expect(libsql).not.toContain('.testConnection(');
  });
});
