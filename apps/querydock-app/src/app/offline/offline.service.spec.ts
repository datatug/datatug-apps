import { TestBed } from '@angular/core/testing';
import { SwUpdate } from '@angular/service-worker';
import { Subject } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryDockOffline } from './offline.service';
import { sha256, OFFLINE_MANIFEST } from './cache';

describe('official worker update presentation', () => {
  const versions = new Subject<{ type: string }>(),
    unrecoverable = new Subject<{ reason: string }>();
  let meta: HTMLMetaElement;
  let originalServiceWorker: PropertyDescriptor | undefined;
  beforeEach(() => {
    originalServiceWorker = Object.getOwnPropertyDescriptor(
      navigator,
      'serviceWorker',
    );
    meta = document.createElement('meta');
    meta.name = 'querydock-offline-version';
    meta.content = 'a'.repeat(64);
    document.head.append(meta);
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    vi.stubGlobal('caches', { keys: async () => [] });
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        controller: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      },
    });
    TestBed.configureTestingModule({
      providers: [
        {
          provide: SwUpdate,
          useValue: { versionUpdates: versions, unrecoverable },
        },
      ],
    });
  });
  afterEach(() => {
    TestBed.resetTestingModule();
    meta.remove();
    vi.unstubAllGlobals();
    if (originalServiceWorker)
      Object.defineProperty(navigator, 'serviceWorker', originalServiceWorker);
    else Reflect.deleteProperty(navigator, 'serviceWorker');
  });
  it('offers a ready version without activation, reload or touching the editor', () => {
    const service = TestBed.inject(QueryDockOffline);
    expect(service.update()).toBe(false);
    versions.next({ type: 'VERSION_DETECTED' });
    expect(service.update()).toBe(false);
    versions.next({ type: 'VERSION_READY' });
    expect(service.update()).toBe(true);
    expect(service.state()).toBe('not-ready');
    // There is no activateUpdate/reload action in the readiness service; only the
    // App's complete-state receipt can authorize its explicit reload action.
    TestBed.resetTestingModule();
    service.update.set(false);
    versions.next({ type: 'VERSION_READY' });
    expect(service.update()).toBe(false);
  });
  it('reports installation/unrecoverable failures without clearing local storage', () => {
    const service = TestBed.inject(QueryDockOffline);
    versions.next({ type: 'VERSION_INSTALLATION_FAILED' });
    expect(service.state()).toBe('error');
    unrecoverable.next({ reason: 'A versioned file was removed' });
    expect(service.brokenVersion()).toBe(true);
    expect(service.state()).toBe('error');
  });
  it('does not claim readiness from registration, online status or a prior ready flag', async () => {
    const service = TestBed.inject(QueryDockOffline);
    expect(service.state()).toBe('not-ready');
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        controller: {},
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      },
    });
    service.state.set('ready');
    await service.check();
    expect(service.state()).toBe('not-ready');
  });
});

