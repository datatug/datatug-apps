import { describe, expect, it } from 'vitest';
import { BrowserProviderRuntimeRegistry } from './browser-provider-runtime.service';
import {
  normalizeBrowserProviderProfile,
  type BrowserProviderProfileDefinition,
  type BrowserProviderScope,
} from './browser-provider-profile';
import {
  cloneBrowserProviderRuntimeBinding,
  type BrowserProviderQueryExecutor,
  type BrowserProviderQueryPage,
  type BrowserProviderRuntimeBinding,
} from './browser-provider-contract';
import { BrowserProviderQueryService } from './browser-provider-query.service';
import { QueryType, type IQueryDef, type ITextQueryRequest } from '../models/definition/query-def';
import type { QueryDispatchPlan, QueryDispatchRequest } from './query-dispatch';

const profileDefinition = (
  overrides: Partial<BrowserProviderProfileDefinition> = {},
): BrowserProviderProfileDefinition => ({
  id: 'browser-provider-33333333-3333-3333-3333-333333333333',
  providerId: 'meilisearch',
  endpoint: 'https://search.example.test',
  resource: 'products',
  schema: { tables: [{ name: 'products', fields: ['id', 'title'] }] },
  ...overrides,
});

const scope = (overrides: Partial<BrowserProviderScope> = {}): BrowserProviderScope => ({
  principal: 'alice',
  projectRef: { storeId: 'github.com', projectId: 'acme/datatug' },
  environment: 'dev',
  ...overrides,
});

const executor = (): BrowserProviderQueryExecutor => ({
  queryWithSignal: async () => ({
    records: [{ key: { collection: 'products', id: '1' } as never, exists: true, data: { id: 1, title: 'One' } }],
  }),
} as unknown as BrowserProviderQueryExecutor);

const queryDefinition = (limit = 10): IQueryDef => ({
  id: 'queries/products',
  title: 'Products',
  request: {
    queryType: QueryType.TugQL,
    representation: 'yaml',
    text: `from: {name: products}\nlimit: ${limit}`,
  } as ITextQueryRequest,
  recordsets: [{
    name: 'products',
    columns: [
      { name: 'id', type: 'integer' },
      { name: 'title', type: 'string' },
    ],
  }],
});

const queryRequest = (limit = 10): QueryDispatchRequest => ({
  projectRef: scope().projectRef,
  principal: scope().principal,
  environment: scope().environment,
  queryId: queryDefinition(limit).id,
  definition: queryDefinition(limit),
  target: { kind: 'browser-provider' },
});

const queryPlan = (
  binding: BrowserProviderRuntimeBinding,
  limit = 10,
): QueryDispatchPlan => ({
  projectRef: scope().projectRef,
  definition: queryDefinition(limit),
  target: { kind: 'browser-provider' },
  browserProviderRuntime: binding,
  environment: scope().environment,
});

const rows = (from: number, count: number): Record<string, unknown>[] =>
  Array.from({ length: count }, (_, offset) => ({
    id: from + offset,
    title: `row-${from + offset}`,
  }));

const queryPage = (
  records: readonly Record<string, unknown>[],
  next?: number,
): BrowserProviderQueryPage => ({
  records: records.map((data) => ({
    key: [] as never,
    exists: true as const,
    data,
  })),
  ...(next !== undefined ? { nextCursor: { values: [next] } } : {}),
}) as BrowserProviderQueryPage;

const registryBinding = (
  registry: BrowserProviderRuntimeRegistry,
  handle: ReturnType<BrowserProviderRuntimeRegistry['register']>,
): BrowserProviderRuntimeBinding => {
  const binding = registry.resolve(handle.selectionId, scope());
  if (!binding) throw new Error('test runtime binding is missing');
  return binding;
};

const service = new BrowserProviderQueryService();

