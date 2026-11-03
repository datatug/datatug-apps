import { validateQueryGraph } from './protocol/query-graph';
import {
  QUERY_GRAPH_ANALYSIS_MS,
  QUERY_GRAPH_ERRORS,
  QueryGraphInputError,
  validateQueryGraphInput,
  type QueryGraphAnalysis,
  type QueryGraphInput,
} from './types';

export interface QueryGraphAnalysisWorker {
  onmessage: ((event: MessageEvent<unknown>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  onmessageerror: ((event: MessageEvent<unknown>) => void) | null;
  postMessage(value: unknown): void;
  terminate(): void;
}

interface ActiveAnalysis {
  readonly worker: QueryGraphAnalysisWorker;
  readonly timer: ReturnType<typeof setTimeout>;
  readonly settle: (result: QueryGraphAnalysis) => void;
}

function createWorker(): QueryGraphAnalysisWorker {
  return new Worker(new URL('./analysis.worker', import.meta.url), {
    type: 'module',
    name: 'query-relationship-analysis',
  });
}

/** One editor owns one controller. Every operation gets a fresh, lazy worker. */
export class QueryGraphAnalyzer {
  private active?: ActiveAnalysis;
  private generation = 0;
  private disposed = false;

  constructor(
    private readonly workerFactory: () => QueryGraphAnalysisWorker = createWorker,
  ) {}

  analyze(value: QueryGraphInput): Promise<QueryGraphAnalysis> {
    this.cancel();
    if (this.disposed)
      return Promise.resolve({ status: 'error', code: 'cancelled' });
    let input: QueryGraphInput,
      worker: QueryGraphAnalysisWorker,
      analysisId: string;
    try {
      input = validateQueryGraphInput(value);
      analysisId = [...crypto.getRandomValues(new Uint8Array(16))]
        .map((byte) => byte.toString(16).padStart(2, '0'))
        .join('');
      worker = this.workerFactory();
    } catch (error) {
      return Promise.resolve({
        status: 'error',
        code:
          error instanceof QueryGraphInputError
            ? error.code
            : 'analysis-failed',
      });
    }
    const generation = ++this.generation;
    return new Promise((resolve) => {
      const settle = (result: QueryGraphAnalysis): void => {
        if (generation !== this.generation || this.active?.worker !== worker)
          return;
        const active = this.active;
        this.active = undefined;
        clearTimeout(active.timer);
        worker.onmessage = worker.onerror = worker.onmessageerror = null;
        worker.terminate();
        resolve(result);
      };
      this.active = {
        worker,
        settle,
        timer: setTimeout(
          () => settle({ status: 'error', code: 'analysis-timeout' }),
          QUERY_GRAPH_ANALYSIS_MS,
        ),
      };
      worker.onmessage = (event) => {
        if (generation !== this.generation || this.active?.worker !== worker)
          return;
        try {
          const response = event.data as {
            analysisId?: unknown;
            result?: QueryGraphAnalysis;
          } | null;
          if (
            !response ||
            response.analysisId !== analysisId ||
            !response.result
          )
            throw new Error();
          const result = response.result;
          if (result.status === 'ready') {
            const graph = validateQueryGraph(result.graph);
            if (graph.analysisId !== analysisId) throw new Error();
            settle({ status: 'ready', graph });
          } else if (
            result.status === 'error' &&
            QUERY_GRAPH_ERRORS.includes(result.code)
          ) {
            settle({ status: 'error', code: result.code });
          } else throw new Error();
        } catch {
          settle({ status: 'error', code: 'analysis-failed' });
        }
      };
      worker.onerror = () =>
        settle({ status: 'error', code: 'analysis-failed' });
      worker.onmessageerror = () =>
        settle({ status: 'error', code: 'analysis-failed' });
      try {
        worker.postMessage({ analysisId, input });
      } catch {
        settle({ status: 'error', code: 'analysis-failed' });
      }
    });
  }

  /** Also called on source/query/dialect/auth-context changes, before repaint. */
  cancel(): void {
    this.active?.settle({ status: 'error', code: 'cancelled' });
    this.generation++;
  }

  dispose(): void {
    this.cancel();
    this.disposed = true;
  }
}
