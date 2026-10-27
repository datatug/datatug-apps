import { describe, expect, it, vi } from 'vitest';
import { sealWorkerNetwork } from './worker-network';
describe('query-phase dedicated worker network fence', () => {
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
