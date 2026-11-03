import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { QueryGraphAnalyzer, type QueryGraphAnalysisWorker } from './browser';
import { QUERY_GRAPH_ANALYSIS_MS, type QueryGraphInput } from './types';
import type { QueryGraph } from './protocol/query-graph';

const input: QueryGraphInput = Object.freeze({
  language: 'sql',
  dialect: 'sqlite',
  source: 'SELECT :minimum',
  identity: 'unchanged-editor-buffer',
});
class FakeWorker implements QueryGraphAnalysisWorker {
  onmessage: QueryGraphAnalysisWorker['onmessage'] = null;
  onerror: QueryGraphAnalysisWorker['onerror'] = null;
  onmessageerror: QueryGraphAnalysisWorker['onmessageerror'] = null;
  postMessage = vi.fn<(value: unknown) => void>();
  terminate = vi.fn();
  request(): { analysisId: string; input: QueryGraphInput } {
    return this.postMessage.mock.calls[0][0] as {
      analysisId: string;
      input: QueryGraphInput;
    };
  }
  complete(): void {
    const { analysisId } = this.request();
    const graph: QueryGraph = {
      format: 'codegrapher-query-graph/v1',
      analysisId,
      language: 'sql',
      dialect: 'sqlite',
      status: 'complete',
      scopes: [{ id: 's0' }],
      nodes: [],
      edges: [],
      diagnostics: [],
    };
    this.onmessage?.({
      data: { analysisId, result: { status: 'ready', graph } },
    } as MessageEvent);
  }
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('creates no worker before explicit analysis and terminates exactly at the ten-second deadline', async () => {
  const worker = new FakeWorker(),
    factory = vi.fn(() => worker);
  const analyzer = new QueryGraphAnalyzer(factory);
  expect(factory).not.toHaveBeenCalled();
  const pending = analyzer.analyze(input);
  expect(factory).toHaveBeenCalledTimes(1);
  expect(worker.request().input).toEqual(input);
  await vi.advanceTimersByTimeAsync(QUERY_GRAPH_ANALYSIS_MS - 1);
  expect(worker.terminate).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(await pending).toEqual({ status: 'error', code: 'analysis-timeout' });
  expect(worker.terminate).toHaveBeenCalledTimes(1);
  expect(worker.onmessage).toBeNull();
  expect(input.source).toBe('SELECT :minimum');
});

it('cancels retained buffers and fences a late reply from a replaced worker', async () => {
  const first = new FakeWorker(),
    second = new FakeWorker();
  const factory = vi
    .fn()
    .mockReturnValueOnce(first)
    .mockReturnValueOnce(second);
  const analyzer = new QueryGraphAnalyzer(factory);
  const old = analyzer.analyze(input),
    staleCallback = first.onmessage;
  const nextInput = {
    ...input,
    source: 'SELECT :edited',
    identity: 'edited-generation',
  };
  const current = analyzer.analyze(nextInput);
  expect(await old).toEqual({ status: 'error', code: 'cancelled' });
  staleCallback?.({
    data: {
      analysisId: first.request().analysisId,
      result: { status: 'error', code: 'analysis-failed' },
    },
  } as MessageEvent);
  expect(second.terminate).not.toHaveBeenCalled();
  expect(second.request().input).toEqual(nextInput);
  second.complete();
  expect((await current).status).toBe('ready');
  expect(second.terminate).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});

it('Cancel and disposal settle pending work and never recreate a disposed worker', async () => {
  const worker = new FakeWorker(),
    factory = vi.fn(() => worker),
    analyzer = new QueryGraphAnalyzer(factory);
  const pending = analyzer.analyze(input);
  analyzer.cancel();
  expect(await pending).toEqual({ status: 'error', code: 'cancelled' });
  analyzer.dispose();
  expect(await analyzer.analyze(input)).toEqual({
    status: 'error',
    code: 'cancelled',
  });
  expect(factory).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});

it('does not create a worker for an input containing execution values', async () => {
  const factory = vi.fn(() => new FakeWorker()),
    analyzer = new QueryGraphAnalyzer(factory);
  expect(
    await analyzer.analyze({
      ...input,
      parameters: { minimum: 'private-value' },
    } as QueryGraphInput),
  ).toEqual({ status: 'error', code: 'invalid-input' });
  expect(factory).not.toHaveBeenCalled();
});

it.each([
  'wrong-id',
  'raw-error',
  'invalid-graph',
  'worker-error',
  'message-error',
])('rejects unsafe %s responses with a constant error', async (kind) => {
  const worker = new FakeWorker(),
    analyzer = new QueryGraphAnalyzer(() => worker),
    pending = analyzer.analyze(input);
  const analysisId = worker.request().analysisId;
  if (kind === 'worker-error')
    worker.onerror?.({ message: 'private-sql-fragment' } as ErrorEvent);
  else if (kind === 'message-error')
    worker.onmessageerror?.({ data: 'private-sql-fragment' } as MessageEvent);
  else
    worker.onmessage?.({
      data: {
        analysisId: kind === 'wrong-id' ? 'wrong' : analysisId,
        result:
          kind === 'invalid-graph'
            ? { status: 'ready', graph: { source: 'private-sql-fragment' } }
            : { status: 'error', code: 'private-sql-fragment' },
      },
    } as MessageEvent);
  expect(await pending).toEqual({ status: 'error', code: 'analysis-failed' });
  expect(worker.terminate).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});
