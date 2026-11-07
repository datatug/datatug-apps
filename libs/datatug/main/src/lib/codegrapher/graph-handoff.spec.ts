import { afterEach, describe, expect, it, vi } from 'vitest';
import { webcrypto } from 'node:crypto';
import fixture from './contract.fixture.json';
import { parseDataGraph } from './data-graph';
import { sendDataGraph } from './graph-handoff';
afterEach(() => vi.unstubAllGlobals());
describe('DataTug graph handoff', () => {
  it('waits for the checked receiver before transferring graph bytes and acknowledges completion', async () => {
    vi.stubGlobal('crypto', webcrypto);
    const p1 = {
        onmessage: undefined as undefined | ((e: { data: unknown }) => void),
        postMessage: vi.fn(),
        start: vi.fn(),
        close: vi.fn(),
      },
      p2 = {};
    vi.stubGlobal(
      'MessageChannel',
      class {
        port1 = p1;
        port2 = p2;
      },
    );
    let listener: (e: MessageEvent) => void = () => undefined;
    const popup = {
        location: { href: '' },
        closed: false,
        postMessage: vi.fn(),
      },
      host = {
        location: { origin: 'https://datatug.app' },
        addEventListener: (_t: string, fn: (e: MessageEvent) => void) => {
          listener = fn;
        },
        removeEventListener: vi.fn(),
      };
    const result = sendDataGraph(
      parseDataGraph(fixture),
      popup as unknown as Window,
      'https://codegrapher.dev',
      new AbortController().signal,
      host as unknown as Window,
    );
    const url = new URL(popup.location.href),
      session = new URLSearchParams(url.hash.slice(1)).get('session');
    expect(url.href).not.toContain(fixture.name);
    const data = { type: 'codegrapher-ready', session };
    listener({
      origin: 'https://attacker.test',
      source: popup,
      data,
    } as unknown as MessageEvent);
    expect(p1.postMessage).not.toHaveBeenCalled();
    listener({
      origin: 'https://codegrapher.dev',
      source: popup,
      data,
    } as unknown as MessageEvent);
    expect(popup.postMessage).toHaveBeenCalledWith(
      { type: 'datatug-connect', session },
      'https://codegrapher.dev',
      [p2],
    );
    expect(p1.postMessage).toHaveBeenCalledWith({
      type: 'datatug-graph',
      session,
      graph: parseDataGraph(fixture),
    });
    p1.onmessage?.({ data: { type: 'codegrapher-accepted', session } });
    await result;
    expect(p1.close).toHaveBeenCalled();
  });
  it('cancels before transfer after authorization/context invalidation', async () => {
    vi.stubGlobal('crypto', webcrypto);
    let listener: (e: MessageEvent) => void = () => undefined;
    const popup = {
        location: { href: '' },
        closed: false,
        postMessage: vi.fn(),
      },
      host = {
        location: { origin: 'https://datatug.app' },
        addEventListener: (_t: string, fn: (e: MessageEvent) => void) => {
          listener = fn;
        },
        removeEventListener: vi.fn(),
      },
      controller = new AbortController();
    const result = sendDataGraph(
      parseDataGraph(fixture),
      popup as unknown as Window,
      'https://codegrapher.dev',
      controller.signal,
      host as unknown as Window,
    );
    controller.abort();
    await expect(result).rejects.toThrow('authorization');
    listener({
      origin: 'https://codegrapher.dev',
      source: popup,
      data: {
        type: 'codegrapher-ready',
        session: new URLSearchParams(
          new URL(popup.location.href).hash.slice(1),
        ).get('session'),
      },
    } as unknown as MessageEvent);
    expect(popup.postMessage).not.toHaveBeenCalled();
  });
});
