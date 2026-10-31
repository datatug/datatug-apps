import { graphFixtureMetadataTransport } from './public-data/native-graph.spec-helper';
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setImmediate as nextEventLoopTurn } from 'node:timers/promises';
import fixture from './public-data/native-graph-fixture.json';
import { graphFixturePlan, graphFixtureTransport } from './public-data/native-graph.spec-helper';
import { NativeGraphExecution, nativeGraphRunResponse, graphStableIdentity, verifyNativeGraphPlan } from './public-data/native-graph-executor';
import { BoundedRunBudget } from './public-data/bounded-run-budget';
import { FederatedQueryService } from './federated-query.service';
import type { FederatedQueryResult } from './federated-query-executor';
import type { IQueryDef } from '../models/definition/query-def';
import { saveRuntimePins } from './public-data/saved-runtime-pins';
import { ownedWorkerHarness, ownedWorkerSelf } from './federated-native-graph-worker.spec-helper';
const control = vi.hoisted(() => ({ commit: vi.fn(), rollback: vi.fn(), reserve: vi.fn(), read: vi.fn(), suspend: false, release: undefined as (() => void) | undefined, wireToken: undefined as string | undefined, wireRequests: [] as { from: { name: string }; where: { right: { values: string[] } } }[], fallbackFailure: false, initialPageLimit: 1000, stageFault: undefined as string | undefined }));

