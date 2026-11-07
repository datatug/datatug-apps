import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { QueryGraphSender, queryGraphReceiverOrigin } from './sender';
import type { QueryGraph } from './protocol/query-graph';
const graph: QueryGraph = {
  format: 'codegrapher-query-graph/v1',
  analysisId: 'a'.repeat(32),
  language: 'sql',
  dialect: 'sqlite',
  status: 'complete',
  scopes: [{ id: 's0' }],
  nodes: [],
  edges: [],
  diagnostics: [],
};

function harness(origin = 'https://querydock.run') {
  const listeners = new Map<string, (event: MessageEvent) => void>();
  const peer = { closed: false, postMessage: vi.fn() };
  const port = {
    onmessage: null as ((event: MessageEvent) => void) | null,
    onmessageerror: null as (() => void) | null,
    postMessage: vi.fn(),
    close: vi.fn(),
    start: vi.fn(),
  };
  const transferred = { close: vi.fn() };
  const channel = vi.fn(
    () => ({ port1: port, port2: transferred }) as unknown as MessageChannel,
  );
  const win = {
    location: { origin },
    addEventListener: (name: string, listener: (event: MessageEvent) => void) =>
      listeners.set(name, listener),
    removeEventListener: (name: string) => listeners.delete(name),
  } as unknown as Window;
  const status = vi.fn();
  let current = true;
  const sender = new QueryGraphSender(
    {
      graph,
      mode: 'embed',
      locale: 'ru',
      theme: 'dark',
      peer: () => peer as unknown as Window,
      isCurrent: () => current,
    },
    status,
    win,
    channel,
  );
  const session = new URLSearchParams(new URL(sender.url).hash.slice(1)).get(
    'session',
  );
  const ready = (overrides: Partial<MessageEvent> = {}) =>
    listeners.get('message')?.({
      origin: 'https://codegrapher.dev',
      source: peer,
      ports: [],
      data: { type: 'codegrapher-query-ready', session },
      ...overrides,
    } as unknown as MessageEvent);
  const message = (type: string, overrides = {}) =>
    port.onmessage?.({
      data: { type, session, analysisId: graph.analysisId, ...overrides },
    } as MessageEvent);
  return {
    sender,
    session,
    channel,
    peer,
    port,
    transferred,
    listeners,
    status,
    ready,
    message,
    invalidate: () => {
      current = false;
    },
  };
}
beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('uses exact closed origins and presentation/session fields without source or graph bytes in URLs', () => {
  const h = harness();
  const url = new URL(h.sender.url),
    params = new URLSearchParams(url.hash.slice(1));
  expect(url.origin + url.pathname).toBe(
    'https://codegrapher.dev/query-graph/embed',
  );
  expect([...params.keys()].sort()).toEqual([
    'locale',
    'origin',
    'session',
    'theme',
  ]);
  expect(params.get('locale')).toBe('ru');
  expect(params.get('theme')).toBe('dark');
  expect(params.get('session')).toMatch(/^[a-f0-9]{32}$/);
  expect(queryGraphReceiverOrigin('http://127.0.0.1:4174')).toBe(
    'http://127.0.0.1:4175',
  );
  expect(() =>
    queryGraphReceiverOrigin('https://querydock.run.attacker.example'),
  ).toThrow();
  expect(() => queryGraphReceiverOrigin('http://localhost:4173')).toThrow();
  h.sender.revoke();
  expect(vi.getTimerCount()).toBe(0);
});

it('checks the actual window, exact origin, nonce and ready message before transferring one port', () => {
  const inputText = JSON.stringify(graph);
  const h = harness();
  h.ready({ origin: 'https://codegrapher.dev.attacker.example' });
  h.ready({ source: {} as Window });
  h.ready({
    data: { type: 'codegrapher-query-ready', session: 'b'.repeat(32) },
  });
  h.ready({ ports: [{} as MessagePort] });
  expect(h.channel).not.toHaveBeenCalled();
  expect(h.peer.postMessage).not.toHaveBeenCalled();
  expect(h.port.postMessage).not.toHaveBeenCalled();
  expect(h.status).toHaveBeenLastCalledWith('connecting');
  h.ready();
  h.ready();
  expect(h.channel).toHaveBeenCalledTimes(1);
  expect(h.peer.postMessage).toHaveBeenCalledWith(
    { type: 'codegrapher-query-connect', session: h.session },
    'https://codegrapher.dev',
    [h.transferred],
  );
  expect(h.port.postMessage.mock.calls[0][0]).toEqual({
    type: 'codegrapher-query-graph',
    session: h.session,
    graphText: JSON.stringify({
      format: 'codegrapher-query-graph/v1',
      analysisId: 'a'.repeat(32),
      language: 'sql',
      status: 'complete',
      scopes: [{ id: 's0' }],
      nodes: [],
      edges: [],
      diagnostics: [],
      dialect: 'sqlite',
    }),
  });
  expect(JSON.stringify(graph)).toBe(inputText);
  h.sender.revoke();
});

