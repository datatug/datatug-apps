import type { ChallengeWorkerLike } from './challenge-runtime';
import { serveChallengeWorker, type ChallengeWorkerScope } from './challenge-runtime.worker';

interface WorkerMessageEvent {
  readonly data: unknown;
}

/**
 * A real SQLite engine behind the same worker protocol, used where the test needs
 * actual database state without a browser Worker. Each instance owns its own
 * engine and therefore its own in-memory fixture copy.
 */
export class InProcessChallengeWorker implements ChallengeWorkerLike {
  public onmessage: ((event: WorkerMessageEvent) => void) | null = null;
  public onerror: ((event: unknown) => void) | null = null;
  public terminated = false;
  public readonly sent: unknown[] = [];
  #listener: ((event: WorkerMessageEvent) => void) | undefined;
  readonly #scope: ChallengeWorkerScope = {
    addEventListener: (_type: 'message', listener: (event: WorkerMessageEvent) => void): void => {
      this.#listener = listener;
    },
    postMessage: (message: unknown): void => {
      this.deliverToHost(message);
    },
  };

  public constructor() {
    serveChallengeWorker({ scope: this.#scope });
  }

  public postMessage(message: unknown): void {
    this.sent.push(message);
    this.deliverRequest(message);
  }

  public terminate(): void {
    this.terminated = true;
    this.onmessage = null;
    this.onerror = null;
  }

  public replyLate(message: unknown): void {
    this.onmessage?.({ data: message });
  }

  protected deliverToHost(message: unknown): void {
    queueMicrotask(() => {
      if (!this.terminated) this.onmessage?.({ data: message });
    });
  }

  protected deliverRequest(message: unknown): void {
    if (!this.terminated) this.#listener?.({ data: message });
  }
}

/** A worker that records requests and answers only when the test says so. */
export class ScriptedChallengeWorker implements ChallengeWorkerLike {
  public onmessage: ((event: WorkerMessageEvent) => void) | null = null;
  public onerror: ((event: unknown) => void) | null = null;
  public terminated = false;
  public readonly sent: unknown[] = [];

  public postMessage(message: unknown): void {
    this.sent.push(message);
  }

  public terminate(): void {
    this.terminated = true;
    this.onmessage = null;
    this.onerror = null;
  }

  public reply(message: unknown): void {
    this.onmessage?.({ data: message });
  }

  public lastRequest(): { readonly generation: number; readonly op: string } {
    const request = this.sent.at(-1);
    if (typeof request !== 'object' || request === null) throw new Error('the worker has no request');
    return request as { readonly generation: number; readonly op: string };
  }
}

/** A scripted worker that answers every request after `delayMs`, to exercise the deadline clocks. */
export class DelayedReplyChallengeWorker extends ScriptedChallengeWorker {
  public constructor(private readonly delayMs: number) {
    super();
  }

  public override postMessage(message: unknown): void {
    this.sent.push(message);
    const request = message as { readonly generation: number; readonly op: string };
    setTimeout(() => {
      this.reply(request.op === 'open' || request.op === 'reset'
        ? {
          generation: request.generation,
          ok: true,
          result: { sqliteVersion: '3.54.1', memoryBytes: 8 * 1024 * 1024, databases: [{ name: 'main', file: '' }] },
          memoryBytes: 8 * 1024 * 1024,
        }
        : {
          generation: request.generation,
          ok: true,
          result: { columns: ['n'], rows: [[1n]], changes: 0, memoryBytes: 8 * 1024 * 1024 },
          memoryBytes: 8 * 1024 * 1024,
        });
    }, this.delayMs);
  }
}
