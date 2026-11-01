import { validateSchemaMetadata } from './schema-metadata';
import {
  QUERYDOCK_RUN_LIMITS,
  type QueryDockExecutor,
  type QueryDockRunRequest,
  type QueryDockRunPhase,
  type QueryDockRunResult,
} from './execution';
import { QueryDockRuntimeError } from './execution-errors';
import { bindNamedParameters } from './parameters';
import { QueryDockResultStream } from './result-stream';
import { validateSnapshot } from './snapshot-codec';
import type { QueryDockSnapshot } from './snapshot';
import {
  protocolObject,
  validGeneration,
  validateWorkerError,
  type QueryDockWorkerLike,
  type QueryDockWorkerRequest,
} from './worker-protocol';
interface Session {
  readonly worker: QueryDockWorkerLike;
  readonly generation: number;
  readonly snapshot: QueryDockSnapshot;
  readonly mode?: 'explain';
  readonly onPhase?: (phase: QueryDockRunPhase) => void;
  readonly resolve: (result: QueryDockRunResult) => void;
  readonly reject: (error: Error) => void;
  readonly stream: QueryDockResultStream;
  phase: 'initialize' | 'run';
  timer: ReturnType<typeof setTimeout> | undefined;
}
/** Same neutral lifetime pattern as Challenges: detach, terminate, then settle. No grading capability is shared. */
export class QueryDockWorkerController implements QueryDockExecutor {
  #generation = 0;
  #session: Session | undefined;
  #disposed = false;
  constructor(private readonly createWorker: () => QueryDockWorkerLike) {}
  get generation(): number {
    return this.#generation;
  }
  async run(request: QueryDockRunRequest): Promise<QueryDockRunResult> {
    if (this.#disposed)
      throw new QueryDockRuntimeError(
        'engine',
        'This executor is disposed.',
        'disposed',
      );
    this.invalidate('replacement');
    if (request.mode !== undefined && request.mode !== 'explain')
      throw new QueryDockRuntimeError(
        'engine',
        'Invalid run mode.',
        'protocol',
      );
    let snapshot: QueryDockSnapshot;
    try {
      snapshot = validateSnapshot(request.snapshot);
    } catch (error) {
      throw new QueryDockRuntimeError(
        /parameter/i.test(String(error)) ? 'parameters' : 'engine',
        error instanceof Error ? error.message : 'Invalid snapshot.',
        /parameter/i.test(String(error)) ? 'parameters' : 'protocol',
      );
    }
    const query = snapshot.queries.find((q) => q.id === snapshot.activeQueryId);
    if (!query)
      throw new QueryDockRuntimeError(
        'query',
        'Active query is unavailable.',
        'query',
      );
    bindNamedParameters(query.sql, query.parameters, snapshot.engine);
    let worker: QueryDockWorkerLike;
    try {
      worker = this.createWorker();
    } catch {
      throw new QueryDockRuntimeError(
        'engine',
        'The database worker could not start.',
        'worker',
      );
    }
    return new Promise<QueryDockRunResult>((resolve, reject) => {
      const session: Session = {
        worker,
        generation: this.#generation,
        snapshot,
        ...(request.onPhase ? { onPhase: request.onPhase } : {}),
        ...(request.mode ? { mode: request.mode } : {}),
        resolve,
        reject,
        stream: new QueryDockResultStream(),
        phase: 'initialize',
        timer: undefined,
      };
      this.#session = session;
      worker.onmessage = (event) => this.#receive(session, event.data);
      worker.onerror = () =>
        this.#fail(
          session,
          new QueryDockRuntimeError(
            'engine',
            'The database worker failed.',
            'worker',
          ),
        );
      worker.onmessageerror = () =>
        this.#fail(
          session,
          new QueryDockRuntimeError(
            'engine',
            'The database worker returned an unreadable message.',
            'worker',
          ),
        );
      this.#deadline(session);
      this.#phase(session, 'initializing');
      if (this.#session !== session) return;
      this.#send(session, {
        op: 'initialize',
        generation: session.generation,
        engine: snapshot.engine,
        engineVersion: snapshot.engineVersion,
      });
    });
  }
  cancel(): void {
    this.invalidate('cancel');
  }
  /** Call synchronously on an engine switch or any runnable fixture edit. */
  invalidate(
    reason: 'fixture' | 'engine' | 'cancel' | 'replacement' = 'fixture',
  ): void {
    this.#generation++;
    const session = this.#session;
    if (!session) return;
    this.#fail(
      session,
      new QueryDockRuntimeError(
        'engine',
        `Run cancelled (${reason}).`,
        'cancelled',
      ),
    );
  }
  dispose(): void {
    this.#disposed = true;
    this.invalidate('cancel');
  }
  #phase(session: Session, phase: QueryDockRunPhase): void {
    try {
      session.onPhase?.(phase);
    } catch {
      /* A presentation observer cannot fail the database execution. */
    }
  }
  #send(session: Session, message: QueryDockWorkerRequest): void {
    try {
      session.worker.postMessage(message);
    } catch {
      this.#fail(
        session,
        new QueryDockRuntimeError(
          'engine',
          'The database worker could not receive its request.',
          'worker',
        ),
      );
    }
  }
  #deadline(session: Session): void {
    if (session.timer !== undefined) clearTimeout(session.timer);
    const initializing = session.phase === 'initialize';
    session.timer = setTimeout(
      () =>
        this.#fail(
          session,
          new QueryDockRuntimeError(
            'engine',
            initializing
              ? 'Engine initialization exceeded 60 seconds.'
              : 'Execution exceeded 10 seconds.',
            initializing ? 'initialization_deadline' : 'execution_deadline',
          ),
        ),
      initializing
        ? QUERYDOCK_RUN_LIMITS.initializationMs
        : QUERYDOCK_RUN_LIMITS.executionMs,
    );
  }
  #receive(session: Session, value: unknown): void {
    if (this.#session !== session) return;
    if (
      value &&
      typeof value === 'object' &&
      validGeneration((value as { generation?: unknown }).generation) &&
      (value as { generation: number }).generation !== session.generation
    )
      return;
    try {
      if (
        !value ||
        typeof value !== 'object' ||
        (value as { generation?: unknown }).generation !== session.generation
      )
        throw new QueryDockRuntimeError(
          'engine',
          'Invalid worker generation.',
          'protocol',
        );
      const op = (value as { op?: unknown }).op;
      if (op === 'error') {
        const data = protocolObject(value, ['op', 'generation', 'error']);
        const error = validateWorkerError(data['error']);
        this.#fail(
          session,
          new QueryDockRuntimeError(
            error.pane,
            error.message,
            error.pane === 'parameters' ? 'parameters' : 'engine',
            error.line,
          ),
        );
        return;
      }
      if (session.phase === 'initialize') {
        const data = protocolObject(value, [
          'op',
          'generation',
          'engine',
          'engineVersion',
        ]);
        if (
          op !== 'initialized' ||
          data['engine'] !== session.snapshot.engine ||
          data['engineVersion'] !== session.snapshot.engineVersion
        )
          throw new QueryDockRuntimeError(
            'engine',
            'Worker engine/version does not match the snapshot.',
            'protocol',
          );
        session.phase = 'run';
        this.#phase(session, 'preparing');
        if (this.#session !== session) return;
        this.#deadline(session);
        this.#send(session, {
          op: 'run',
          generation: session.generation,
          snapshot: session.snapshot,
          ...(session.mode ? { mode: session.mode } : {}),
        });
        return;
      }
      switch (op) {
        case 'executing':
          protocolObject(value, ['op', 'generation']);
          this.#phase(session, 'running');
          break;
        case 'columns': {
          const data = protocolObject(value, ['op', 'generation', 'columns']);
          const columns = data['columns'];
          if (
            !Array.isArray(columns) ||
            columns.length > QUERYDOCK_RUN_LIMITS.columns
          )
            throw new QueryDockRuntimeError(
              'engine',
              'Invalid worker columns.',
              'protocol',
            );
          session.stream.setColumns(columns);
          break;
        }
        case 'rows': {
          const data = protocolObject(value, ['op', 'generation', 'rows']);
          const rows = data['rows'];
          if (!Array.isArray(rows) || rows.length > QUERYDOCK_RUN_LIMITS.rows)
            throw new QueryDockRuntimeError(
              'engine',
              'Invalid worker row chunk.',
              'protocol',
            );
          for (const row of rows) {
            if (
              !Array.isArray(row) ||
              row.length > QUERYDOCK_RUN_LIMITS.columns
            )
              throw new QueryDockRuntimeError(
                'engine',
                'Invalid worker row.',
                'protocol',
              );
            session.stream.addRow(row);
          }
          break;
        }
        case 'complete': {
          const data = protocolObject(value, [
            'op',
            'generation',
            'durationMs',
            'changes',
            'truncated',
            ...(Object.hasOwn(value, 'schema') ? ['schema'] : []),
          ]);
          if (
            !session.stream.initialized ||
            typeof data['durationMs'] !== 'number' ||
            !Number.isFinite(data['durationMs']) ||
            data['durationMs'] < 0 ||
            typeof data['changes'] !== 'number' ||
            !Number.isSafeInteger(data['changes']) ||
            data['changes'] < 0 ||
            typeof data['truncated'] !== 'boolean'
          )
            throw new QueryDockRuntimeError(
              'engine',
              'Invalid worker completion.',
              'protocol',
            );
          const schema = Object.hasOwn(data, 'schema')
            ? validateSchemaMetadata(data['schema'])
            : undefined;
          this.#close(session);
          session.resolve({
            engine: session.snapshot.engine,
            engineVersion: session.snapshot.engineVersion,
            columns: session.stream.columns,
            rows: session.stream.rows,
            durationMs: data['durationMs'],
            changes: data['changes'],
            truncated: data['truncated'] || session.stream.truncated,
            ...(schema ? { schema } : {}),
          });
          break;
        }
        default:
          throw new QueryDockRuntimeError(
            'engine',
            'Unexpected worker phase or operation.',
            'protocol',
          );
      }
    } catch (error) {
      this.#fail(
        session,
        error instanceof QueryDockRuntimeError
          ? error
          : new QueryDockRuntimeError(
              'engine',
              'Invalid worker result.',
              'protocol',
            ),
      );
    }
  }
  #close(session: Session, notifyCancel = false): void {
    if (this.#session !== session) return;
    this.#session = undefined;
    if (session.timer !== undefined) clearTimeout(session.timer);
    session.worker.onmessage = null;
    session.worker.onerror = null;
    session.worker.onmessageerror = null;
    if (notifyCancel) {
      try {
        session.worker.postMessage({
          op: 'cancel',
          generation: session.generation,
        });
      } catch {
        /* Termination is authoritative even when messaging fails. */
      }
    }
    session.worker.terminate();
  }
  #fail(session: Session, error: Error): void {
    if (this.#session !== session) return;
    this.#close(
      session,
      error instanceof QueryDockRuntimeError && error.code === 'cancelled',
    );
    session.reject(error);
  }
}
