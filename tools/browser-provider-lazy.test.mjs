import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, it } from 'node:test';

const appRoot =
  process.cwd().endsWith('datatug-apps') ? process.cwd() : join(process.cwd(), '../..');
const providerDir = join(appRoot, 'apps/datatug-app/src/app/browser-providers');

const { lazyBrowserProvider } = await import(
  join(providerDir, 'browser-provider-lazy.ts')
);
const {
  couchDbBrowserProviderDefinition,
  libsqlBrowserProviderDefinition,
  postgrestBrowserProviderDefinition,
  supabaseBrowserProviderDefinition,
} = await import(join(providerDir, 'browser-provider-definitions.ts'));

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function metadata(id, extra = {}) {
  return {
    id,
    title: `Provider ${id}`,
    summary: `Read a ${id} database.`,
    credentials: [
      { id: 'token', label: 'Token', secret: true, required: true },
    ],
    resource: {
      resourceLabel: 'Table',
      tableLabel: 'Table',
      fieldLabel: 'Column',
    },
    capabilities: { structuredTugQL: true, pagination: 'cursor', maxLimit: 1000 },
    ...extra,
  };
}

function fakeFactory(id, extra = {}) {
  const calls = [];
  return {
    ...metadata(id, extra),
    calls,
    testConnection: async function testConnection(request) {
      this.calls.push({ kind: 'test', request, receiver: this });
    },
    connect: async function connect(request) {
      this.calls.push({ kind: 'connect', request, receiver: this });
      return { executor: {} };
    },
    discover: async function discover(request) {
      this.calls.push({ kind: 'discover', request, receiver: this });
      return [];
    },
  };
}

function trackedSignal() {
  const listeners = new Set();
  let aborted = false;
  return {
    get aborted() {
      return aborted;
    },
    addEventListener(type, listener) {
      if (type === 'abort') listeners.add(listener);
    },
    removeEventListener(type, listener) {
      if (type === 'abort') listeners.delete(listener);
    },
    abort() {
      if (aborted) return;
      aborted = true;
      for (const listener of [...listeners]) listener();
    },
    get listenerCount() {
      return listeners.size;
    },
  };
}

const controllers = [];
function controller() {
  const value = new AbortController();
  controllers.push(value);
  return value;
}

afterEach(() => {
  controllers.splice(0);
});

