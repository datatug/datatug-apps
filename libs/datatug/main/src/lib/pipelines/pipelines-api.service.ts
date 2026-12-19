import {
  HttpClient,
  HttpErrorResponse,
  HttpParams,
} from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, catchError, map, throwError } from 'rxjs';
import { buildAgentUrl } from '../services/repo/agent-url';
import type {
  DatasetRows,
  ImportResult,
  PipeLibrary,
  Pipeline,
  PipelineDataset,
  PipelineDatasets,
  PipelineLayout,
  PipelineSummary,
  PortPreview,
  Problem,
  RegistrySearch,
  RunLogs,
  RunRequest,
  RunStatus,
  SavePipelineRequest,
  ValidateRequest,
  Validation,
} from './pipelines.models';

/** The agent and the project the pipelines belong to. */
export interface PipelinesContext {
  readonly agentStoreId: string;
  readonly project: string;
}

/**
 * A failed call, in the words of the server where it gave any: `code` is `error.code` of the envelope
 * (`ACCESS_DENIED`, `REVISION_CONFLICT`, ...), `problems` are `details.problems`, `validation` is
 * `details.validation` of a refused strict save.
 */
export class PipelineApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly problems: readonly Problem[] = [],
    readonly validation?: Validation,
  ) {
    super(message);
    this.name = 'PipelineApiError';
  }

  /** The agent was started without `--allow-writes`. */
  get writeRefused(): boolean {
    return this.status === 403 && this.code === 'ACCESS_DENIED';
  }

  get conflict(): boolean {
    return this.status === 409 && this.code === 'REVISION_CONFLICT';
  }

  /** Rows are never sent to an agent (an AI assistant acting through the API). */
  get rowsRefused(): boolean {
    return this.code === 'FIELD_PROTECTION_RAW_REFUSED';
  }

  /** The first hint of the findings: often a `did you mean`. */
  get hint(): string | undefined {
    return this.problems.find((problem) => problem.hint)?.hint;
  }
}

const FALLBACK: Readonly<Record<number, string>> = {
  0: 'Could not reach this project’s agent. Check that `datatug serve` is running, then retry.',
  401: 'The agent did not accept this session. Open the project from the agent’s link again.',
  403: 'The agent refused this request.',
  404: 'The agent does not have this. It may have been removed, or the agent is older than pipelines: update the DataTug CLI.',
  429: 'Eight runs are already in progress on this agent. Wait for one to end, then retry.',
};

interface ErrorEnvelope {
  readonly error?: { readonly code?: unknown; readonly message?: unknown };
  readonly details?: {
    readonly problems?: unknown;
    readonly validation?: unknown;
  };
}

function asValidation(value: unknown): Validation | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const validation = value as Partial<Validation>;
  return {
    ok: !!validation.ok,
    errors: Array.isArray(validation.errors) ? validation.errors : [],
    warnings: Array.isArray(validation.warnings) ? validation.warnings : [],
  };
}

export function toPipelineApiError(error: unknown): PipelineApiError {
  if (error instanceof PipelineApiError) return error;
  if (error instanceof HttpErrorResponse) {
    const body = (
      error.error && typeof error.error === 'object' ? error.error : {}
    ) as ErrorEnvelope;
    const code = typeof body.error?.code === 'string' ? body.error.code : '';
    const said =
      typeof body.error?.message === 'string' ? body.error.message : '';
    const problems = Array.isArray(body.details?.problems)
      ? (body.details.problems as Problem[])
      : [];
    const message =
      error.status === 403 && code === 'ACCESS_DENIED'
        ? 'This agent is read-only. Restart it with `datatug serve --allow-writes` to change the project.'
        : said ||
          FALLBACK[error.status] ||
          'The agent could not complete this request.';
    return new PipelineApiError(
      error.status,
      code,
      message,
      problems,
      asValidation(body.details?.validation),
    );
  }
  return new PipelineApiError(
    -1,
    '',
    error instanceof Error && error.message
      ? error.message
      : 'The agent could not complete this request.',
  );
}

const list = <T>(value: readonly T[] | null | undefined): readonly T[] =>
  Array.isArray(value) ? value : [];

/** Go encodes a never-allocated slice or map as `null`; make every list a list once, here. */
export function normalizeLibrary(library: PipeLibrary): PipeLibrary {
  const pipes = (items: PipeLibrary['std'] | null | undefined) =>
    list(items).map((pipe) => ({
      ...pipe,
      inputs: list(pipe.inputs),
      outputs: list(pipe.outputs),
      parameters: list(pipe.parameters),
    }));
  return {
    ...library,
    std: pipes(library?.std),
    builtin: pipes(library?.builtin),
    project: pipes(library?.project),
    adapters: list(library?.adapters),
    features: library?.features ?? {},
    allowPipes: list(library?.allowPipes),
  };
}

export function normalizeValidation(validation: Validation): Validation {
  return {
    ...validation,
    ok: !!validation?.ok,
    errors: list(validation?.errors),
    warnings: list(validation?.warnings),
  };
}