describe('browser provider runtime registry', () => {
  it('resolves a live runtime only inside its principal, project and environment', () => {
    const registry = new BrowserProviderRuntimeRegistry();
    const profile = normalizeBrowserProviderProfile(profileDefinition());
    const { selectionId } = registry.register({ scope: scope(), profile, executor: executor() });

    expect(registry.candidates(scope())).toEqual([{ selectionId, title: 'meilisearch · products' }]);
    expect(registry.resolve(selectionId, scope())?.profile.id).toBe(profile.id);
    for (const other of [
      scope({ principal: 'bob' }),
      scope({ environment: 'prod' }),
      scope({ projectRef: { storeId: 'github.com', projectId: 'other/datatug' } }),
    ]) {
      expect(registry.candidates(other)).toEqual([]);
      expect(registry.resolve(selectionId, other)).toBeUndefined();
    }
  });

  it('disposes a runtime so later lookups fail', async () => {
    const registry = new BrowserProviderRuntimeRegistry();
    const profile = normalizeBrowserProviderProfile(profileDefinition());
    const handle = registry.register({ scope: scope(), profile, executor: executor() });
    const revision = registry.revision();
    await handle.dispose();
    expect(registry.revision()).toBe(revision + 1);
    expect(registry.resolve(handle.selectionId, scope())).toBeUndefined();
    expect(registry.candidates(scope())).toEqual([]);
    await handle.dispose();
    expect(registry.revision()).toBe(revision + 1);
  });

  it('owns the shared adapter and disposes it exactly once on removal', async () => {
    const registry = new BrowserProviderRuntimeRegistry();
    const profile = normalizeBrowserProviderProfile(profileDefinition());
    const dispose = vi.fn(async () => undefined);
    const shared = { ...executor(), dispose } as BrowserProviderQueryExecutor;
    const handle = registry.register({ scope: scope(), profile, executor: shared });
    expect(registry.resolve(handle.selectionId, scope())?.executor).toBe(shared);
    // Lookups and queries do not own teardown; only removing the runtime does.
    expect(dispose).not.toHaveBeenCalled();
    const first = handle.dispose();
    const second = handle.dispose();
    await Promise.all([first, second]);
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(registry.resolve(handle.selectionId, scope())).toBeUndefined();
  });

  it('keeps every adapter published by an updated runtime for one removal', async () => {
    const registry = new BrowserProviderRuntimeRegistry();
    const profile = normalizeBrowserProviderProfile(profileDefinition());
    const firstDispose = vi.fn(async () => undefined);
    const secondDispose = vi.fn(async () => undefined);
    const handle = registry.register({
      scope: scope(),
      profile,
      executor: { ...executor(), dispose: firstDispose } as BrowserProviderQueryExecutor,
    });
    handle.update({
      scope: scope(),
      profile,
      executor: { ...executor(), dispose: secondDispose } as BrowserProviderQueryExecutor,
    });
    expect(registry.resolve(handle.selectionId, scope())?.executor.dispose).toBe(secondDispose);
    await handle.dispose();
    expect(firstDispose).toHaveBeenCalledTimes(1);
    expect(secondDispose).toHaveBeenCalledTimes(1);
  });

  it('refuses to move an existing runtime to another scope', () => {
    const registry = new BrowserProviderRuntimeRegistry();
    const profile = normalizeBrowserProviderProfile(profileDefinition());
    const handle = registry.register({ scope: scope(), profile, executor: executor() });
    expect(() => handle.update({
      scope: scope({ principal: 'bob' }),
      profile,
      executor: executor(),
    })).toThrow(/cannot move to another principal/u);
    expect(registry.resolve(handle.selectionId, scope())).toBeDefined();
    expect(registry.resolve(handle.selectionId, scope({ principal: 'bob' }))).toBeUndefined();
  });

  it('tightens rather than widens adapter-declared browser budgets', () => {
    const registry = new BrowserProviderRuntimeRegistry();
    const profile = normalizeBrowserProviderProfile(profileDefinition());
    const handle = registry.register({
      scope: scope(),
      profile,
      executor: executor(),
      capabilities: { maxRows: 10, maxPages: 2, maxBytes: 1024, maxLimit: 5, pagination: 'cursor' },
    });
    expect(registry.resolve(handle.selectionId, scope())?.capabilities).toEqual({
      maxRows: 10,
      maxPages: 2,
      maxBytes: 1024,
      maxLimit: 5,
      pagination: 'cursor',
    });
  });

  it('rejects a registration whose profile or scope is invalid', () => {
    const registry = new BrowserProviderRuntimeRegistry();
    expect(() => registry.register({
      scope: scope({ principal: '' }),
      profile: normalizeBrowserProviderProfile(profileDefinition()),
      executor: executor(),
    })).toThrow(/signed-in principal/u);
    expect(() => registry.register({
      scope: scope(),
      profile: { ...normalizeBrowserProviderProfile(profileDefinition()), providerId: 'Bad Provider' },
      executor: executor(),
    })).toThrow(/Invalid browser provider identity/u);
  });

  it('aborts every active provider call on removal even without an adapter dispose', async () => {
    const registry = new BrowserProviderRuntimeRegistry();
    const profile = normalizeBrowserProviderProfile(profileDefinition());
    const signals: AbortSignal[] = [];
    let calls = 0;
    const handle = registry.register({
      scope: scope(),
      profile,
      executor: {
        queryWithSignal: async (_query, signal) => {
          calls++;
          signals.push(signal);
          return new Promise<BrowserProviderQueryPage>((_resolve, reject) => {
            signal.addEventListener(
              'abort',
              () => reject(new DOMException('Cancelled', 'AbortError')),
              { once: true },
            );
          });
        },
      },
    });
    const binding = cloneBrowserProviderRuntimeBinding(registryBinding(registry, handle));
    expect(binding.lifetime).toBe(registryBinding(registry, handle).lifetime);
    const first = service.start(queryRequest(), queryPlan(binding));
    const second = service.start(queryRequest(), queryPlan(binding));
    await vi.waitFor(() => expect(calls).toBe(2));
    await handle.dispose();
    await expect(first.result).rejects.toMatchObject({ name: 'AbortError' });
    await expect(second.result).rejects.toMatchObject({ name: 'AbortError' });
    expect(signals).toHaveLength(2);
    expect(signals.every((signal) => signal.aborted)).toBe(true);
    await expect(first.getPage(1)).rejects.toMatchObject({ name: 'AbortError' });
    await expect(second.getPage(1)).rejects.toMatchObject({ name: 'AbortError' });
    expect(calls).toBe(2);
    await first.dispose();
    await second.dispose();
  });

  it('aborts an in-flight continuation and refuses new pages after runtime removal', async () => {
    const registry = new BrowserProviderRuntimeRegistry();
    const profile = normalizeBrowserProviderProfile(profileDefinition());
    let calls = 0;
    let continuationSignal: AbortSignal | undefined;
    const handle = registry.register({
      scope: scope(),
      profile,
      executor: {
        queryWithSignal: async (query, signal) => {
          calls++;
          if (!('startAfter' in query)) return queryPage(rows(0, 150), 150);
          continuationSignal = signal;
          return new Promise<BrowserProviderQueryPage>((_resolve, reject) => {
            signal.addEventListener(
              'abort',
              () => reject(new DOMException('Cancelled', 'AbortError')),
              { once: true },
            );
          });
        },
      },
    });
    const binding = registryBinding(registry, handle);
    const session = service.start(queryRequest(1000), queryPlan(binding, 1000));
    const result = await session.result;
    expect(result.hasMore).toBe(true);
    const pending = session.getPage(1);
    await vi.waitFor(() => expect(calls).toBe(2));
    await handle.dispose();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(continuationSignal?.aborted).toBe(true);
    await expect(session.getPage(2)).rejects.toMatchObject({ name: 'AbortError' });
    expect(calls).toBe(2);
    await session.dispose();
  });

  it('keeps other handles and cached rows alive across an update or another removal', async () => {
    const registry = new BrowserProviderRuntimeRegistry();
    const profile = normalizeBrowserProviderProfile(profileDefinition());
    const firstDispose = vi.fn(async () => undefined);
    const handleA = registry.register({
      scope: scope(),
      profile,
      executor: {
        dispose: firstDispose,
        queryWithSignal: async () => queryPage(rows(0, 1)),
      },
    });
    const handleB = registry.register({
      scope: scope(),
      profile,
      executor: {
        queryWithSignal: async () => queryPage(rows(100, 1)),
      },
    });
    const originalA = registryBinding(registry, handleA);
    const originalB = registryBinding(registry, handleB);
    const sessionB = service.start(queryRequest(), queryPlan(originalB));
    const resultB = await sessionB.result;
    expect(resultB.recordset.rows[0]?.[0]).toEqual({ type: 'integer', value: '100' });

    handleA.update({
      scope: scope(),
      profile,
      executor: { queryWithSignal: async () => queryPage(rows(200, 1)) },
    });
    expect(originalA.lifetime?.aborted).toBe(false);
    expect(originalB.lifetime?.aborted).toBe(false);
    expect(await sessionB.getPage(0)).toEqual(resultB.recordset.rows);

    const sessionA = service.start(
      queryRequest(),
      queryPlan(registryBinding(registry, handleA)),
    );
    const resultA = await sessionA.result;
    expect(resultA.recordset.rows[0]?.[0]).toEqual({ type: 'integer', value: '200' });

    await handleA.dispose();
    expect(firstDispose).toHaveBeenCalledTimes(1);
    expect(originalA.lifetime?.aborted).toBe(true);
    expect(originalB.lifetime?.aborted).toBe(false);
    expect(registry.resolve(handleA.selectionId, scope())).toBeUndefined();
    expect(registry.resolve(handleB.selectionId, scope())).toBeDefined();

    const laterB = service.start(
      queryRequest(),
      queryPlan(registryBinding(registry, handleB)),
    );
    const laterResultB = await laterB.result;
    expect(laterResultB.recordset.rows[0]?.[0]).toEqual({ type: 'integer', value: '100' });

    await sessionA.dispose();
    await sessionB.dispose();
    await laterB.dispose();
    await handleB.dispose();
  });
});
