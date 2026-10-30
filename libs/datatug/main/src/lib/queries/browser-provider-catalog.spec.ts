import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import {
  BROWSER_PROVIDER_FACTORIES,
  BrowserProviderCatalog,
} from './browser-provider-catalog';
import type { BrowserProviderFactory } from './browser-provider-factory';
import { controlledBrowserProvider } from './browser-provider-factory.spec-helper';

const provide = async (factories: readonly BrowserProviderFactory[]) => {
  await TestBed.configureTestingModule({
    providers: [{ provide: BROWSER_PROVIDER_FACTORIES, useValue: factories }],
  }).compileComponents();
  return TestBed.inject(BrowserProviderCatalog);
};

describe('BrowserProviderCatalog', () => {
  it('offers no provider when the app has not registered a factory', async () => {
    const catalog = await provide([]);
    expect(catalog.list()).toEqual([]);
  });

  it('exposes only safe catalog metadata, including an explicit discovery capability', async () => {
    const { factory } = controlledBrowserProvider();
    const catalog = await provide([factory]);
    const entry = catalog.entry('test-db');
    expect(entry).toEqual({
      id: 'test-db',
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
      capabilities: { structuredTugQL: true, pagination: 'cursor' },
      discovery: 'resources',
    });
    expect(catalog.factory('test-db')).toBe(factory);
    expect(JSON.stringify(entry)).not.toContain('queryWithSignal');
  });

  it('marks a provider without discovery as manual instead of pretending to discover', async () => {
    const { factory } = controlledBrowserProvider({ discovery: false });
    const catalog = await provide([factory]);
    expect(catalog.entry('test-db')?.discovery).toBe('none');
  });

  it('exposes a configured-metadata descriptor without a discovery action', async () => {
    const { factory } = controlledBrowserProvider({
      id: 'supabase',
      configuredMetadata: 'postgrest-known-relation',
    });
    const catalog = await provide([factory]);
    const entry = catalog.entry('supabase');
    expect(entry?.configuredMetadata).toBe('postgrest-known-relation');
    expect(entry?.discovery).toBe('none');
    expect(catalog.factory('supabase')).toBe(factory);
  });

  it('refuses a configured provider that also claims discovery', async () => {
    const base = controlledBrowserProvider({
      id: 'supabase',
      configuredMetadata: 'postgrest-known-relation',
    }).factory;
    const factory: BrowserProviderFactory = {
      ...base,
      discovery: 'resources',
      discover: async () => [],
    };
    await expect(provide([factory])).rejects.toThrow(
      /configured metadata must not advertise discovery/u,
    );
  });

  it('refuses duplicate ids and a discovery claim without a discovery call', async () => {
    const first = controlledBrowserProvider().factory;
    const second = controlledBrowserProvider().factory;
    await expect(provide([first, second])).rejects.toThrow(/registered twice/u);

    TestBed.resetTestingModule();
    const unsupported = controlledBrowserProvider().factory;
    unsupported.discover = undefined;
    await expect(provide([unsupported])).rejects.toThrow(
      /advertises discovery without/u,
    );
  });
});
