import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { productionBrowserProviderFactories } from './browser-provider-factories';
import { couchDbBrowserProviderFactory } from './browser-provider-couchdb.factory';
import { postgrestBrowserProviderFactory } from './browser-provider-postgrest.factory';

const appRoot = existsSync(join(process.cwd(), 'apps/datatug-app'))
  ? join(process.cwd(), 'apps/datatug-app')
  : resolve(process.cwd(), '../..');
const source = (path: string): string => readFileSync(join(appRoot, path), 'utf8');

describe('production browser provider registration', () => {
  it('offers exactly the real CouchDB and PostgREST factories', () => {
    expect(productionBrowserProviderFactories.map((factory) => factory.id)).toEqual([
      'couchdb',
      'postgrest',
    ]);
    expect(productionBrowserProviderFactories).toContain(couchDbBrowserProviderFactory);
    expect(productionBrowserProviderFactories).toContain(postgrestBrowserProviderFactory);
    for (const factory of productionBrowserProviderFactories) {
      expect(factory.testConnection).toBeTypeOf('function');
      expect(factory.connect).toBeTypeOf('function');
      expect(factory.discover).toBeTypeOf('function');
      expect(factory.discovery).toBe('resources');
      expect(factory.id).not.toMatch(/test|mock|fixture|preview/u);
    }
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
    expect(couch).toContain("from '@dal-go/dalgo2couchdb'");
    expect(postgrest).toContain("from '@dal-go/dalgo2postgrest'");
    for (const factory of [couch, postgrest]) {
      expect(factory).not.toContain('browser-provider-factory.spec-helper');
      expect(factory).not.toContain('@sneat/testing');
      expect(factory).not.toMatch(/preview\s*[:=]\s*true/u);
    }
  });
});
