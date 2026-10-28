import { describe, expect, it, vi } from 'vitest';
import { sealNestedWorkers, sealWorkerNetwork } from './worker-network';
describe('query-phase dedicated worker network fence', () => {
  it('denies nested worker constructors immutably without blocking bootstrap fetch', () => {
    const previous = vi.fn();
    const realm = { Worker: previous, SharedWorker: previous, fetch: previous };
    sealNestedWorkers(realm);
    for (const name of ['Worker', 'SharedWorker'] as const) {
      expect(() => Reflect.construct(realm[name], [])).toThrow(
        'Nested workers',
      );
      expect(() => Reflect.set(realm, name, previous)).not.toThrow();
      expect(Reflect.set(realm, name, previous)).toBe(false);
      expect(() =>
        Object.defineProperty(realm, name, { value: previous }),
      ).toThrow();
    }
    expect(previous).not.toHaveBeenCalled();
    expect(realm.fetch).toBe(previous);
  });
  it('denies network primitives before invoking their previous implementation and makes them immutable', () => {
    const previous = vi.fn();
    const realm: Record<string, unknown> = Object.fromEntries(
      [
        'fetch',
        'XMLHttpRequest',
        'WebSocket',
        'WebTransport',
        'EventSource',
        'importScripts',
      ].map((name) => [name, previous]),
    );
    sealWorkerNetwork(realm);
    for (const name of Object.keys(realm)) {
      expect(() => (realm[name] as () => void)()).toThrow('Network access');
      expect(() =>
        Object.defineProperty(realm, name, { value: previous }),
      ).toThrow();
    }
    expect(previous).not.toHaveBeenCalled();
  });
});
