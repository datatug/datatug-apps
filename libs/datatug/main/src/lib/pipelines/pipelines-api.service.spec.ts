import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import {
  PipelineApiError,
  PipelinesApiService,
  normalizeLibrary,
  normalizePipeline,
  normalizeRun,
  toPipelineApiError,
} from './pipelines-api.service';
import { pipeAvailability, isBinding, isTerminal, safeAllowFlag } from './pipelines.models';
import type { PipeLibrary, Pipeline, RunStatus } from './pipelines.models';
import { BROKEN, EMAILS, MASK, PYTHON, R_PIPE, pipelineOf, runOf } from './testing/pipelines-fixtures';

const context = { agentStoreId: 'localhost:8989', project: 'demo' };
const base = '//localhost:8989/datatug';
const envelope = (code: string, message: string, details?: unknown) => ({
  error: { code, message, requestId: 'r1' },
  ...(details ? { details } : {}),
});

describe('safeAllowFlag', () => {
  it('offers to copy only a plain --allow-pipes flag', () => {
    expect(safeAllowFlag('--allow-pipes=python:pipes/email-domain')).toBe('--allow-pipes=python:pipes/email-domain');
    expect(safeAllowFlag('--allow-pipes=r,python')).toBe('--allow-pipes=r,python');
    for (const unsafe of [
      undefined,
      '',
      '--allow-pipes=python:pipes/x; rm -rf ~',
      '--allow-pipes=python:$(id)',
      "--allow-pipes='x'",
      '--allow-pipes=a b',
      '--allow-pipes=a\nb',
      '--grant=network',
    ])
      expect(safeAllowFlag(unsafe)).toBeUndefined();
    expect(
      pipeAvailability({ ...MASK, supported: true, runnable: false, allowWith: '--allow-pipes=`id`' }).allowWith,
    ).toBeUndefined();
  });
});

describe('pipeAvailability without a server flag', () => {
  it('points to the command line when no entry of the operator can allow the pipe', () => {
    const availability = pipeAvailability({
      ...MASK,
      supported: true,
      runnable: false,
      notRunnable: 'it declares network access',
    });
    expect(availability).toMatchObject({ usable: true, runnable: false });
    expect(availability.allowWith).toBeUndefined();
    expect(availability.reason).toContain('it declares network access');
    expect(availability.reason).toContain('datatug pipeline run --grant');
  });
});