it('fails closed for malformed readiness from the checked peer and cannot revive that session', () => {
  const h = harness();
  const lateReady = h.listeners.get('message');
  expect(lateReady).toBeTypeOf('function');
  h.ready({
    data: {
      type: 'codegrapher-query-ready',
      session: h.session,
      source: 'private-source',
    },
  });
  expect(h.channel).not.toHaveBeenCalled();
  expect(h.peer.postMessage).not.toHaveBeenCalled();
  expect(h.port.postMessage).not.toHaveBeenCalled();
  expect(h.status).toHaveBeenLastCalledWith('failed');
  expect(h.listeners.size).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
  // Exercise the detached callback too, not only the removed listener map.
  lateReady?.({
    origin: 'https://codegrapher.dev',
    source: h.peer as unknown as Window,
    ports: [],
    data: { type: 'codegrapher-query-ready', session: h.session },
  } as unknown as MessageEvent);
  expect(h.channel).not.toHaveBeenCalled();
  expect(h.peer.postMessage).not.toHaveBeenCalled();
  expect(h.port.postMessage).not.toHaveBeenCalled();
  expect(h.status).toHaveBeenCalledTimes(2);
  expect(vi.getTimerCount()).toBe(0);
});

it('fails closed when channel creation throws before a port can be transferred', () => {
  const h = harness();
  h.channel.mockImplementationOnce(() => {
    throw new Error('Channel unavailable');
  });
  h.ready();
  expect(h.channel).toHaveBeenCalledTimes(1);
  expect(h.peer.postMessage).not.toHaveBeenCalled();
  expect(h.port.postMessage).not.toHaveBeenCalled();
  expect(h.status).toHaveBeenLastCalledWith('failed');
  expect(h.listeners.size).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
  h.ready();
  expect(h.channel).toHaveBeenCalledTimes(1);
});

it('closes an active port on malformed traffic and ignores its detached late callback', () => {
  const h = harness();
  h.ready();
  h.message('codegrapher-query-accepted');
  expect(h.status).toHaveBeenLastCalledWith('ready');
  expect(vi.getTimerCount()).toBe(1);
  const lateMessage = h.port.onmessage;
  expect(lateMessage).toBeTypeOf('function');
  h.message('codegrapher-query-revoke', { source: 'private-source' });
  expect(h.status).toHaveBeenLastCalledWith('failed');
  expect(h.port.close).toHaveBeenCalledTimes(1);
  expect(h.port.onmessage).toBeNull();
  expect(h.port.onmessageerror).toBeNull();
  expect(h.listeners.size).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
  const sent = h.port.postMessage.mock.calls.length;
  lateMessage?.({
    data: {
      type: 'codegrapher-query-accepted',
      session: h.session,
      analysisId: graph.analysisId,
    },
  } as MessageEvent);
  expect(h.port.postMessage).toHaveBeenCalledTimes(sent);
  expect(h.status).toHaveBeenLastCalledWith('failed');
  expect(vi.getTimerCount()).toBe(0);
});

it('heartbeats only after acceptance and stops timers on checked reverse revoke', async () => {
  const h = harness();
  h.ready();
  await vi.advanceTimersByTimeAsync(5000);
  expect(h.port.postMessage).toHaveBeenCalledTimes(1);
  h.message('codegrapher-query-accepted');
  await vi.advanceTimersByTimeAsync(5000);
  expect(h.port.postMessage).toHaveBeenLastCalledWith({
    type: 'codegrapher-query-heartbeat',
    session: h.session,
    analysisId: graph.analysisId,
  });
  const oldCallback = h.port.onmessage;
  h.message('codegrapher-query-revoke');
  expect(h.status).toHaveBeenLastCalledWith('closed');
  expect(h.port.close).toHaveBeenCalledTimes(1);
  expect(h.listeners.size).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
  const sent = h.port.postMessage.mock.calls.length;
  oldCallback?.({
    data: {
      type: 'codegrapher-query-accepted',
      session: h.session,
      analysisId: graph.analysisId,
    },
  } as MessageEvent);
  await vi.advanceTimersByTimeAsync(20_000);
  expect(h.port.postMessage).toHaveBeenCalledTimes(sent);
});

it('revokes before sending any further data after the host input is invalidated', () => {
  const h = harness();
  h.ready();
  h.invalidate();
  h.message('codegrapher-query-accepted');
  expect(h.status).toHaveBeenLastCalledWith('closed');
  expect(h.port.postMessage).toHaveBeenLastCalledWith({
    type: 'codegrapher-query-revoke',
    session: h.session,
    analysisId: graph.analysisId,
  });
  expect(vi.getTimerCount()).toBe(0);
});

it('bounds unavailable framing by the thirty-second handshake without user interaction', async () => {
  const h = harness();
  await vi.advanceTimersByTimeAsync(29_999);
  expect(h.status).not.toHaveBeenLastCalledWith('failed');
  await vi.advanceTimersByTimeAsync(1);
  expect(h.status).toHaveBeenLastCalledWith('failed');
  expect(h.listeners.size).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
});

it('rejects wrong analysis IDs and closes an untransferred channel when delivery fails', () => {
  const h = harness();
  h.ready();
  h.message('codegrapher-query-accepted', { analysisId: 'b'.repeat(32) });
  expect(h.status).toHaveBeenLastCalledWith('failed');
  expect(h.port.close).toHaveBeenCalledTimes(1);
  const failed = harness();
  failed.peer.postMessage.mockImplementation(() => {
    throw new Error('Blocked');
  });
  failed.ready();
  expect(failed.port.close).toHaveBeenCalledTimes(1);
  expect(failed.transferred.close).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});