// Exercise real engine -> actual Worker IndexedDB storage -> service result-set messages.
// The only replaced seam is the still-closed canonical publication boundary, for named synthetic fixture IDs.
vi.mock('./federated-query-executor', (original) => {
  // Fixture runs exercise NativeGraphExecution below. Keep the general executor
  // on its real fallback without evaluating its unused graph during the first cold Worker admission.
  return { runFederatedQuery: async (...args: Parameters<typeof import('./federated-query-executor').runFederatedQuery>) => {
    if (args[0].id === 'native-graph-history-transaction-fixture') {
      let generation = 0;
      const publish = async (count: number, locations: number, aliases: number): Promise<FederatedQueryResult> => {
        generation++;
        const cells = (n: number, tag: string) => Array.from({ length: n }, (_, index) => [{ type: 'string', value: `${generation}:${tag}:${index}` }]);
        const primary = cells(count, 'affiliations'); await args[3]?.(primary as never);
        return { recordset: { columns: [{ name: 'Affiliation', type: 'string' }], rows: primary }, relatedRecordsets: (['locations', 'aliases'] as const).map((id) => ({ id, label: id, parentSet: id === 'locations' ? 'affiliations' : 'locations', parentField: 'Parent', totalRows: id === 'locations' ? locations : aliases, recordset: { columns: [{ name: id, type: 'string' }], rows: cells(id === 'locations' ? locations : aliases, id) } })), nativeGraph: { planIdentity: graphStableIdentity(args[0].federation?.nativeGraph), stageActions: [], coverage: {}, edges: {}, ledger: { intermediate: generation * 100, candidates: generation * 100, outputRows: count + locations + aliases, networkBytes: generation * 10 } }, limitations: [], bindingsApplied: [], truncated: false, provenance: { queryId: args[0].id, source: 'synthetic Worker lifecycle', mode: 'live', observedAt: '2026-10-05T10:00:00Z', executionProfile: 'protected' } } as unknown as FederatedQueryResult;
      };
      args[8]?.onRuntimeSession?.({
        readPage: async () => { control.read(); if (control.suspend) await new Promise<void>((resolve) => { control.release = resolve; }); return generation === 1 ? publish(230, 235, 212) : publish(125, 105, 0); },
        close: () => control.release?.(), commitOutput: control.commit, rollbackOutput: control.rollback, reserveOutputMetadata: control.reserve,
      });
      return publish(150, 145, 115);
    }
    if (args[0].id !== 'native-graph-storage-fixture' && args[0].id !== 'native-graph-p1-storage-fixture') {
      const module = await original<typeof import('./federated-query-executor')>();
      return module.runFederatedQuery(...args);
    }
    const wireToken = control.wireToken, wireRequests = control.wireRequests, stageFault = control.stageFault;
    const fallbackFailure = control.fallbackFailure, initialPageLimit = control.initialPageLimit;
    const plan = args[0].federation?.nativeGraph ?? graphFixturePlan(), native = structuredClone(fixture.multiplicity);
    // Separate synthetic alias capacity extension; the pinned native witness remains unchanged.
    native.aliases.push(...Array.from({ length: 30 }, (_, i) => ({ ...native.aliases[0], alternate_name_id: 'synthetic-' + i })));
    const ordinary = graphFixtureTransport(plan, native);
    const transport = async (url: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> => {
      const response = await ordinary(url, init), query = JSON.parse(String(init?.body));
      wireRequests.push(query);
      if (args[0].id !== 'native-graph-p1-storage-fixture' || query.from.name !== 'locations') return response;
      const text = await response.text();
      if (stageFault === 'pins') return new Response(text, { headers: { ...Object.fromEntries(response.headers.entries()), 'ovdb-source-sha256': 'f'.repeat(64) } });
      if (stageFault === 'malformed') return new Response('{records:', { headers: response.headers });
      if (stageFault === 'duplicate') return new Response(text.replace('"geonames_id":4369596', '"geonames_id":4369596,"geonames_id":4369596'), { headers: response.headers });
      if (stageFault === 'ordinal') return new Response(text.replace('"ordinal":0', '"ordinal":9007199254740993'), { headers: response.headers });
      const raw = wireToken;
      const changed = raw === undefined ? text.replace(',"geonames_id":4369596', '') : text.replace('"geonames_id":4369596', '"geonames_id":' + raw);
      return new Response(changed, { headers: response.headers });
    };
    const execution = new NativeGraphExecution(plan, native.affiliations.map((data, i) => ({ key: String(i), data })), new BoundedRunBudget(5242880, 10000, args[4], args[8]?.deadline), transport, 'https://runtime.example', graphFixtureMetadataTransport);
    const adapt = async (output: Awaited<ReturnType<typeof execution.run>>): Promise<FederatedQueryResult> => {
      await args[3]?.(output.recordset.rows);
      return nativeGraphRunResponse(execution, output, args[0].id, 'Explicit graph storage fixture');
    };
    args[8]?.onRuntimeSession?.({ readPage: async (id, page) => adapt(await execution.continueStage(id as never, page)), close: () => execution.close(), commitOutput: () => execution.commitOutput(), rollbackOutput: () => execution.rollbackOutput(), reserveOutputMetadata: (bytes: number) => execution.reserveOutputMetadata(bytes), reserveOutputStorage: (bytes: number) => execution.reserveOutputStorage(bytes), commitOutputMetadata: () => execution.commitOutputMetadata(), rollbackOutputMetadata: () => execution.rollbackOutputMetadata(), prepareOutputMetadata: (sizer) => execution.prepareOutputMetadata((response) => fallbackFailure && Object.keys(response.nativeGraph?.coverage ?? {}).length ? 5242880 : sizer(response), args[0].id, 'Explicit graph storage fixture') });
    return adapt(await execution.run(initialPageLimit));
  } };
});
const fixtureCleanups = new Set<() => Promise<void>>();
const fixtureReleases = new Set<() => void>();
let cleanupTail = Promise.resolve();
let fixtureOrdinal = 0;
function cleanupWorkerFixtures(): Promise<void> {
  cleanupTail = cleanupTail.then(async () => {
    for (const release of fixtureReleases) release();
    fixtureReleases.clear();
    const cleanups = [...fixtureCleanups];
    const results = await Promise.allSettled(cleanups.map((cleanup) => cleanup()));
    const errors = results.flatMap((result) => result.status === 'rejected' ? [result.reason] : []);
    if (errors.length) throw new AggregateError(errors, 'Worker fixture cleanup failed');
    for (const cleanup of cleanups) fixtureCleanups.delete(cleanup);
  });
  return cleanupTail;
}
afterEach(async () => {
  try { await cleanupWorkerFixtures(); }
  finally { vi.restoreAllMocks(); vi.unstubAllGlobals(); }
});
async function workerFixture() {
  // A failed/unfinished predecessor must drain before shared control changes.
  // A rejected cleanup poisons this chain rather than admitting another case.
  await cleanupWorkerFixtures();
  vi.resetModules(); control.commit.mockClear(); control.rollback.mockClear(); control.reserve.mockClear(); control.read.mockClear(); control.suspend = false; control.release = undefined; control.wireToken = undefined; control.wireRequests = []; control.fallbackFailure = false; control.stageFault = undefined; control.initialPageLimit = 1000;
  const posted: Record<string, unknown>[] = [];
  const ordinal = ++fixtureOrdinal;
  const started = process.hrtime.bigint();
  const phases: { phase: number; elapsedMs: number }[] = [];
  let truncated = false;
  const phase = (code: number) => {
    if (phases.length >= 16) { truncated = true; return; }
    phases.push({ phase: code, elapsedMs: Math.round(Number(process.hrtime.bigint() - started) / 1_000_000) });
  };
  phase(0);
  vi.stubGlobal('self', ownedWorkerSelf);
  const harness = await ownedWorkerHarness(() => import('./federated-query.worker'), posted);
  vi.stubGlobal('Worker', harness.Worker);
  phase(1);
  const http = vi.fn(); vi.stubGlobal('fetch', http);
  const service = new FederatedQueryService();
  fixtureCleanups.add(async () => {
    const errors: unknown[] = [];
    phase(100);
    control.release?.();
    try { await service.dispose(); } catch (error) { errors.push(error); }
    phase(101);
    try { await harness.drain(); } catch (error) { errors.push(error); }
    phase(102);
    const storage = new Set(posted.filter((message) => message['type'] === 'storage')
      .map((message) => message['name']).filter((name): name is string => typeof name === 'string' && name.startsWith('datatug-output-')));
    for (const name of storage) {
      try { await service.deleteLocalResult(name); } catch (error) { errors.push(error); }
    }
    phase(103);
    // Fixed numeric phases only, at most32 records x16 rows for this file.
    if (ordinal <= 32) process.stdout.write(`NATIVE_GRAPH_FIXTURE_PHASES ${JSON.stringify({ fixture: ordinal, phases, truncated: Number(truncated), cleanupErrors: errors.length })}\n`);
    else if (ordinal === 33) process.stdout.write('NATIVE_GRAPH_FIXTURE_PHASES {"truncated":1}\n');
    if (errors.length) throw new AggregateError(errors, 'Actual worker/service/storage cleanup failed');
  });
  return { service, http, posted, phase, harness };
}
const transactionDefinition = (): IQueryDef => ({ id: 'native-graph-history-transaction-fixture', request: { queryType: 'TugQL' }, federation: { ovdbBaseUrl: 'https://runtime.example', tables: [], nativeGraph: graphFixturePlan() } }) as unknown as IQueryDef;
describe('native graph Worker/service/storage fixture integration, no publication claim', () => {
  it.each(['1', '9007199254740991', '1e0', '-0', '1.0', '1e3', '1.0000000000000001', '9007199254740990.5', '9007199254740993', '1e400', '-1e400', '0e400', '{"nested":[-0,1e3,9007199254740993]}', '[]', 'true', '"1"', 'null', undefined])('retains exact P1 wire evidence %s through actual Worker/IDB pages and reopen while a valid sibling continues', async (token) => {
    const { service, http, phase } = await workerFixture(); control.wireToken = token;
    const definition = { ...transactionDefinition(), id: 'native-graph-p1-storage-fixture' };
    phase(2);
    const result = await service.run(definition), ref = result.localResult;
    phase(3);
    if (!ref) throw new Error('Missing committed result reference.');
    const locations = result.relatedRecordsets?.find((set) => set.id === 'locations');
    expect(result.recordset.rows).toHaveLength(2); expect(locations?.totalRows).toBe(4);
    const evidenceIndex = locations?.recordset.columns.findIndex((column) => column.name === 'Exact reference evidence');
    expect(evidenceIndex).toBe(14);
    expect(locations?.recordset.rows[0][14].value).toBe(token ?? 'missing-field');
    if (token === '-0') {
      expect(locations?.recordset.rows[0][4]).toEqual({ type: 'decimal', value: '-0' });
      expect(locations?.recordset.rows[0][14]).toEqual({ type: 'string', value: '-0' });
    }
    expect(locations?.recordset.rows[1][14].value).toBe('4431780');
    const keys = control.wireRequests.filter((query) => query['from'].name === definition.federation?.nativeGraph?.stages.places.collection).flatMap((query) => query['where'].right.values);
    expect(keys).toContain('4431780'); expect(keys).not.toContain('4369596'); expect(keys).not.toContain('1000');
    if (token === '1' || token === '9007199254740991') expect(keys).toContain(token);
    expect(http).not.toHaveBeenCalled();
    phase(4);
    await service.associateLocalResult({ storeId: 'synthetic', projectId: 'p1' }, definition.id, ref);
    phase(5);
    await service.dispose();
    phase(6);
    const reopened = await service.openLocalResult(ref.id);
    phase(7);
    expect(reopened.executedDefinition).toEqual(definition);
    expect(reopened.result.relatedRecordsets?.find((set) => set.id === 'locations')?.recordset.rows).toEqual(locations?.recordset.rows);
    expect(await service.getPage(0, 'locations', ref)).toEqual(locations?.recordset.rows);
    await expect(service.continueSource('locations', 100, 0)).rejects.toThrow(/unavailable|expired/);
    phase(8);
    await service.deleteLocalResult(ref.id);
    phase(9);
  // Each row drives a real Worker through IndexedDB pages and a reopen; 5 s is too short on a loaded 2-vCPU runner.
  }, 30_000);

  it.each(['pins', 'malformed', 'duplicate', 'ordinal'])('refuses general stage fault %s before any child request or committed artifact', async (fault) => {
    const { service, http } = await workerFixture(); control.stageFault = fault;
    await expect(service.run({ ...transactionDefinition(), id: 'native-graph-p1-storage-fixture' })).rejects.toThrow();
    expect(control.wireRequests.map(q => q.from.name)).toEqual(['organizations', 'locations']);
    expect(http).not.toHaveBeenCalled(); await service.dispose();
  });

  it('refuses changed native provenance before source I/O at the actual Worker boundary', async () => {
    const { service, http } = await workerFixture();
    const original = transactionDefinition();
    const federation = original.federation;
    const graph = federation?.nativeGraph;
    if (!federation || !graph) throw new Error('Missing graph fixture.');
    const definition = {
      ...original,
      id: 'native-graph-p1-storage-fixture',
      federation: {
        ...federation,
        nativeGraph: {
          ...graph,
          stages: {
            ...graph.stages,
            locations: {
              ...graph.stages.locations,
              nativeSnapshot: {
                ...graph.stages.locations.nativeSnapshot,
                sha256: 'f'.repeat(64),
              },
            },
          },
        },
      },
    };
    await expect(service.run(definition)).rejects.toThrow();
    expect(control.wireRequests).toEqual([]); expect(http).not.toHaveBeenCalled(); await service.dispose();
  });

  it('saves an incomplete real-engine result after one-stage atomic continuation and reopens its original grids and receipts', async () => {
    const { service, http } = await workerFixture(); control.initialPageLimit = 1;
    const definition = { ...transactionDefinition(), id: 'native-graph-storage-fixture' };
    const first = await service.run(definition);
    expect(first.truncated).toBe(true); expect(first.totalRows).toBe(2);
    expect(Object.keys(first.runtimeRead?.pins ?? {})).toEqual(['ror']);
    const next = await service.continueSource('organizations', 1000, 1);
    expect(next.localResult?.generation).toBe(2);
    expect(control.wireRequests.map(q => q.from.name)).toEqual(['organizations', 'organizations']);
    expect(next.truncated).toBe(true);
    expect(next.relatedRecordsets?.every(set => set.totalRows === 0)).toBe(true);
    // A real Worker structured clone cannot carry process-local closure proof.
    expect(() => saveRuntimePins(definition, definition, next)).toThrow(/locally verified/);
    const graph = definition.federation?.nativeGraph;
    if (!graph) throw new Error('Missing receiving-side graph.');
    const metadataReads = vi.fn(graphFixtureMetadataTransport);
    await verifyNativeGraphPlan(graph, metadataReads, new AbortController().signal);
    expect(metadataReads).toHaveBeenCalled();
    const saved = saveRuntimePins(definition, definition, next);
    expect(saved.federation?.nativeGraph).toEqual(definition.federation?.nativeGraph);
    expect(Object.keys(saved.federation?.readReceipt?.pins ?? {})).toEqual(['ror']);
    if (!next.localResult) throw new Error('Missing incomplete result.');
    await service.associateLocalResult({ storeId: 'localhost:56070', projectId: 'offline' }, 'partial-saved-query', next.localResult);
    await service.dispose();
    const opened = await service.openLocalResult(next.localResult.id);
    expect(opened.result.nativeGraph).toEqual(next.nativeGraph);
    expect(opened.result.recordset.rows).toEqual(next.recordset.rows);
    expect(opened.result.runtimeRead).toEqual(next.runtimeRead);
    expect(opened.executedDefinition.federation?.nativeGraph).toEqual(definition.federation?.nativeGraph);
    expect(http).not.toHaveBeenCalled();
    await service.deleteLocalResult(next.localResult.id);
  });

  it('commits the preheld initial stopped envelope when prospective metadata capacity refuses a page before acceptance', async () => {
    const { service, http } = await workerFixture(); control.fallbackFailure = true;
    const result = await service.run({ ...transactionDefinition(), id: 'native-graph-storage-fixture' });
    expect(result.nativeGraph?.coverage).toEqual({}); expect(result.relatedRecordsets?.every((set) => set.totalRows === 0)).toBe(true);
    expect(result.totalRows).toBe(2); expect(control.wireRequests).toHaveLength(1);
    expect(result.nativeGraph?.ledger.networkBytes).toBeGreaterThan(0); expect(http).not.toHaveBeenCalled();
    await service.dispose();
    if (!result.localResult) throw new Error('Missing stopped result reference.');
    expect((await service.openLocalResult(result.localResult.id)).result.nativeGraph).toEqual(result.nativeGraph);
    await service.deleteLocalResult(result.localResult.id);
  });
  it('stores separate grains and reopens all historical pages after close without provider access', async () => {
    const { service, http, posted } = await workerFixture();
    const result = await service.run({ id: 'native-graph-storage-fixture', request: { queryType: 'TugQL' }, federation: { ovdbBaseUrl: 'https://runtime.example', tables: [], nativeGraph: graphFixturePlan() } } as unknown as IQueryDef);
    expect(result.recordset.rows).toHaveLength(2); expect(result.relatedRecordsets?.find((s) => s.id === 'locations')?.totalRows).toBe(4);
    expect(result.relatedRecordsets?.find((s) => s.id === 'aliases')?.totalRows).toBe(136);
    expect(result.relatedRecordsets?.find((s) => s.id === 'aliases')?.recordset.rows).toHaveLength(100);
    const remaining = await service.getPage(1, 'aliases'); expect(remaining).toHaveLength(36);
    expect(await service.getPage(0, 'locations')).toHaveLength(4); expect(await service.getPage(0)).toHaveLength(2);
    await expect(service.getPage(0, 'unknown')).rejects.toThrow('Unknown related'); expect(http).not.toHaveBeenCalled();
    const storage = posted.filter((m) => m['type'] === 'storage').map((m) => String(m['name'])); expect(storage.length).toBeGreaterThan(0);
    await service.dispose();
    const names = await indexedDB.databases(); expect(names.some((db) => db.name === result.localResult?.id)).toBe(true);
    const localRef = result.localResult;
    if (!localRef) throw new Error('Expected a committed local result.');
    const opened = await service.openLocalResult(localRef.id);
    expect(opened.result.recordset.rows).toEqual(result.recordset.rows);
    expect(opened.executedDefinition.federation?.nativeGraph).toEqual(graphFixturePlan());
    expect(await service.getPage(1, 'aliases', result.localResult)).toEqual(remaining);
    const scopeRef = { storeId: 'local', projectId: 'history' };
    await service.associateLocalResult(scopeRef, 'saved-fixture', localRef);
    expect((await service.listLocalResults({ projectRef: scopeRef, queryId: 'saved-fixture' })).map((entry) => entry.id)).toEqual([localRef.id]);
    expect(http).not.toHaveBeenCalled();
    await service.deleteLocalResult(localRef.id);
    expect((await indexedDB.databases()).some((db) => storage.includes(db.name ?? ''))).toBe(false);
  });

  it('publishes generations only after all three sets commit, using the Worker/service continuation path', async () => {
    const { service, http } = await workerFixture();
    let current = await service.run(transactionDefinition());
    try {
      expect(current.totalRows).toBe(150); expect(current.localResult?.generation).toBe(1); expect(control.commit).toHaveBeenCalledTimes(1);
      const old = current.localResult;
      current = await service.continueSource('locations', 100, 100);
      expect(current.totalRows).toBe(230); expect(current.localResult?.generation).toBe(2);
      expect(await service.getPage(2)).toHaveLength(30); expect(await service.getPage(2, 'locations')).toHaveLength(35); expect(await service.getPage(2, 'aliases')).toHaveLength(12);
      await expect(service.getPage(0, 'affiliations', old)).rejects.toThrow('generation changed');
      current = await service.continueSource('locations', 100, 200);
      expect(current.totalRows).toBe(125); expect(current.localResult?.generation).toBe(3);
      expect(await service.getPage(0)).toHaveLength(100); expect(await service.getPage(1)).toHaveLength(25); expect(await service.getPage(2)).toEqual([]);
      expect(await service.getPage(1, 'locations')).toHaveLength(5); expect(await service.getPage(0, 'aliases')).toEqual([]);
      expect(control.commit).toHaveBeenCalledTimes(3); expect(control.reserve).toHaveBeenCalledTimes(3); expect(http).not.toHaveBeenCalled();
    } finally { await service.dispose(); if (current.localResult) await service.deleteLocalResult(current.localResult.id); }
  });

  it('keeps committed counts/pins/pages after descriptor failure and closes further continuation before I/O', async () => {
    const { service, http, posted } = await workerFixture(); const original = await service.run(transactionDefinition());
    try {
      const put = IDBObjectStore.prototype.put;
      vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, value: unknown, key?: IDBValidKey): IDBRequest {
        if (this.name === 'metadata' && key === 'descriptor') throw new Error('descriptor failure');
        return put.call(this, value, key);
      });
      await expect(service.continueSource('locations', 100, 100)).rejects.toThrow('descriptor failure');
      vi.restoreAllMocks();
      expect(control.commit).toHaveBeenCalledTimes(1); expect(control.rollback).toHaveBeenCalledTimes(1);
      expect(posted.filter((message) => message['type'] === 'source-result')).toEqual([]);
      expect(await service.getPage(1)).toHaveLength(50); expect(await service.getPage(1, 'locations')).toHaveLength(45); expect(await service.getPage(1, 'aliases')).toHaveLength(15);
      if (!original.localResult) throw new Error('Missing retained result.');
      const reopened = await service.openLocalResult(original.localResult.id);
      expect(reopened.result.nativeGraph).toEqual(original.nativeGraph); expect(reopened.result.localResult).toEqual(original.localResult); expect(reopened.result.totalRows).toBe(150);
      await expect(service.continueSource('locations', 100, 100)).rejects.toThrow('unavailable'); expect(control.read).toHaveBeenCalledTimes(1); expect(http).not.toHaveBeenCalled();
    } finally { await service.dispose(); if (original.localResult) await service.deleteLocalResult(original.localResult.id); }
  });

  it('cancel during continuation retains the previous generation and local pages, with no next request', async () => {
    const { service, http, posted } = await workerFixture(); const original = await service.run(transactionDefinition());
    control.suspend = true;
    const pending = service.continueSource('locations', 100, 100);
    const rejection = expect(pending).rejects.toThrow('cancelled');
    await vi.waitFor(() => expect(control.release).toBeDefined());
    await service.dispose(); await rejection;
    try {
      expect(await service.getPage(1, 'aliases', original.localResult)).toHaveLength(15);
      expect(control.commit).toHaveBeenCalledTimes(1); expect(control.read).toHaveBeenCalledTimes(1);
      expect(posted.filter((message) => message['type'] === 'source-result')).toEqual([]); expect(http).not.toHaveBeenCalled();
    } finally { if (original.localResult) await service.deleteLocalResult(original.localResult.id); }
  });

  it('drains actual worker and storage ownership after a forced action failure', async () => {
    const { service, posted } = await workerFixture();
    const original = await service.run(transactionDefinition());
    control.suspend = true;
    const pending = service.continueSource('locations', 100, 100);
    const rejection = expect(pending).rejects.toThrow('cancelled');
    await vi.waitFor(() => expect(control.release).toBeDefined());
    const forced = new Error('Controlled fixture action failure');
    await expect((async () => {
      try { throw forced; }
      finally { await cleanupWorkerFixtures(); }
    })()).rejects.toBe(forced);
    await rejection;
    const names = posted.filter((packet) => packet['type'] === 'storage').map((packet) => packet['name']);
    expect(names.length).toBeGreaterThan(0);
    expect(posted.some((packet) => packet['type'] === 'closed')).toBe(true);
    expect((await indexedDB.databases()).some((database) => names.includes(database.name))).toBe(false);
    expect(original.localResult).toBeDefined();
  });

  it('keeps a terminated receiver isolated when its deferred message arrives after a new worker is installed', async () => {
    vi.stubGlobal('self', ownedWorkerSelf);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const firstPackets: Record<string, unknown>[] = [];
    const first = await ownedWorkerHarness(async () => {
      let pending = Promise.resolve();
      ownedWorkerSelf.onmessage = (event) => {
        if (event.data.type === 'probe') pending = gate.then(() => ownedWorkerSelf.postMessage({ type: 'late-probe' }));
        if (event.data.type === 'close') void pending.then(() => ownedWorkerSelf.postMessage({ type: 'closed' }));
      };
    }, firstPackets);
    let second: Awaited<ReturnType<typeof ownedWorkerHarness>> | undefined;
    let bodyFailure: { error: unknown } | undefined;
    const cleanupFailures: unknown[] = [];
    try {
      const oldWorker = new first.Worker();
      const oldDelivery = vi.fn();
      oldWorker.onmessage = oldDelivery;
      oldWorker.postMessage({ type: 'probe' });
      oldWorker.terminate();
      const secondPackets: Record<string, unknown>[] = [];
      second = await ownedWorkerHarness(async () => {
        ownedWorkerSelf.onmessage = (event) => ownedWorkerSelf.postMessage({ type: event.data.type === 'close' ? 'closed' : 'current-probe' });
      }, secondPackets);
      const newWorker = new second.Worker();
      const newDelivery = vi.fn();
      newWorker.onmessage = newDelivery;
      newWorker.postMessage({ type: 'probe' });
      release();
      await first.drain();
      expect(firstPackets.map((packet) => packet['type'])).toEqual(['late-probe', 'closed']);
      expect(oldDelivery).not.toHaveBeenCalled();
      expect(secondPackets.map((packet) => packet['type'])).toEqual(['current-probe']);
      expect(newDelivery).toHaveBeenCalledOnce();
    } catch (error) {
      bodyFailure = { error };
    } finally {
      release();
      const results = await Promise.allSettled([first.drain(), ...(second ? [second.drain()] : [])]);
      cleanupFailures.push(...results.flatMap((result) => result.status === 'rejected' ? [result.reason] : []));
    }
    if (cleanupFailures.length) throw new AggregateError(
      [...(bodyFailure ? [bodyFailure.error] : []), ...cleanupFailures],
      'Controlled transport cleanup failed',
    );
    if (bodyFailure) throw bodyFailure.error;
  });

  it('keeps globals owned until a real stored-page callback finishes after closed', async () => {
    const { service, posted, harness } = await workerFixture();
    const result = await service.run(transactionDefinition());
    if (!result.localResult) throw new Error('Missing actual stored result');
    let release!: () => void, observedComplete!: () => void;
    const releasePage = new Promise<void>((resolve) => { release = resolve; });
    const nativeComplete = new Promise<void>((resolve) => { observedComplete = resolve; });
    const transaction = IDBDatabase.prototype.transaction;
    let holdNext = true;
    vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (
      this: IDBDatabase, names: Parameters<IDBDatabase['transaction']>[0],
      mode?: Parameters<IDBDatabase['transaction']>[1], options?: Parameters<IDBDatabase['transaction']>[2],
    ): IDBTransaction {
      const tx = transaction.call(this, names, mode, options);
      const stores = typeof names === 'string' ? [names] : Array.from(names);
      if (holdNext && mode !== 'readwrite' && stores.includes('rows') && stores.includes('metadata')) {
        holdNext = false;
        let complete: IDBTransaction['oncomplete'] = null;
        Object.defineProperty(tx, 'oncomplete', {
          configurable: true,
          set(listener: IDBTransaction['oncomplete']) { complete = listener; },
          get() { return (event: Event) => {
            observedComplete();
            // Native data/transaction completion is real; hold only delivery
            // of its callback, exactly where the worker's detached page waits.
            void releasePage.then(() => complete?.call(tx, event));
          }; },
        });
      }
      return tx;
    });
    const worker = harness.latest();
    let next: Awaited<ReturnType<typeof ownedWorkerHarness>> | undefined;
    let draining: Promise<void> | undefined, restoring: Promise<void> | undefined;
    const foreignDelivery = vi.fn();
    fixtureReleases.add(release);
    let bodyFailure: { error: unknown } | undefined;
    const cleanupFailures: unknown[] = [];
    try {
      worker.postMessage({ type: 'page', index: 0, requestId: 7001, localResult: result.localResult });
      await nativeComplete;
      await service.dispose();
      await worker.whenClosed();
      expect(posted.some((packet) => packet['type'] === 'closed')).toBe(true);
      expect(posted.some((packet) => packet['type'] === 'page' && packet['requestId'] === 7001)).toBe(false);
      let restored = false;
      draining = harness.drain();
      restoring = draining.then(() => { vi.stubGlobal('self', { postMessage: foreignDelivery }); restored = true; });
      // A full event-loop turn lets a closed-only drain finish; the admitted
      // stored-page descendant must still prevent this restoration boundary.
      await nextEventLoopTurn();
      expect(restored).toBe(false);
      expect(globalThis.self).toBe(ownedWorkerSelf);
      const nextPackets: Record<string, unknown>[] = [];
      next = await ownedWorkerHarness(async () => {
        ownedWorkerSelf.onmessage = (event) => ownedWorkerSelf.postMessage({ type: event.data.type === 'close' ? 'closed' : 'current-probe' });
      }, nextPackets);
      const successor = new next.Worker();
      successor.postMessage({ type: 'probe' });
      await next.drain();
      release();
      await restoring;
      expect(restored).toBe(true);
      expect(posted.find((packet) => packet['type'] === 'page' && packet['requestId'] === 7001)?.['rows'])
        .toEqual(result.recordset.rows.slice(0, 100));
      expect(nextPackets.map((packet) => packet['type'])).toEqual(['current-probe', 'closed']);
      expect(foreignDelivery).not.toHaveBeenCalled();
    } catch (error) {
      bodyFailure = { error };
    } finally {
      fixtureReleases.delete(release);
      vi.stubGlobal('self', ownedWorkerSelf);
      release();
      const results = await Promise.allSettled([...(draining ? [draining] : []), ...(restoring ? [restoring] : []), ...(next ? [next.drain()] : [])]);
      vi.stubGlobal('self', ownedWorkerSelf);
      cleanupFailures.push(...results.flatMap((entry) => entry.status === 'rejected' ? [entry.reason] : []));
    }
    if (cleanupFailures.length) throw new AggregateError(
      [...(bodyFailure ? [bodyFailure.error] : []), ...cleanupFailures],
      'Stored-page regression cleanup failed',
    );
    if (bodyFailure) throw bodyFailure.error;
  });
});