describe('startup failure readiness fencing', () => {
  it('invalidates an evicted SQLite asset and prevents an older cache check restoring Ready', async () => {
    const originalServiceWorker = Object.getOwnPropertyDescriptor(
      navigator,
      'serviceWorker',
    );
    const meta = document.createElement('meta');
    meta.name = 'querydock-offline-version';
    meta.content = 'a'.repeat(64);
    document.head.append(meta);
    let release: (value: string[]) => void = () => {
      /* Assigned below. */
    };
    const held = new Promise<string[]>((resolve) => {
      release = resolve;
    });
    const responses = new Map<string, Response>();
    const resources = await Promise.all(
      ['/sql/', '/_querydock/main-old.js', '/_querydock/sqlite3.wasm'].map(
        async (url) => {
          const bytes = new TextEncoder().encode(url);
          responses.set(location.origin + url, new Response(bytes));
          return { url, sha256: await sha256(bytes), bytes: bytes.length };
        },
      ),
    );
    responses.set(
      location.origin + OFFLINE_MANIFEST,
      new Response(
        JSON.stringify({
          format: 'querydock-offline-assets/1',
          version: 'a'.repeat(64),
          resources,
        }),
      ),
    );
    const keys = vi.fn().mockReturnValueOnce(held).mockResolvedValue([]);
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    vi.stubGlobal('caches', {
      keys,
      open: async () => ({
        match: async (url: string) => responses.get(url)?.clone(),
      }),
    });
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        controller: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      },
    });
    TestBed.configureTestingModule({
      providers: [{ provide: SwUpdate, useValue: null }],
    });
    try {
      const service = TestBed.inject(QueryDockOffline);
      Object.defineProperty(navigator, 'serviceWorker', {
        configurable: true,
        value: {
          controller: {},
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
        },
      });
      service.state.set('ready');
      for (const [engine, phase] of [
        ['sqlite', 'running'],
        ['sqlite', 'preparing'],
        ['sqlite', null],
        ['postgres', 'initializing'],
      ] as const) {
        await service.executionFailed(engine, phase);
        expect(service.state()).toBe('ready');
      }
      const older = service.check();
      await service.executionFailed('sqlite', 'initializing');
      expect(service.state()).toBe('not-ready');
      release(['older-valid-cache']);
      await older;
      expect(service.state()).toBe('not-ready');
    } finally {
      TestBed.resetTestingModule();
      meta.remove();
      vi.unstubAllGlobals();
      if (originalServiceWorker)
        Object.defineProperty(
          navigator,
          'serviceWorker',
          originalServiceWorker,
        );
      else Reflect.deleteProperty(navigator, 'serviceWorker');
    }
  });
});

describe('observed startup failure remains distinct from cached-byte completeness', () => {
  it('keeps intact bytes failed through check/prepare and clears only after a real SQLite success with matching version', async () => {
    const originalServiceWorker = Object.getOwnPropertyDescriptor(
      navigator,
      'serviceWorker',
    );
    const meta = document.createElement('meta');
    meta.name = 'querydock-offline-version';
    meta.content = 'a'.repeat(64);
    document.head.append(meta);
    const responses = new Map<string, Response>();
    const resources = await Promise.all(
      ['/sql/', '/_querydock/main-current.js', '/_querydock/sqlite3.wasm'].map(
        async (url) => {
          const bytes = new TextEncoder().encode(url);
          responses.set(location.origin + url, new Response(bytes));
          return { url, sha256: await sha256(bytes), bytes: bytes.length };
        },
      ),
    );
    responses.set(
      location.origin + OFFLINE_MANIFEST,
      new Response(
        JSON.stringify({
          format: 'querydock-offline-assets/1',
          version: 'a'.repeat(64),
          resources,
        }),
      ),
    );
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    vi.stubGlobal('caches', {
      keys: async () => ['current-version'],
      open: async () => ({
        match: async (url: string) => responses.get(url)?.clone(),
      }),
    });
    vi.stubGlobal(
      'fetch',
      async (url: string) =>
        responses.get(location.origin + url)?.clone() ??
        new Response(null, { status: 404 }),
    );
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        controller: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      },
    });
    TestBed.configureTestingModule({
      providers: [{ provide: SwUpdate, useValue: null }],
    });
    try {
      const service = TestBed.inject(QueryDockOffline);
      Object.defineProperty(navigator, 'serviceWorker', {
        configurable: true,
        value: {
          controller: {},
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
        },
      });
      await service.check();
      expect(service.state()).toBe('ready');
      await service.executionFailed('sqlite', 'initializing');
      expect(service.state()).toBe('error');
      await service.check();
      expect(service.state()).toBe('error');
      await service.prepare();
      expect(service.state()).toBe('error');
      await service.executionSucceeded('postgres');
      expect(service.state()).toBe('error');
      // An unrelated cached version cannot validate the current document, even
      // after a real engine retry has removed its observed-startup latch.
      responses.set(
        location.origin + OFFLINE_MANIFEST,
        new Response(
          JSON.stringify({
            format: 'querydock-offline-assets/1',
            version: 'b'.repeat(64),
            resources,
          }),
        ),
      );
      await service.executionSucceeded('sqlite');
      expect(service.state()).toBe('not-ready');
      responses.set(
        location.origin + OFFLINE_MANIFEST,
        new Response(
          JSON.stringify({
            format: 'querydock-offline-assets/1',
            version: 'a'.repeat(64),
            resources,
          }),
        ),
      );
      await service.check();
      expect(service.state()).toBe('ready');
    } finally {
      TestBed.resetTestingModule();
      meta.remove();
      vi.unstubAllGlobals();
      if (originalServiceWorker)
        Object.defineProperty(
          navigator,
          'serviceWorker',
          originalServiceWorker,
        );
      else Reflect.deleteProperty(navigator, 'serviceWorker');
    }
  });
});