describe('lazy browser provider facade', () => {
  it('never loads a factory while metadata is listed', async () => {
    let loads = 0;
    const definitions = [metadata('first'), metadata('second'), metadata('third')];
    const facades = definitions.map((definition) =>
      lazyBrowserProvider(definition, async () => {
        loads += 1;
        return fakeFactory(definition.id);
      }),
    );
    assert.deepEqual(
      facades.map((facade) => facade.id),
      ['first', 'second', 'third'],
    );
    assert.deepEqual(
      facades.map((facade) => facade.title),
      ['Provider first', 'Provider second', 'Provider third'],
    );
    assert.equal(loads, 0);
  });

  it('loads only the selected provider module', async () => {
    let firstLoads = 0;
    let secondLoads = 0;
    const first = lazyBrowserProvider(metadata('first'), async () => {
      firstLoads += 1;
      return fakeFactory('first');
    });
    const second = lazyBrowserProvider(metadata('second'), async () => {
      secondLoads += 1;
      return fakeFactory('second');
    });

    await first.testConnection({ signal: controller().signal });
    assert.equal(firstLoads, 1);
    assert.equal(secondLoads, 0);

    await second.testConnection({ signal: controller().signal });
    assert.equal(firstLoads, 1);
    assert.equal(secondLoads, 1);
  });

  it('shares one successful module import across concurrent actions', async () => {
    const loaded = deferred();
    let loads = 0;
    const factory = fakeFactory('shared');
    const lazy = lazyBrowserProvider(metadata('shared'), () => {
      loads += 1;
      return loaded.promise;
    });

    const first = lazy.testConnection({ signal: controller().signal });
    const second = lazy.connect({ signal: controller().signal });
    await tick();
    assert.equal(loads, 1);

    loaded.resolve(factory);
    await Promise.all([first, second]);
    assert.equal(loads, 1);
    assert.deepEqual(
      factory.calls.map((call) => call.kind),
      ['test', 'connect'],
    );
  });

  it('retries a failed import and never echoes the loader error', async () => {
    let loads = 0;
    const lazy = lazyBrowserProvider(metadata('retry'), async () => {
      loads += 1;
      if (loads === 1) throw new Error('load failed for https://secret.example/?token=abc');
      return fakeFactory('retry');
    });

    await assert.rejects(
      lazy.testConnection({ signal: controller().signal }),
      (error) => {
        assert.equal(error.name, 'Error');
        assert.match(error.message, /could not be loaded/u);
        assert.doesNotMatch(error.message, /secret|token=abc|https:/u);
        return true;
      },
    );
    await lazy.testConnection({ signal: controller().signal });
    assert.equal(loads, 2);
  });

  it('keeps the real factory receiver when forwarding each request', async () => {
    const factory = fakeFactory('receiver');
    const request = { signal: controller().signal, endpoint: 'https://example.test' };
    const lazy = lazyBrowserProvider(metadata('receiver'), async () => factory);

    await lazy.testConnection(request);
    await lazy.connect(request);
    assert.equal(factory.calls.length, 2);
    for (const call of factory.calls) {
      assert.equal(call.receiver, factory);
      assert.equal(call.request, request);
    }
  });

  it('keeps discover absent unless the definition declares discovery', async () => {
    let loads = 0;
    const manual = lazyBrowserProvider(metadata('manual'), async () => {
      loads += 1;
      return fakeFactory('manual');
    });
    assert.equal('discover' in manual, false);
    assert.equal(manual.discover, undefined);
    assert.equal(loads, 0);

    const discovered = lazyBrowserProvider(
      metadata('discovered', { discovery: 'resources' }),
      async () => {
        loads += 1;
        return fakeFactory('discovered', { discovery: 'resources' });
      },
    );
    assert.equal(typeof discovered.discover, 'function');
    assert.equal(loads, 0);
    assert.deepEqual(
      await discovered.discover({ signal: controller().signal }),
      [],
    );
    assert.equal(loads, 1);
  });

  it('refuses a pre-aborted action without loading the factory', async () => {
    let loads = 0;
    const lazy = lazyBrowserProvider(metadata('aborted'), async () => {
      loads += 1;
      return fakeFactory('aborted');
    });
    const aborted = controller();
    aborted.abort();

    await assert.rejects(lazy.testConnection({ signal: aborted.signal }), {
      name: 'AbortError',
    });
    await assert.rejects(lazy.connect({ signal: aborted.signal }), {
      name: 'AbortError',
    });
    assert.equal(loads, 0);
  });

  it('aborts during the import, cleans up listeners and never calls the factory', async () => {
    const loaded = deferred();
    const factory = fakeFactory('late');
    let loads = 0;
    const lazy = lazyBrowserProvider(metadata('late'), () => {
      loads += 1;
      return loaded.promise;
    });
    const signal = trackedSignal();

    const cancelled = lazy.testConnection({ signal });
    await tick();
    assert.equal(loads, 1);
    assert.equal(signal.listenerCount, 1);

    signal.abort();
    await assert.rejects(cancelled, { name: 'AbortError' });
    assert.equal(signal.listenerCount, 0);

    // The dynamic import may finish, but a cancelled request must not act.
    loaded.resolve(factory);
    await tick();
    assert.equal(factory.calls.length, 0);
    assert.equal(signal.listenerCount, 0);

    // A later action on the same provider still succeeds from the cached module.
    await lazy.testConnection({ signal: controller().signal });
    assert.equal(loads, 1);
    assert.equal(factory.calls.length, 1);
  });

  it('lets another waiter succeed when one concurrent action aborts', async () => {
    const loaded = deferred();
    const factory = fakeFactory('mixed');
    const lazy = lazyBrowserProvider(metadata('mixed'), () => loaded.promise);
    const cancelledSignal = trackedSignal();

    const cancelled = lazy.testConnection({ signal: cancelledSignal });
    const successful = lazy.connect({ signal: controller().signal });
    cancelledSignal.abort();
    await assert.rejects(cancelled, { name: 'AbortError' });
    assert.equal(cancelledSignal.listenerCount, 0);

    loaded.resolve(factory);
    await successful;
    assert.deepEqual(
      factory.calls.map((call) => call.kind),
      ['connect'],
    );
  });
});