describe('PipelinesApiService', () => {
  let http: HttpTestingController;
  let api: PipelinesApiService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    api = TestBed.inject(PipelinesApiService);
  });

  afterEach(() => http.verify());

  const expectOne = (method: string, path: string) => {
    const request = http.expectOne((candidate) => candidate.url === base + path);
    expect(request.request.method).toBe(method);
    expect(request.request.params.get('project')).toBe('demo');
    return request;
  };

  it('reads the library and makes every list a list', async () => {
    const result = firstValueFrom(api.library(context));
    expectOne('GET', '/pipes').flush({ std: [{ ...MASK, inputs: null, parameters: null }], builtin: null, project: null });
    const library = await result;
    expect(library.builtin).toEqual([]);
    expect(library.std[0].inputs).toEqual([]);
    expect(library.std[0].outputs).toEqual(MASK.outputs);
    expect(library.features).toEqual({});
    expect(library.allowPipes).toEqual([]);
  });

  it('lists the ids of the environments, on the branch of the project address', async () => {
    const result = firstValueFrom(api.environments(context, 'main'));
    const request = expectOne('GET', '/environments/all_environments');
    expect(request.request.params.get('branch')).toBe('main');
    expect(request.request.params.get('storage')).toBe('local');
    request.flush([{ id: 'local', title: 'local' }, { title: 'no id' }, { id: 'prod' }]);
    expect(await result).toEqual(['local', 'prod']);
    const none = firstValueFrom(api.environments(context));
    const bare = expectOne('GET', '/environments/all_environments');
    expect(bare.request.params.has('branch')).toBe(false);
    bare.flush(null);
    expect(await none).toEqual([]);
  });

  it('searches the registry with the query and a limit', async () => {
    const result = firstValueFrom(api.searchRegistry(context, 'lower case'));
    const request = expectOne('GET', '/pipes/search');
    expect(request.request.params.get('q')).toBe('lower case');
    expect(request.request.params.get('limit')).toBe('20');
    request.flush({ registry: 'r', pipes: [{ id: 'acme/lowercase', latest: '0.1.0', keywords: null, languages: ['starlark'], runtimes: null, deprecated: false }] });
    expect((await result).pipes[0]).toMatchObject({ keywords: [], runtimes: [], languages: ['starlark'] });
  });

  it('imports a pipe by reference', async () => {
    const result = firstValueFrom(api.importPipe(context, 'acme/lowercase'));
    const request = expectOne('POST', '/pipes/import');
    expect(request.request.body).toEqual({ reference: 'acme/lowercase' });
    request.flush({ pipe: MASK, lockfile: 'openflange.lock.yaml' });
    expect((await result).pipe.id).toBe('mask-email');
  });

  it('lists, reads, validates and deletes pipelines at their routes', async () => {
    const list = firstValueFrom(api.list(context));
    expectOne('GET', '/pipelines').flush({ pipelines: null });
    expect(await list).toEqual([]);

    const get = firstValueFrom(api.get(context, 'customer emails'));
    expectOne('GET', '/pipelines/customer%20emails').flush({ ...pipelineOf(), layout: undefined });
    expect((await get).layout).toBeNull();

    const validate = firstValueFrom(api.validate(context, 'customer-emails', { document: EMAILS }));
    const request = expectOne('POST', '/pipelines/customer-emails/validate');
    expect(request.request.body).toEqual({ document: EMAILS });
    request.flush({ ok: true, errors: null, warnings: null });
    expect(await validate).toEqual({ ok: true, errors: [], warnings: [] });

    const removed = firstValueFrom(api.delete(context, 'customer-emails'));
    expectOne('DELETE', '/pipelines/customer-emails').flush({ ok: true });
    expect(await removed).toBeUndefined();
  });

  it('saves with the hash it read and the layout, and saves positions on the layout route', async () => {
    const save = firstValueFrom(api.save(context, 'customer-emails', { document: EMAILS, ifHash: 'sha256-1', draft: true }));
    const request = expectOne('PUT', '/pipelines/customer-emails');
    expect(request.request.body).toEqual({ document: EMAILS, ifHash: 'sha256-1', draft: true });
    request.flush(pipelineOf(EMAILS, { hash: 'sha256-2', draft: true }));
    expect(await save).toMatchObject({ hash: 'sha256-2', draft: true });

    const layout = firstValueFrom(api.saveLayout(context, 'customer-emails', { nodes: { mask: { x: 1, y: 2 } } }));
    const put = expectOne('PUT', '/pipelines/customer-emails/layout');
    expect(put.request.body).toEqual({ nodes: { mask: { x: 1, y: 2 } } });
    put.flush({ ok: true });
    await layout;
  });

  it('saves a draft without the key on an agent that does not know drafts', async () => {
    const save = firstValueFrom(api.save(context, 'p', { document: EMAILS, draft: true }));
    expectOne('PUT', '/pipelines/p').flush(envelope('INVALID_REQUEST', 'json: unknown field "draft"'), { status: 400, statusText: 'Bad Request' });
    const retry = expectOne('PUT', '/pipelines/p');
    expect(retry.request.body).toEqual({ document: EMAILS });
    retry.flush(pipelineOf());
    expect((await save).hash).toBe('sha256-1');
  });

  it('does not retry a draft the agent refused for another reason', async () => {
    const save = firstValueFrom(api.save(context, 'p', { document: EMAILS, draft: true }));
    expectOne('PUT', '/pipelines/p').flush(envelope('REVISION_CONFLICT', 'the pipeline was changed since it was read; read it again'), { status: 409, statusText: 'Conflict' });
    await expect(save).rejects.toMatchObject({ conflict: true });
  });

  it('starts, polls, lists and cancels runs', async () => {
    const started = firstValueFrom(api.startRun(context, 'p', { environment: 'local', securityContextId: 'sc' }));
    const post = expectOne('POST', '/pipelines/p/runs');
    expect(post.request.body).toEqual({ environment: 'local', securityContextId: 'sc' });
    post.flush({ ...runOf('pending', 0), nodes: null, datasets: null, inputs: null }, { status: 202, statusText: 'Accepted' });
    expect(await started).toMatchObject({ nodes: [], datasets: [], inputs: {} });

    const poll = firstValueFrom(api.run(context, 'p', 'run-1', { since: 3, wait: 20 }));
    const get = expectOne('GET', '/pipelines/p/runs/run-1');
    expect(get.request.params.get('since')).toBe('3');
    expect(get.request.params.get('wait')).toBe('20');
    get.flush(runOf('completed', 4));
    expect((await poll).state).toBe('completed');

    const once = firstValueFrom(api.run(context, 'p', 'run-1'));
    const plain = expectOne('GET', '/pipelines/p/runs/run-1');
    expect(plain.request.params.has('wait')).toBe(false);
    plain.flush(runOf('completed', 4));
    await once;

    const runs = firstValueFrom(api.runs(context, 'p'));
    expectOne('GET', '/pipelines/p/runs').flush({ runs: [runOf('completed', 4)] });
    expect(await runs).toHaveLength(1);

    const cancelled = firstValueFrom(api.cancelRun(context, 'p', 'run-1'));
    expectOne('DELETE', '/pipelines/p/runs/run-1').flush(runOf('cancelled', 5));
    expect((await cancelled).state).toBe('cancelled');
  });

  it('reads a port preview and the log of a run', async () => {
    const preview = firstValueFrom(api.preview(context, 'p', 'run-1', { node: 'mask', port: 'email', direction: 'outputs' }));
    const get = expectOne('GET', '/pipelines/p/runs/run-1/preview');
    expect(get.request.params.get('node')).toBe('mask');
    expect(get.request.params.get('port')).toBe('email');
    expect(get.request.params.get('direction')).toBe('outputs');
    get.flush({ runId: 'run-1', node: 'mask', port: 'email', items: null, columns: null, limit: 100, truncated: false, records: 0, complete: true });
    expect(await preview).toMatchObject({ items: [], columns: [] });

    const external = firstValueFrom(api.preview(context, 'p', 'run-1', { port: 'masked' }));
    const out = expectOne('GET', '/pipelines/p/runs/run-1/preview');
    expect(out.request.params.has('node')).toBe(false);
    out.flush({ items: [], columns: [] });
    await external;

    const logs = firstValueFrom(api.logs(context, 'p', 'run-1', 7));
    const request = expectOne('GET', '/pipelines/p/runs/run-1/logs');
    expect(request.request.params.get('since')).toBe('7');
    request.flush({ runId: 'run-1', entries: null, next: 7, dropped: false });
    expect((await logs).entries).toEqual([]);

    const first = firstValueFrom(api.logs(context, 'p', 'run-1'));
    const all = expectOne('GET', '/pipelines/p/runs/run-1/logs');
    expect(all.request.params.has('since')).toBe(false);
    all.flush({ runId: 'run-1', entries: [], next: 0, dropped: false });
    await first;
  });

  it('lists, reads, refreshes and deletes pipeline datasets', async () => {
    const list = firstValueFrom(api.datasets(context));
    expectOne('GET', '/pipeline-datasets').flush({ available: true, datasets: null });
    expect(await list).toEqual({ available: true, datasets: [] });

    const one = firstValueFrom(api.dataset(context, 'masked-emails'));
    expectOne('GET', '/pipeline-datasets/masked-emails').flush({ name: 'masked-emails', rows: 5 });
    expect((await one).rows).toBe(5);

    const rows = firstValueFrom(api.datasetRows(context, 'masked-emails', 50));
    const get = expectOne('GET', '/pipeline-datasets/masked-emails/rows');
    expect(get.request.params.get('limit')).toBe('50');
    get.flush({ name: 'masked-emails', items: null, columns: null, limit: 50, truncated: false, rows: 0 });
    expect((await rows).items).toEqual([]);

    const refresh = firstValueFrom(api.refreshDataset(context, 'masked-emails', { environment: 'local', securityContextId: 'sc' }));
    const post = expectOne('POST', '/pipeline-datasets/masked-emails/refresh');
    expect(post.request.body).toEqual({ environment: 'local', securityContextId: 'sc' });
    post.flush(runOf('pending', 0));
    expect((await refresh).runId).toBe('run-1');

    const removed = firstValueFrom(api.deleteDataset(context, 'masked-emails'));
    expectOne('DELETE', '/pipeline-datasets/masked-emails').flush({ ok: true });
    await removed;
  });

  it('turns an error envelope into a PipelineApiError with the findings', async () => {
    const result = firstValueFrom(api.save(context, 'p', { document: EMAILS }));
    expectOne('PUT', '/pipelines/p').flush(
      envelope('INVALID_REQUEST', 'the pipeline does not validate', { validation: BROKEN, problems: BROKEN.errors }),
      { status: 400, statusText: 'Bad Request' },
    );
    const error = (await result.catch((e) => e)) as PipelineApiError;
    expect(error).toBeInstanceOf(PipelineApiError);
    expect(error.validation?.errors).toHaveLength(2);
    expect(error.problems).toHaveLength(2);
    expect(error.hint).toBe('did you mean `lowercase.outputs.text`?');
  });
});

