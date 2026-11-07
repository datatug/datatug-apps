import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { productionBrowserProviderFactories } from './browser-provider-factories';
import {
  couchDbBrowserProviderDefinition,
  libsqlBrowserProviderDefinition,
  postgrestBrowserProviderDefinition,
  supabaseBrowserProviderDefinition,
} from './browser-provider-definitions';

const appRoot = existsSync(join(process.cwd(), 'apps/datatug-app'))
  ? join(process.cwd(), 'apps/datatug-app')
  : resolve(process.cwd(), '../..');
const source = (path: string): string => readFileSync(join(appRoot, path), 'utf8');

describe('production browser provider registration', () => {
  it('offers exactly the real CouchDB, PostgREST and configured Supabase/libSQL providers', () => {
    expect(productionBrowserProviderFactories.map((factory) => factory.id)).toEqual([
      'couchdb',
      'postgrest',
      'supabase',
      'libsql',
    ]);
    for (const factory of productionBrowserProviderFactories) {
      expect(factory.testConnection).toBeTypeOf('function');
      expect(factory.connect).toBeTypeOf('function');
      expect(factory.id).not.toMatch(/test|mock|fixture|preview/u);
    }
    // The two metadata-discovering providers keep their resource discovery;
    // the configured providers must never offer one.
    for (const factory of productionBrowserProviderFactories.slice(0, 2)) {
      expect(factory.discover).toBeTypeOf('function');
      expect(factory.discovery).toBe('resources');
      expect(factory.configuredMetadata).toBeUndefined();
    }
    const supabase = productionBrowserProviderFactories[2];
    expect(supabase?.discover).toBeUndefined();
    expect(supabase?.discovery).toBeUndefined();
    expect(supabase?.configuredMetadata).toBe('postgrest-known-relation');
    const libsql = productionBrowserProviderFactories[3];
    expect(libsql?.discover).toBeUndefined();
    expect(libsql?.discovery).toBeUndefined();
    expect(libsql?.configuredMetadata).toBe('libsql-known-relation');
    // The provider page budget is 1000; the caller's semantic total limit stays
    // a separate bound in the query service.
    for (const factory of productionBrowserProviderFactories)
      expect(factory.capabilities?.maxLimit).toBe(1000);
  });

  it('renders the shared definitions verbatim without importing a factory eagerly', () => {
    expect(productionBrowserProviderFactories[0]).toMatchObject(
      couchDbBrowserProviderDefinition,
    );
    expect(productionBrowserProviderFactories[1]).toMatchObject(
      postgrestBrowserProviderDefinition,
    );
    expect(productionBrowserProviderFactories[2]).toMatchObject(
      supabaseBrowserProviderDefinition,
    );
    expect(productionBrowserProviderFactories[3]).toMatchObject(
      libsqlBrowserProviderDefinition,
    );
    const registry = source('src/app/browser-providers/browser-provider-factories.ts');
    // Factory modules are named only inside explicit dynamic imports.
    expect(registry).toMatch(
      /import\('\.\/browser-provider-couchdb\.factory'\)/u,
    );
    expect(registry).toMatch(
      /import\('\.\/browser-provider-postgrest\.factory'\)/u,
    );
    expect(registry).toMatch(
      /import\('\.\/browser-provider-supabase\.factory'\)/u,
    );
    expect(registry).toMatch(
      /import\('\.\/browser-provider-libsql\.factory'\)/u,
    );
    expect(registry).not.toMatch(
      /^import[^;]*from '\.\/browser-provider-[a-z]+\.factory';/mu,
    );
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
    expect(couch).toContain("from '@dalgo/dalgo2couchdb'");
    expect(postgrest).toContain("from '@dalgo/dalgo2postgrest'");
    expect(supabase).toContain('browser-provider-postgrest-auth');
    // The configured path must never call the adapter's metadata or discovery
    // APIs; it only uses queryWithSignal on the known relation.
    expect(supabase).not.toContain('.discover(');
    expect(supabase).not.toContain('.testConnection(');
    for (const factory of [couch, postgrest, supabase, libsql]) {
      expect(factory).not.toContain('browser-provider-factory.spec-helper');
      expect(factory).not.toContain('@sneat/testing');
      expect(factory).not.toMatch(/preview\s*[:=]\s*true/u);
      // The metadata lives in one shared definitions module; each real factory
      // spreads its matching definition instead of duplicating that copy.
      expect(factory).toMatch(/\.\.\.[a-zA-Z]+BrowserProviderDefinition,/u);
      expect(factory).toMatch(/from '\.\/browser-provider-definitions';/u);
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