describe('shared browser provider definitions', () => {
  it('enumerates the real metadata registry without loading a vendor factory', async () => {
    const definitions = [
      couchDbBrowserProviderDefinition,
      postgrestBrowserProviderDefinition,
      supabaseBrowserProviderDefinition,
      libsqlBrowserProviderDefinition,
    ];
    let loads = 0;
    const facades = definitions.map((definition) =>
      lazyBrowserProvider(definition, async () => {
        loads += 1;
        return fakeFactory(definition.id, {
          ...(definition.discovery ? { discovery: definition.discovery } : {}),
        });
      }),
    );
    assert.deepEqual(
      facades.map((factory) => factory.id),
      ['couchdb', 'postgrest', 'supabase', 'libsql'],
    );
    for (const factory of facades) {
      assert.equal(typeof factory.testConnection, 'function');
      assert.equal(typeof factory.connect, 'function');
    }
    assert.equal(typeof facades[0].discover, 'function');
    assert.equal(typeof facades[1].discover, 'function');
    assert.equal(facades[2].discover, undefined);
    assert.equal(facades[3].discover, undefined);
    assert.equal(loads, 0);
  });

  it('exposes the exact user copy and declared capabilities', () => {
    assert.deepEqual(
      [
        couchDbBrowserProviderDefinition.id,
        postgrestBrowserProviderDefinition.id,
        supabaseBrowserProviderDefinition.id,
        libsqlBrowserProviderDefinition.id,
      ],
      ['couchdb', 'postgrest', 'supabase', 'libsql'],
    );
    assert.equal(couchDbBrowserProviderDefinition.discovery, 'resources');
    assert.equal(postgrestBrowserProviderDefinition.discovery, 'resources');
    assert.equal(supabaseBrowserProviderDefinition.discovery, undefined);
    assert.equal(libsqlBrowserProviderDefinition.discovery, undefined);
    assert.equal(
      supabaseBrowserProviderDefinition.configuredMetadata,
      'postgrest-known-relation',
    );
    assert.equal(
      libsqlBrowserProviderDefinition.configuredMetadata,
      'libsql-known-relation',
    );
    for (const definition of [
      couchDbBrowserProviderDefinition,
      postgrestBrowserProviderDefinition,
      supabaseBrowserProviderDefinition,
      libsqlBrowserProviderDefinition,
    ]) {
      assert.equal(definition.capabilities.structuredTugQL, true);
      assert.equal(definition.capabilities.pagination, 'cursor');
      assert.equal(definition.capabilities.maxLimit, 1000);
    }
    assert.equal(
      couchDbBrowserProviderDefinition.summary,
      'Read existing Apache CouchDB documents in this browser. Enter the address of one database; only that database and its one collection are read, and ordered queries use an existing complete JSON index. Credentials stay in this page session.',
    );
  });

  it('does not eagerly import any factory from the production registry', () => {
    const registry = readFileSync(
      join(providerDir, 'browser-provider-factories.ts'),
      'utf8',
    );
    assert.doesNotMatch(
      registry,
      /^import[^;]*from '\.\/browser-provider-[a-z]+\.factory';/mu,
    );
    for (const name of ['couchdb', 'postgrest', 'supabase', 'libsql'])
      assert.match(
        registry,
        new RegExp(`import\\('\\./browser-provider-${name}\\.factory'\\)`, 'u'),
      );
  });
});