describe('toPipelineApiError', () => {
  const http = (status: number, body: unknown) => toPipelineApiError(new HttpErrorResponse({ status, error: body }));

  it('explains the write capability, with the flag to start the agent with', () => {
    const error = http(403, envelope('ACCESS_DENIED', 'writes are not allowed'));
    expect(error.writeRefused).toBe(true);
    expect(error.message).toContain('datatug serve --allow-writes');
  });

  it('recognises a conflict and a refusal of rows to an agent', () => {
    expect(http(409, envelope('REVISION_CONFLICT', 'changed')).conflict).toBe(true);
    expect(http(409, envelope('STALE_CONTEXT', 'stale')).conflict).toBe(false);
    const rows = http(403, envelope('FIELD_PROTECTION_RAW_REFUSED', 'rows are not sent to agents'));
    expect(rows.rowsRefused).toBe(true);
    expect(rows.writeRefused).toBe(false);
    expect(rows.message).toBe('rows are not sent to agents');
  });

  it('falls back to words of its own when the agent gave none', () => {
    expect(http(0, null).message).toContain('Could not reach');
    expect(http(404, 'not json').message).toContain('does not have this');
    expect(http(429, {}).message).toContain('Eight runs');
    expect(http(500, {}).message).toBe('The agent could not complete this request.');
    expect(http(401, {}).message).toContain('session');
    expect(http(403, {}).message).toBe('The agent refused this request.');
    expect(http(400, envelope('INVALID_REQUEST', 'bad', { validation: 'nope' })).validation).toBeUndefined();
  });

  it('passes its own errors through and wraps anything else', () => {
    const own = new PipelineApiError(400, 'X', 'm');
    expect(toPipelineApiError(own)).toBe(own);
    expect(toPipelineApiError(new Error('boom')).message).toBe('boom');
    expect(toPipelineApiError('odd')).toMatchObject({ status: -1, message: 'The agent could not complete this request.' });
    expect(own.hint).toBeUndefined();
  });
});