export function normalizePipeline(pipeline: Pipeline): Pipeline {
  return {
    ...pipeline,
    document: pipeline.document
      ? { ...pipeline.document, nodes: list(pipeline.document.nodes) }
      : null,
    layout: pipeline.layout ?? null,
    ...(pipeline.validation
      ? { validation: normalizeValidation(pipeline.validation) }
      : {}),
  };
}

export function normalizeRun(run: RunStatus): RunStatus {
  return {
    ...run,
    nodes: list(run.nodes),
    datasets: list(run.datasets),
    inputs: run.inputs ?? {},
    outputs: run.outputs ?? {},
  };
}

/** Client of the pipelines routes of `datatug serve`. Every failure is a {@link PipelineApiError}. */
@Injectable({ providedIn: 'root' })
export class PipelinesApiService {
  private readonly http = inject(HttpClient);

  private url(context: PipelinesContext, path: string): string {
    return buildAgentUrl(context.agentStoreId, path);
  }

  private params(
    context: PipelinesContext,
    extra: Readonly<Record<string, string | number | undefined>> = {},
  ): HttpParams {
    let params = new HttpParams().set('project', context.project);
    for (const [key, value] of Object.entries(extra))
      if (value !== undefined && value !== '')
        params = params.set(key, String(value));
    return params;
  }

  private read<T>(
    context: PipelinesContext,
    path: string,
    extra?: Readonly<Record<string, string | number | undefined>>,
  ): Observable<T> {
    return this.http
      .get<T>(this.url(context, path), { params: this.params(context, extra) })
      .pipe(catchError((error) => throwError(() => toPipelineApiError(error))));
  }

  private send<T>(
    method: 'POST' | 'PUT' | 'DELETE',
    context: PipelinesContext,
    path: string,
    body?: unknown,
  ): Observable<T> {
    return this.http
      .request<T>(method, this.url(context, path), {
        params: this.params(context),
        ...(body === undefined ? {} : { body }),
      })
      .pipe(catchError((error) => throwError(() => toPipelineApiError(error))));
  }

  private static pipeline(id: string): string {
    return `/pipelines/${encodeURIComponent(id)}`;
  }

  // ------------------------------------------------------------ environments

  /**
   * The ids of the environments of the project, as the agent lists them (`environments/all_environments`), to
   * choose where a run reads. `branch` is the branch of the project address; a local project read without it is
   * refused by the agent.
   */
  environments(
    context: PipelinesContext,
    branch?: string,
  ): Observable<string[]> {
    return this.read<readonly { id?: string }[] | null>(
      context,
      '/environments/all_environments',
      { storage: 'local', branch },
    ).pipe(
      map((items) =>
        (items ?? [])
          .map((item) => item?.id)
          .filter((id): id is string => typeof id === 'string' && !!id),
      ),
    );
  }

  // ------------------------------------------------------------ pipes

  library(context: PipelinesContext): Observable<PipeLibrary> {
    return this.read<PipeLibrary>(context, '/pipes').pipe(map(normalizeLibrary));
  }

  searchRegistry(
    context: PipelinesContext,
    query: string,
    limit = 20,
  ): Observable<RegistrySearch> {
    return this.read<RegistrySearch>(context, '/pipes/search', {
      q: query,
      limit,
    }).pipe(
      map((result) => ({
        ...result,
        pipes: list(result?.pipes).map((pipe) => ({
          ...pipe,
          keywords: list(pipe.keywords),
          languages: list(pipe.languages),
          runtimes: list(pipe.runtimes),
        })),
      })),
    );
  }

  importPipe(
    context: PipelinesContext,
    reference: string,
  ): Observable<ImportResult> {
    return this.send<ImportResult>('POST', context, '/pipes/import', {
      reference,
    });
  }

  // ------------------------------------------------------------ pipelines

  list(context: PipelinesContext): Observable<readonly PipelineSummary[]> {
    return this.read<{ pipelines: PipelineSummary[] | null }>(
      context,
      '/pipelines',
    ).pipe(map((response) => list(response?.pipelines)));
  }

  get(context: PipelinesContext, id: string): Observable<Pipeline> {
    return this.read<Pipeline>(context, PipelinesApiService.pipeline(id)).pipe(
      map(normalizePipeline),
    );
  }

  save(
    context: PipelinesContext,
    id: string,
    request: SavePipelineRequest,
  ): Observable<Pipeline> {
    const put = (body: SavePipelineRequest) =>
      this.send<Pipeline>(
        'PUT',
        context,
        PipelinesApiService.pipeline(id),
        body,
      ).pipe(map(normalizePipeline));
    if (!request.draft) return put(request);
    return put(request).pipe(
      catchError((error: PipelineApiError) => {
        // An agent older than drafts refuses the key it does not know, and keeps work in progress without it.
        if (
          error.status !== 400 ||
          error.validation ||
          !/\bdraft\b/i.test(error.message)
        )
          return throwError(() => error);
        const rest: SavePipelineRequest = { ...request };
        delete (rest as { draft?: boolean }).draft;
        return put(rest);
      }),
    );
  }

