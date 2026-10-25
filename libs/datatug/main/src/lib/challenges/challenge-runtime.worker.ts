import { challengeErrorInfo } from './challenge-errors';
import { createChallengeSqliteEngine, type ChallengeSqliteEngine } from './challenge-sqlite-engine';
import { isChallengeWorkerRequest, type ChallengeWorkerReply, type ChallengeWorkerRequest } from './challenge-runtime-protocol';

export interface ChallengeWorkerMessageEvent {
  readonly data: unknown;
}

/** The dedicated-worker surface the shell needs. A test can provide its own scope. */
export interface ChallengeWorkerScope {
  addEventListener(type: 'message', listener: (event: ChallengeWorkerMessageEvent) => void): void;
  postMessage(message: unknown): void;
}

export interface ServeChallengeWorkerOptions {
  readonly scope?: ChallengeWorkerScope;
  readonly createEngine?: () => Promise<ChallengeSqliteEngine>;
}

function failure(request: ChallengeWorkerRequest, error: unknown, engine: ChallengeSqliteEngine | undefined): ChallengeWorkerReply {
  return {
    generation: request.generation,
    ok: false,
    error: challengeErrorInfo(error),
    memoryBytes: engine?.memory.buffer.byteLength,
  };
}

/**
 * Serves one disposable engine per worker. Requests are serialized, the
 * generation is echoed unchanged, and every reply carries the current WASM
 * memory size. The caller (the main thread) owns deadlines and termination;
 * this shell never keeps a remote source, OPFS handle or network capability.
 */
export function serveChallengeWorker(options: ServeChallengeWorkerOptions = {}): void {
  const scope: ChallengeWorkerScope = options.scope ?? (globalThis as unknown as ChallengeWorkerScope);
  const createEngine = options.createEngine ?? createChallengeSqliteEngine;
  let enginePromise: Promise<ChallengeSqliteEngine> | undefined;
  let queue: Promise<void> = Promise.resolve();

  const engine = (): Promise<ChallengeSqliteEngine> => {
    enginePromise ??= createEngine();
    enginePromise.catch(() => { enginePromise = undefined; });
    return enginePromise;
  };

  const handle = async (request: ChallengeWorkerRequest): Promise<ChallengeWorkerReply> => {
    let current: ChallengeSqliteEngine | undefined;
    try {
      current = await engine();
      switch (request.op) {
        case 'open':
          return {
            generation: request.generation,
            ok: true,
            result: current.open(request.fixture, request.allowedOperation),
            memoryBytes: current.memory.buffer.byteLength,
          };
        case 'reset':
          return {
            generation: request.generation,
            ok: true,
            result: current.reset(request.fixture, request.allowedOperation),
            memoryBytes: current.memory.buffer.byteLength,
          };
        case 'exec':
          return {
            generation: request.generation,
            ok: true,
            result: current.execute(request.sql),
            memoryBytes: current.memory.buffer.byteLength,
          };
        case 'close':
          current.close();
          return { generation: request.generation, ok: true, result: { closed: true }, memoryBytes: current.memory.buffer.byteLength };
      }
    } catch (error) {
      return failure(request, error, current);
    }
  };

  scope.addEventListener('message', (event) => {
    if (!isChallengeWorkerRequest(event.data)) return;
    const request = event.data;
    queue = queue.then(async () => {
      const reply = await handle(request);
      scope.postMessage(reply);
    });
  });
}