describe('normalizers and model helpers', () => {
  it('tolerate what Go leaves null', () => {
    expect(normalizeLibrary(undefined as unknown as PipeLibrary)).toMatchObject({ std: [], builtin: [], project: [], adapters: [] });
    expect(normalizePipeline({ id: 'p', yaml: '', document: null, hash: 'h' } as unknown as Pipeline)).toMatchObject({ document: null, layout: null });
    expect(normalizePipeline(pipelineOf({ nodes: null } as never)).document?.nodes).toEqual([]);
    expect(normalizeRun({ ...runOf('running', 1), outputs: null } as RunStatus).outputs).toEqual({});
  });

  it('say what the library says about a pipe on this host', () => {
    expect(pipeAvailability(MASK)).toEqual({ usable: true, runnable: true });
    expect(pipeAvailability(R_PIPE)).toEqual({ usable: false, runnable: false, reason: 'Rscript is not installed on this host' });
    expect(pipeAvailability({ ...R_PIPE, unsupported: undefined }).reason).toBe('This host cannot run this pipe.');
    expect(pipeAvailability(PYTHON)).toEqual({
      usable: true,
      runnable: false,
      reason: 'this agent runs no python pipes',
      allowWith: '--allow-pipes=python:pipes/score/score.py',
    });
    expect(pipeAvailability({ ...PYTHON, notRunnable: undefined, allowWith: undefined })).toMatchObject({ runnable: false, reason: expect.stringContaining('datatug pipeline run --grant') });
  });

  it('know terminal states and bindings', () => {
    expect(['completed', 'failed', 'cancelled'].every((s) => isTerminal(s as never))).toBe(true);
    expect(isTerminal('running')).toBe(false);
    expect(isTerminal(undefined)).toBe(false);
    expect(isBinding({ $param: 'a' })).toBe(true);
    expect(isBinding({ $secret: 'a' })).toBe(false);
    expect(isBinding(['$param'])).toBe(false);
    expect(isBinding(null)).toBe(false);
  });
});
