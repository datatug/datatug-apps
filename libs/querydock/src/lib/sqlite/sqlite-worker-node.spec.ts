import { Worker } from 'node:worker_threads';
import { createRequire } from 'node:module';
import { afterEach, describe, expect, it } from 'vitest';
import { QueryDockWorkerController } from '../worker-controller';
import { validateSnapshot } from '../snapshot-codec';
import vectors from '../fixtures/snapshot-vectors.json';
import type {
  QueryDockWorkerLike,
  QueryDockWorkerRequest,
} from '../worker-protocol';
const require = createRequire(import.meta.url);
// Node22's synchronous loader hook transpiles this worktree's TypeScript for
// real dedicated-worker tests. Production uses Angular's module-worker build.
const source = `
const {parentPort,workerData}=require('node:worker_threads');
const {registerHooks}=require('node:module');
const {readFileSync}=require('node:fs');
const ts=require(workerData.typescript);
registerHooks({
 resolve(specifier,context,next){try{return next(specifier,context);}catch(error){if(specifier.startsWith('.')&&!/\\.[a-z]+$/.test(specifier))return next(specifier+'.ts',context);throw error;}},
 load(url,context,next){if(url.endsWith('.ts'))return{format:'module',source:ts.transpileModule(readFileSync(new URL(url),'utf8'),{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText,shortCircuit:true};return next(url,context);}
});
(async()=>{
 const {serveQueryDockWorker}=await import(workerData.server);
 const {createQueryDockSqliteAdapter}=await import(workerData.adapter);
 serveQueryDockWorker({addEventListener(_,listener){parentPort.on('message',data=>listener({data}));},postMessage(message){parentPort.postMessage(message);}},async(engine,version)=>{
   if(engine!=='sqlite')throw new Error('SQLite only');
   const adapter=await createQueryDockSqliteAdapter(version);
   return{...adapter,async createDatabase(){const db=await adapter.createDatabase();return{applySchema:sql=>db.applySchema(sql),applySeed:seed=>db.applySeed(seed),dispose:()=>db.dispose(),query(sql,sink){parentPort.postMessage({testPhase:'executing'});return db.query(sql,sink);}};}};
 });
})();`;
class RealWorker implements QueryDockWorkerLike {
  onmessage: QueryDockWorkerLike['onmessage'] = null;
  onerror: QueryDockWorkerLike['onerror'] = null;
  onmessageerror: QueryDockWorkerLike['onmessageerror'] = null;
  readonly worker: Worker;
  terminated = false;
  termination: Promise<number> | undefined;
  readonly started: Promise<void>;
  #started: (() => void) | undefined;
  constructor() {
    this.started = new Promise((resolve) => {
      this.#started = resolve;
    });
    this.worker = new Worker(source, {
      eval: true,
      workerData: {
        typescript: require.resolve('typescript'),
        server: new URL('../worker-server.ts', import.meta.url).href,
        adapter: new URL('./sqlite-adapter.ts', import.meta.url).href,
      },
    });
    this.worker.on('message', (data) => {
      if (data?.testPhase === 'executing') {
        this.#started?.();
        return;
      }
      this.onmessage?.({ data });
    });
    this.worker.on('error', (error) => this.onerror?.(error));
    this.worker.on('messageerror', (error) => this.onmessageerror?.(error));
  }
  postMessage(message: QueryDockWorkerRequest): void {
    this.worker.postMessage(message);
  }
  terminate(): void {
    this.terminated = true;
    this.termination = this.worker.terminate();
  }
}
const controllers: QueryDockWorkerController[] = [];
afterEach(() => {
  for (const controller of controllers.splice(0)) controller.dispose();
});
function setup() {
  const workers: RealWorker[] = [];
  const controller = new QueryDockWorkerController(() => {
    const worker = new RealWorker();
    workers.push(worker);
    return worker;
  });
  controllers.push(controller);
  return { controller, workers };
}
function snapshot(sql: string) {
  return validateSnapshot({
    ...vectors[0].snapshot,
    queries: [{ id: 'q', name: 'q', sql, parameters: {} }],
    activeQueryId: 'q',
  });
}
describe('real SQLite in dedicated Node WASM workers (browser acceptance remains separate)', () => {
  it('runs actual SQL and starts the next Run from the original fixture', async () => {
    const { controller } = setup();
    const changed = await controller.run({
      snapshot: snapshot('DELETE FROM vessels; SELECT COUNT(*) FROM vessels;'),
    });
    expect(changed.rows).toEqual([[0n]]);
    expect(changed.changes).toBe(1);
    expect(changed.schema?.[0].name).toBe('vessels');
    const fresh = await controller.run({
      snapshot: snapshot('SELECT COUNT(*) FROM vessels;'),
    });
    expect(fresh.rows).toEqual([[1n]]);
    expect(fresh.engineVersion).toBe('3.54.1');
  });
  it('terminates a genuinely running unbounded SQLite query, then recovers in a fresh worker', async () => {
    const { controller, workers } = setup();
    const pending = controller.run({
      snapshot: snapshot(
        'WITH RECURSIVE n(x) AS(SELECT 1 UNION ALL SELECT x+1 FROM n) SELECT sum(x) FROM n;',
      ),
    });
    const cancelled = expect(pending).rejects.toMatchObject({
      code: 'cancelled',
    });
    await workers[0].started;
    controller.cancel();
    await cancelled;
    expect(workers[0].terminated).toBe(true);
    await expect(workers[0].termination).resolves.toBe(1);
    expect(
      (await controller.run({ snapshot: snapshot('SELECT 42;') })).rows,
    ).toEqual([[42n]]);
  });
  it('enforces the real ten-second execution deadline and then recovers', async () => {
    const { controller, workers } = setup();
    const failed = expect(
      controller.run({
        snapshot: snapshot(
          'WITH RECURSIVE n(x) AS(SELECT 1 UNION ALL SELECT x+1 FROM n) SELECT sum(x) FROM n;',
        ),
      }),
    ).rejects.toMatchObject({ code: 'execution_deadline' });
    await failed;
    expect(workers[0].terminated).toBe(true);
    await expect(workers[0].termination).resolves.toBe(1);
    expect(
      (await controller.run({ snapshot: snapshot('SELECT 9;') })).rows,
    ).toEqual([[9n]]);
  }, 15_000);
});