describe('document suspension fences native cache operations', () => {
  let originalServiceWorker: PropertyDescriptor | undefined;
  let meta: HTMLMetaElement;
  const responses = new Map<string, Response>();
  beforeEach(async () => {
    originalServiceWorker = Object.getOwnPropertyDescriptor(
      navigator,
      'serviceWorker',
    );
    meta = document.createElement('meta');
    meta.name = 'querydock-offline-version';
    meta.content = 'a'.repeat(64);
    document.head.append(meta);
    responses.clear();
    const resources = await Promise.all(
      ['/sql/', '/_querydock/main-current.js', '/_querydock/sqlite3.wasm'].map(
        async (url) => {
          const bytes = new TextEncoder().encode(url);
          responses.set(location.origin + url, new Response(bytes));
          return { url, sha256: await sha256(bytes), bytes: bytes.length };
        },
      ),
    );
    responses.set(
      location.origin + OFFLINE_MANIFEST,
      new Response(
        JSON.stringify({
          format: 'querydock-offline-assets/1',
          version: meta.content,
          resources,
        }),
      ),
    );
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        controller: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      },
    });
    TestBed.configureTestingModule({
      providers: [{ provide: SwUpdate, useValue: null }],
    });
  });
  afterEach(() => {
    TestBed.resetTestingModule();
    meta.remove();
    vi.unstubAllGlobals();
    if (originalServiceWorker)
      Object.defineProperty(navigator, 'serviceWorker', originalServiceWorker);
    else Reflect.deleteProperty(navigator, 'serviceWorker');
  });
  function currentCache() {
    const match = vi.fn(async (url: string) => responses.get(url)?.clone());
    const open = vi.fn(async () => ({ match }));
    const keys = vi.fn(async () => ['current-version']);
    vi.stubGlobal('caches', { keys, open });
    return { keys, open, match };
  }
  it('updates connectivity without starting native cache operations from Ready', async () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    try {
      const { keys, open, match } = currentCache();
      const service = TestBed.inject(QueryDockOffline);
      Object.defineProperty(navigator.serviceWorker, 'controller', {
        value: {},
        configurable: true,
      });
      await service.check();
      expect(service.state()).toBe('ready');
      responses.delete(location.origin + '/_querydock/sqlite3.wasm');
      keys.mockClear();
      open.mockClear();
      match.mockClear();
      for (const connected of [false, true]) {
        online.mockReturnValue(connected);
        window.dispatchEvent(new Event(connected ? 'online' : 'offline'));
        expect(service.online()).toBe(connected);
        expect(service.state()).toBe('ready');
        expect(keys).not.toHaveBeenCalled();
        expect(open).not.toHaveBeenCalled();
        expect(match).not.toHaveBeenCalled();
      }
      await service.check();
      expect(keys).toHaveBeenCalledTimes(1);
      expect(open).toHaveBeenCalledTimes(1);
      expect(service.state()).toBe('not-ready');
    } finally {
      online.mockRestore();
    }
  });
  it.each(['explicit', 'controllerchange', 'BFCache'] as const)(
    'still detects evicted assets through %s verification',
    async (trigger) => {
      const worker = new EventTarget();
      Object.defineProperty(worker, 'controller', {
        value: null,
        configurable: true,
      });
      Object.defineProperty(navigator, 'serviceWorker', {
        configurable: true,
        value: worker,
      });
      const { keys, open } = currentCache();
      const service = TestBed.inject(QueryDockOffline);
      Object.defineProperty(worker, 'controller', {
        value: {},
        configurable: true,
      });
      await service.check();
      expect(service.state()).toBe('ready');
      responses.delete(location.origin + '/_querydock/sqlite3.wasm');
      keys.mockClear();
      open.mockClear();
      const check = vi.spyOn(service, 'check');
      try {
        if (trigger === 'explicit') void service.check();
        else if (trigger === 'controllerchange')
          worker.dispatchEvent(new Event('controllerchange'));
        else {
          window.dispatchEvent(new Event('pagehide'));
          window.dispatchEvent(
            Object.assign(new Event('pageshow'), { persisted: true }),
          );
        }
        expect(check).toHaveBeenCalledTimes(1);
        const operation = check.mock.results[0];
        if (operation?.type !== 'return')
          throw new Error('Expected the real verification operation.');
        await operation.value;
        expect(keys).toHaveBeenCalledTimes(1);
        expect(open).toHaveBeenCalledTimes(1);
        expect(service.state()).toBe('not-ready');
      } finally {
        check.mockRestore();
      }
    },
  );
  it.each(['keys', 'match'] as const)(
    'does not continue a held %s after pagehide and revalidates the surviving service on BFCache return',
    async (stage) => {
      let release = () => {
        /* Assigned below. */
      };
      let reached = () => {
        /* Assigned below. */
      };
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      const entered = new Promise<void>((resolve) => {
        reached = resolve;
      });
      let first = true;
      const match = vi.fn(async (url: string) => {
        const response = responses.get(url)?.clone();
        if (first && stage === 'match') {
          first = false;
          reached();
          await held;
        }
        return response;
      });
      const open = vi.fn(async () => ({ match }));
      const keys = vi.fn(async () => {
        if (first && stage === 'keys') {
          first = false;
          reached();
          await held;
        }
        return ['current-version'];
      });
      vi.stubGlobal('caches', { keys, open });
      const service = TestBed.inject(QueryDockOffline);
      Object.defineProperty(navigator.serviceWorker, 'controller', {
        value: {},
        configurable: true,
      });
      const checking = service.check();
      await entered;
      window.dispatchEvent(new Event('pagehide'));
      const calls = [
        keys.mock.calls.length,
        open.mock.calls.length,
        match.mock.calls.length,
      ];
      expect(service.state()).toBe('not-ready');
      await service.check();
      release();
      await checking;
      expect([
        keys.mock.calls.length,
        open.mock.calls.length,
        match.mock.calls.length,
      ]).toEqual(calls);
      expect(service.state()).toBe('not-ready');
      window.dispatchEvent(
        Object.assign(new Event('pageshow'), { persisted: true }),
      );
      await vi.waitFor(() => expect(service.state()).toBe('ready'));
      expect(TestBed.inject(QueryDockOffline)).toBe(service);
      expect(open.mock.calls.length).toBeGreaterThan(calls[1]);
      // BFCache recovery must retain the observed startup-failure latch.
      await service.executionFailed('sqlite', 'initializing');
      expect(service.state()).toBe('error');
      window.dispatchEvent(new Event('pagehide'));
      window.dispatchEvent(
        Object.assign(new Event('pageshow'), { persisted: true }),
      );
      await vi.waitFor(() => expect(service.state()).toBe('error'));
      await service.executionSucceeded('sqlite');
      expect(service.state()).toBe('ready');
      keys.mockRejectedValueOnce(new Error('Active cache failure'));
      await service.check();
      expect(service.state()).toBe('error');
    },
  );
  it('does not open a cache or resume after disposal during a held keys operation', async () => {
    let release: (value: string[]) => void = () => {
      /* Assigned below. */
    };
    const held = new Promise<string[]>((resolve) => {
      release = resolve;
    });
    const keys = vi.fn(() => held),
      open = vi.fn();
    vi.stubGlobal('caches', { keys, open });
    const service = TestBed.inject(QueryDockOffline);
    Object.defineProperty(navigator.serviceWorker, 'controller', {
      value: {},
      configurable: true,
    });
    const checking = service.check();
    TestBed.resetTestingModule();
    release(['old-cache']);
    await checking;
    window.dispatchEvent(
      Object.assign(new Event('pageshow'), { persisted: true }),
    );
    expect(open).not.toHaveBeenCalled();
    expect(keys).toHaveBeenCalledTimes(1);
    expect(service.state()).toBe('not-ready');
  });
});