  saveLayout(
    context: PipelinesContext,
    id: string,
    layout: PipelineLayout,
  ): Observable<void> {
    return this.send<unknown>(
      'PUT',
      context,
      `${PipelinesApiService.pipeline(id)}/layout`,
      layout,
    ).pipe(map(() => undefined));
  }

  delete(context: PipelinesContext, id: string): Observable<void> {
    return this.send<unknown>(
      'DELETE',
      context,
      PipelinesApiService.pipeline(id),
    ).pipe(map(() => undefined));
  }

  validate(
    context: PipelinesContext,
    id: string,
    request: ValidateRequest,
  ): Observable<Validation> {
    return this.send<Validation>(
      'POST',
      context,
      `${PipelinesApiService.pipeline(id)}/validate`,
      request,
    ).pipe(map(normalizeValidation));
  }

  // ------------------------------------------------------------ runs

  startRun(
    context: PipelinesContext,
    id: string,
    request: RunRequest,
  ): Observable<RunStatus> {
    return this.send<RunStatus>(
      'POST',
      context,
      `${PipelinesApiService.pipeline(id)}/runs`,
      request,
    ).pipe(map(normalizeRun));
  }

  /** With `since` and `wait` the agent answers when the run changed, ended, or after `wait` seconds. */
  run(
    context: PipelinesContext,
    id: string,
    runId: string,
    poll?: { readonly since: number; readonly wait: number },
  ): Observable<RunStatus> {
    return this.read<RunStatus>(
      context,
      `${PipelinesApiService.pipeline(id)}/runs/${encodeURIComponent(runId)}`,
      poll ? { since: poll.since, wait: poll.wait } : undefined,
    ).pipe(map(normalizeRun));
  }

  runs(context: PipelinesContext, id: string): Observable<readonly RunStatus[]> {
    return this.read<{ runs: RunStatus[] | null }>(
      context,
      `${PipelinesApiService.pipeline(id)}/runs`,
    ).pipe(map((response) => list(response?.runs).map(normalizeRun)));
  }

  cancelRun(
    context: PipelinesContext,
    id: string,
    runId: string,
  ): Observable<RunStatus> {
    return this.send<RunStatus>(
      'DELETE',
      context,
      `${PipelinesApiService.pipeline(id)}/runs/${encodeURIComponent(runId)}`,
    ).pipe(map(normalizeRun));
  }

  preview(
    context: PipelinesContext,
    id: string,
    runId: string,
    at: {
      readonly node?: string;
      readonly port: string;
      readonly direction?: 'inputs' | 'outputs';
    },
  ): Observable<PortPreview> {
    return this.read<PortPreview>(
      context,
      `${PipelinesApiService.pipeline(id)}/runs/${encodeURIComponent(runId)}/preview`,
      { node: at.node, port: at.port, direction: at.direction },
    ).pipe(
      map((preview) => ({
        ...preview,
        items: list(preview.items),
        columns: list(preview.columns),
      })),
    );
  }

  logs(
    context: PipelinesContext,
    id: string,
    runId: string,
    since = 0,
  ): Observable<RunLogs> {
    return this.read<RunLogs>(
      context,
      `${PipelinesApiService.pipeline(id)}/runs/${encodeURIComponent(runId)}/logs`,
      since ? { since } : undefined,
    ).pipe(map((logs) => ({ ...logs, entries: list(logs.entries) })));
  }

  // ------------------------------------------------------------ pipeline datasets

  datasets(context: PipelinesContext): Observable<PipelineDatasets> {
    return this.read<PipelineDatasets>(context, '/pipeline-datasets').pipe(
      map((response) => ({
        ...response,
        available: !!response?.available,
        datasets: list(response?.datasets),
      })),
    );
  }

  dataset(context: PipelinesContext, name: string): Observable<PipelineDataset> {
    return this.read<PipelineDataset>(
      context,
      `/pipeline-datasets/${encodeURIComponent(name)}`,
    );
  }

  datasetRows(
    context: PipelinesContext,
    name: string,
    limit = 100,
  ): Observable<DatasetRows> {
    return this.read<DatasetRows>(
      context,
      `/pipeline-datasets/${encodeURIComponent(name)}/rows`,
      { limit },
    ).pipe(
      map((rows) => ({
        ...rows,
        items: list(rows.items),
        columns: list(rows.columns),
      })),
    );
  }

  refreshDataset(
    context: PipelinesContext,
    name: string,
    request: RunRequest,
  ): Observable<RunStatus> {
    return this.send<RunStatus>(
      'POST',
      context,
      `/pipeline-datasets/${encodeURIComponent(name)}/refresh`,
      request,
    ).pipe(map(normalizeRun));
  }

  deleteDataset(context: PipelinesContext, name: string): Observable<void> {
    return this.send<unknown>(
      'DELETE',
      context,
      `/pipeline-datasets/${encodeURIComponent(name)}`,
    ).pipe(map(() => undefined));
  }
}
