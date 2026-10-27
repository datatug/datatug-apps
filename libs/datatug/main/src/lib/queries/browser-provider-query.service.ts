import { Injectable } from '@angular/core';
import {
  isJoinedTugQLQuery,
  isRecursiveTugQLQuery,
  parseTugQLYaml,
  type QueryCursor,
} from '@dalgo/core';
import { decodeTypedValue, type TypedValue } from '@sneat/datatug-semantic';
import type { FederatedQueryResult } from './federated-query-executor';
import type { ITextQueryRequest } from '../models/definition/query-def';
import { QueryType } from '../models/definition/query-def';
import {
  QueryDispatchError,
  type QueryDispatchPlan,
  type QueryDispatchRequest,
} from './query-dispatch';
import { isTugqlYamlRequest } from './tugql-representation';
import type {
  BrowserProviderCapabilities,
  BrowserProviderQueryPage,
  BrowserProviderRuntimeBinding,
  BrowserProviderStructuredQuery,
} from './browser-provider-contract';
import {
  browserProviderScopeMatches,
  normalizeBrowserProviderProfile,
  type BrowserProviderProfile,
} from './browser-provider-profile';

export interface BrowserProviderQueryLimits {
  readonly maxRows: number;
  readonly maxPages: number;
  readonly maxBytes: number;
  readonly maxColumns: number;
  readonly maxLimit: number;
  readonly deadlineMs: number;
}

const DEFAULT_LIMITS: BrowserProviderQueryLimits = Object.freeze({
  maxRows: 1000,
  maxPages: 20,
  maxBytes: 2 * 1024 * 1024,
  maxColumns: 40,
  maxLimit: 1000,
  deadlineMs: 30_000,
});

export interface BrowserProviderExecutionSession {
  readonly result: Promise<FederatedQueryResult>;
  getPage(index: number, resultSet?: string): Promise<TypedValue[][]>;
  cancel(): Promise<void>;
  dispose(): Promise<void>;
}

interface PreparedQuery {
  readonly binding: BrowserProviderRuntimeBinding;
  readonly profile: BrowserProviderProfile;
  readonly query: BrowserProviderStructuredQuery;
  readonly limits: BrowserProviderQueryLimits;
}

interface FetchedPage {
  readonly rows: TypedValue[][];
  readonly columns: { readonly name: string; readonly type: string }[];
  readonly nextCursor?: QueryCursor;
  readonly truncated: boolean;
  readonly budget: 'rows' | 'bytes' | undefined;
}

const TYPED_VALUE_KINDS = new Set([
  'string',
  'number',
  'integer',
  'decimal',
  'boolean',
  'date',
  'datetime',
  'null',
]);

/** A single adapter page larger than this is refused rather than materialised. */
const MAX_ADAPTER_PAGE_RECORDS = 10_000;

const abortError = (): Error => {
  const error = new Error('The browser provider query was cancelled.');
  error.name = 'AbortError';
  return error;
};

const deadlineError = (limits: BrowserProviderQueryLimits): QueryDispatchError =>
  new QueryDispatchError(
    `The browser provider query exceeded the ${Math.round(limits.deadlineMs / 1000)}-second browser limit. Narrow the query.`,
  );

const closedError = (): QueryDispatchError =>
  new QueryDispatchError('The browser provider result was closed.');

const tighter = (base: number, ...declared: (number | undefined)[]): number =>
  Math.min(base, ...declared.filter((value): value is number => value !== undefined));

const resolveLimits = (
  capabilities: BrowserProviderCapabilities,
  overrides: Partial<BrowserProviderQueryLimits> | undefined,
): BrowserProviderQueryLimits => Object.freeze({
  maxRows: tighter(DEFAULT_LIMITS.maxRows, capabilities.maxRows, overrides?.maxRows),
  maxPages: tighter(DEFAULT_LIMITS.maxPages, capabilities.maxPages, overrides?.maxPages),
  maxBytes: tighter(DEFAULT_LIMITS.maxBytes, capabilities.maxBytes, overrides?.maxBytes),
  maxColumns: tighter(DEFAULT_LIMITS.maxColumns, overrides?.maxColumns),
  maxLimit: tighter(DEFAULT_LIMITS.maxLimit, capabilities.maxLimit, overrides?.maxLimit),
  deadlineMs: tighter(DEFAULT_LIMITS.deadlineMs, overrides?.deadlineMs),
});

const byteLength = (value: string): number =>
  new TextEncoder().encode(value).byteLength;

/** Bounded size estimate; 64-bit integers are counted by their exact text form. */
const recordBytes = (data: Readonly<Record<string, unknown>>): number => {
  try {
    return byteLength(JSON.stringify(data, (_key, value: unknown) =>
      typeof value === 'bigint' ? value.toString() : value));
  } catch {
    // An unmeasurable record is charged the whole budget instead of bypassing it.
    return Number.MAX_SAFE_INTEGER;
  }
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

function readCursor(value: unknown): QueryCursor | undefined {
  if (value === undefined) return undefined;
  const values = isRecord(value) ? value['values'] : undefined;
  if (!Array.isArray(values) || values.length < 1)
    throw new QueryDispatchError('The browser provider returned an invalid continuation cursor.');
  return Object.freeze({ values: Object.freeze(structuredClone(values)) });
}

function cursorEquals(left: QueryCursor, right: QueryCursor): boolean {
  return JSON.stringify(left.values) === JSON.stringify(right.values);
}

function readPage(value: BrowserProviderQueryPage): {
  readonly records: readonly { readonly data: Readonly<Record<string, unknown>> }[];
  readonly nextCursor?: QueryCursor;
} {
  const source = value as unknown as Record<string, unknown>;
  const rawRecords = source['records'];
  if (!Array.isArray(rawRecords))
    throw new QueryDispatchError('The browser provider returned an invalid query result.');
  if (rawRecords.length > MAX_ADAPTER_PAGE_RECORDS)
    throw new QueryDispatchError('The browser provider returned an oversized page. Narrow the query or use a smaller adapter page.');
  const records = rawRecords.map((record: unknown) => {
    const data = isRecord(record) ? record['data'] : undefined;
    if (!isRecord(data))
      throw new QueryDispatchError('The browser provider returned an invalid query record.');
    return Object.freeze({ data: Object.freeze(data) });
  });
  const rawNext = source['nextCursor'];
  return Object.freeze({
    records: Object.freeze(records),
    ...(rawNext !== undefined ? { nextCursor: readCursor(rawNext) } : {}),
  });
}

function typedCell(value: unknown, declaredType: string): TypedValue {
  if (value === null || value === undefined) return { type: 'null', value: null };
  // An adapter may already return a typed value; preserve its declared identity.
  if (
    isRecord(value) &&
    Object.keys(value).length === 2 &&
    typeof value['type'] === 'string' &&
    TYPED_VALUE_KINDS.has(value['type']) &&
    Object.hasOwn(value, 'value')
  )
    return decodeTypedValue(value);
  if (typeof value === 'boolean') return { type: 'boolean', value };
  if (typeof value === 'bigint') return { type: 'integer', value: value.toString() };
  if (typeof value === 'string') {
    if (declaredType === 'integer' || declaredType === 'decimal' ||
      declaredType === 'date' || declaredType === 'datetime')
      return decodeTypedValue({ type: declaredType, value });
    return { type: 'string', value };
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    if (declaredType === 'integer') {
      if (!Number.isSafeInteger(value))
        throw new QueryDispatchError('The browser provider returned an unsafe integer.');
      return { type: 'integer', value: String(value) };
    }
    if (declaredType === 'decimal')
      throw new QueryDispatchError('The browser provider returned an unquoted exact decimal.');
    return { type: 'number', value };
  }
  if (typeof value === 'object' && value !== null)
    return { type: 'string', value: JSON.stringify(value) };
  throw new QueryDispatchError('The browser provider returned a value that cannot be shown in this result.');
}

function inferType(
  records: readonly { readonly data: Readonly<Record<string, unknown>> }[],
  name: string,
): string {
  for (const record of records) {
    const value = record.data[name];
    if (value === null || value === undefined) continue;
    if (typeof value === 'boolean') return 'boolean';
    if (typeof value === 'bigint') return 'integer';
    if (typeof value === 'number') return Number.isSafeInteger(value) ? 'integer' : 'number';
    if (typeof value === 'string') return 'string';
    return 'unknown';
  }
  return 'unknown';
}

function resultColumns(
  records: readonly { readonly data: Readonly<Record<string, unknown>> }[],
  request: QueryDispatchRequest,
): { readonly name: string; readonly type: string }[] {
  const declared = request.definition.recordsets?.[0]?.columns ?? [];
  if (declared.length)
    return declared.map((column) => ({
      name: column.name,
      type: column.type || 'unknown',
    }));
  const names: string[] = [];
  for (const record of records)
    for (const name of Object.keys(record.data))
      if (!names.includes(name)) names.push(name);
  return names.map((name) => ({ name, type: inferType(records, name) }));
}

/** Runs the adapter's own cancellable call and stops waiting when the caller aborts. */
function callWithAbort<T>(
  operation: Promise<T>,
  signal: AbortSignal,
  failure: () => Error,
): Promise<T> {
  if (signal.aborted) return Promise.reject(failure());
  return new Promise<T>((resolve, reject) => {
    const aborted = () => reject(failure());
    signal.addEventListener('abort', aborted, { once: true });
    void operation.then(resolve, reject).finally(() => signal.removeEventListener('abort', aborted));
  });
}

function prepareQuery(
  request: QueryDispatchRequest,
  plan: QueryDispatchPlan,
  overrides: Partial<BrowserProviderQueryLimits> | undefined,
): PreparedQuery {
  if (plan.target.kind !== 'browser-provider')
    throw new QueryDispatchError('This browser provider session requires a browser provider execution plan.');
  const binding = plan.browserProviderRuntime;
  if (!binding)
    throw new QueryDispatchError('The selected browser provider runtime is unavailable. Open its profile again.');
  if (!browserProviderScopeMatches(binding.scope, request))
    throw new QueryDispatchError('The selected browser provider runtime belongs to another principal, project or environment.');
  if (!request.principal)
    throw new QueryDispatchError('Browser provider execution requires a signed-in principal.');
  if (!request.environment)
    throw new QueryDispatchError('Select an environment before running a browser provider query.');
  if (request.definition.federation)
    throw new QueryDispatchError('A federation plan cannot run on a single browser provider runtime.');
  if (request.definition.targets?.length)
    throw new QueryDispatchError('This saved query has legacy target settings that this browser provider runtime cannot apply.');
  if (Object.keys(request.parameters ?? {}).length || (request.definition.parameters?.length ?? 0) > 0)
    throw new QueryDispatchError('This browser provider query requires parameter binding support that is not available in this runtime.');
  if (request.definition.request.queryType !== QueryType.TugQL)
    throw new QueryDispatchError('This browser provider runtime supports structured TugQL queries only.');
  if (!isTugqlYamlRequest(request.definition.request))
    throw new QueryDispatchError('This browser provider runtime accepts the structured TugQL YAML form only.');
  const profile = normalizeBrowserProviderProfile(binding.profile, binding.profile.createdAt);
  const capabilities = binding.capabilities;
  if (capabilities.structuredTugQL === false)
    throw new QueryDispatchError('The selected browser provider runtime cannot execute structured TugQL queries.');
  if (typeof binding.executor.queryWithSignal !== 'function')
    throw new QueryDispatchError('The selected browser provider runtime cannot propagate cancellation. Use an adapter with queryWithSignal.');
  const limits = resolveLimits(capabilities, overrides);
  let parsed: ReturnType<typeof parseTugQLYaml>;
  try {
    parsed = parseTugQLYaml(
      (request.definition.request as ITextQueryRequest).text,
      profile.schema,
      { maxLimit: limits.maxLimit },
    );
  } catch (error) {
    const detail = error instanceof Error && error.message ? ` ${error.message}` : '';
    throw new QueryDispatchError(`This saved query is not supported by the selected browser provider.${detail}`);
  }
  if (isJoinedTugQLQuery(parsed) || isRecursiveTugQLQuery(parsed))
    throw new QueryDispatchError('This browser provider runtime accepts one source table per query. Use the admitted federated runtime for joins.');
  return Object.freeze({
    binding,
    profile,
    query: parsed as BrowserProviderStructuredQuery,
    limits,
  });
}

/**
 * Executes a saved structured TugQL query through a supplied modern TS adapter
 * executor. No vendor implementation lives here: the adapter owns transport,
 * credentials, provider pagination cursors and native error mapping, while this
 * service owns the browser row/byte/page budgets and session lifecycle.
 */
@Injectable({ providedIn: 'root' })
export class BrowserProviderQueryService {
  start(
    request: QueryDispatchRequest,
    plan: QueryDispatchPlan,
    overrides?: Partial<BrowserProviderQueryLimits>,
  ): BrowserProviderExecutionSession {
    const prepared = prepareQuery(request, plan, overrides);
    const controller = new AbortController();
    const relayAbort = () => controller.abort();
    if (request.signal?.aborted) controller.abort();
    else request.signal?.addEventListener('abort', relayAbort, { once: true });
    const deadline = typeof AbortSignal.timeout === 'function'
      ? AbortSignal.timeout(prepared.limits.deadlineMs)
      : undefined;
    const signal = deadline
      ? AbortSignal.any([controller.signal, deadline])
      : controller.signal;

    let terminal = false;
    let cancelled = false;
    let disposed = false;
    let dispatched = false;
    let gap = false;
    let pageCount = 0;
    let totalRows = 0;
    let totalBytes = 0;
    const pages: TypedValue[][][] = [];
    const cursors: (QueryCursor | undefined)[] = [];

    const disposeExecutor = async (): Promise<void> => {
      if (disposed) return;
      disposed = true;
      try {
        await prepared.binding.executor.dispose?.();
      } catch {
        // Session teardown is best effort; credentials are memory-only anyway.
      }
    };

    const failure = (): Error => {
      if (request.signal?.aborted || controller.signal.aborted) return abortError();
      if (deadline?.aborted) return deadlineError(prepared.limits);
      return abortError();
    };

    const invoke = async (query: BrowserProviderStructuredQuery): Promise<ReturnType<typeof readPage>> => {
      if (terminal) throw cancelled ? abortError() : closedError();
      if (signal.aborted) throw failure();
      if (!dispatched) {
        dispatched = true;
        request.onDispatched?.();
      }
      let pending: Promise<BrowserProviderQueryPage>;
      const queryWithSignal = prepared.binding.executor.queryWithSignal;
      if (!queryWithSignal)
        throw new QueryDispatchError('The selected browser provider runtime cannot propagate cancellation. Use an adapter with queryWithSignal.');
      try {
        pending = queryWithSignal(query, signal);
      } catch (error) {
        if (signal.aborted) throw failure();
        if (error instanceof QueryDispatchError) throw error;
        throw new QueryDispatchError('The browser provider query could not start. Check the connection and credentials.');
      }
      try {
        return readPage(await callWithAbort(pending, signal, failure));
      } catch (error) {
        if (request.signal?.aborted || controller.signal.aborted) throw abortError();
        if (deadline?.aborted) throw deadlineError(prepared.limits);
        if (error instanceof QueryDispatchError) throw error;
        // Adapter errors may embed request details; never surface or log them raw.
        throw new QueryDispatchError('The browser provider query failed. Check the connection and credentials, then retry.');
      }
    };

    const fetchPage = async (cursor: QueryCursor | undefined): Promise<FetchedPage> => {
      if (pageCount >= prepared.limits.maxPages)
        throw new QueryDispatchError('The browser provider result exceeded the browser page budget. Narrow the query.');
      pageCount++;
      const query = cursor
        ? Object.freeze({ ...prepared.query, startAfter: cursor })
        : prepared.query;
      const page = await invoke(query);
      if (cursor && page.nextCursor && cursorEquals(cursor, page.nextCursor))
        throw new QueryDispatchError('The browser provider returned a repeated continuation cursor.');
      const columns = resultColumns(page.records, request);
      if (columns.length > prepared.limits.maxColumns)
        throw new QueryDispatchError(`The browser provider result exceeds the browser limit of ${prepared.limits.maxColumns} columns. Narrow the query.`);
      const rows: TypedValue[][] = [];
      let pageBytes = 0;
      let budget: 'rows' | 'bytes' | undefined;
      for (const record of page.records) {
        if (totalRows + rows.length >= prepared.limits.maxRows) {
          budget = 'rows';
          break;
        }
        const row = columns.map((column) => {
          try {
            return typedCell(
              Object.hasOwn(record.data, column.name) ? record.data[column.name] : null,
              column.type,
            );
          } catch (error) {
            if (error instanceof QueryDispatchError) throw error;
            throw new QueryDispatchError('The browser provider returned a value that does not match its declared column type.');
          }
        });
        const bytes = recordBytes(record.data);
        if (totalBytes + pageBytes + bytes > prepared.limits.maxBytes) {
          if (!rows.length)
            throw new QueryDispatchError('The browser provider returned a row that exceeds the browser byte budget. Narrow the query.');
          budget = 'bytes';
          break;
        }
        rows.push(row);
        pageBytes += bytes;
      }
      totalRows += rows.length;
      totalBytes += pageBytes;
      return {
        rows,
        columns,
        ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
        truncated: budget !== undefined,
        budget,
      };
    };

    const result = (async (): Promise<FederatedQueryResult> => {
      const first = await fetchPage(undefined);
      pages.push(first.rows);
      cursors.push(first.nextCursor);
      if (first.truncated) gap = true;
      const pagination = prepared.binding.capabilities.pagination !== 'none';
      const budgetStops = !pagination ||
        totalRows >= prepared.limits.maxRows ||
        totalBytes >= prepared.limits.maxBytes ||
        pageCount >= prepared.limits.maxPages;
      const hasMore = !!first.nextCursor && !first.truncated && !budgetStops;
      const limitations: { policy: string; rowsFiltered: boolean; hiddenColumns: string[] }[] = [];
      if (first.truncated)
        limitations.push({
          policy: first.budget === 'bytes'
            ? 'The browser provider page exceeded the browser byte budget; its remaining rows were not returned. Narrow the query.'
            : 'The browser provider page exceeded the browser row budget; its remaining rows were not returned. Narrow the query.',
          rowsFiltered: false,
          hiddenColumns: [],
        });
      else if (first.nextCursor && !hasMore)
        limitations.push({
          policy: !pagination
            ? 'This browser provider does not offer result continuation; only the first page is shown.'
            : 'More provider rows are available, but this browser result reached its page, row or byte budget. Narrow the query.',
          rowsFiltered: false,
          hiddenColumns: [],
        });
      return {
        recordset: { columns: first.columns, rows: first.rows },
        limitations,
        bindingsApplied: [],
        truncated: first.truncated || (!!first.nextCursor && !hasMore),
        hasMore,
        provenance: {
          source: `Browser provider ${prepared.profile.providerId}`,
          collection: prepared.profile.resource,
          ...(request.queryId ? { queryId: request.queryId } : {}),
          mode: 'live',
          observedAt: new Date().toISOString(),
        },
        browserExecution: {
          runtime: 'browser-provider',
          providerId: prepared.profile.providerId,
          profileId: prepared.profile.id,
        },
      };
    })();
    void result.catch(() => undefined);

    const rethrowIfAborted = (): void => {
      if (controller.signal.aborted) throw abortError();
      if (deadline?.aborted) throw deadlineError(prepared.limits);
    };

    const session: BrowserProviderExecutionSession = {
      result,
      getPage: async (index, resultSet) => {
        const declaredName = request.definition.recordsets?.[0]?.name;
        if (resultSet !== undefined && resultSet !== declaredName)
          throw new QueryDispatchError('This browser provider result has only its declared recordset.');
        if (!Number.isSafeInteger(index) || index < 0)
          throw new QueryDispatchError('The requested browser provider page is invalid.');
        rethrowIfAborted();
        if (terminal) throw cancelled ? abortError() : closedError();
        await result;
        rethrowIfAborted();
        if (terminal) throw cancelled ? abortError() : closedError();
        if (index === 0) return pages[0];
        if (prepared.binding.capabilities.pagination === 'none')
          throw new QueryDispatchError('This browser provider does not offer result continuation.');
        if (gap)
          throw new QueryDispatchError('This browser provider result cannot continue after a truncated page. Narrow the query.');
        while (pages.length <= index) {
          const cursor = cursors[cursors.length - 1];
          if (!cursor)
            throw new QueryDispatchError('There is no further page for this browser provider result.');
          if (pageCount >= prepared.limits.maxPages)
            throw new QueryDispatchError('The browser provider result exceeded the browser page budget. Narrow the query.');
          if (totalRows >= prepared.limits.maxRows)
            throw new QueryDispatchError('The browser provider result exceeded the browser row budget. Narrow the query.');
          if (totalBytes >= prepared.limits.maxBytes)
            throw new QueryDispatchError('The browser provider result exceeded the browser byte budget. Narrow the query.');
          const page = await fetchPage(cursor);
          if (page.truncated) {
            gap = true;
            throw new QueryDispatchError('The browser provider page exceeded the browser result budget before all rows were read. Narrow the query.');
          }
          pages.push(page.rows);
          cursors.push(page.nextCursor);
        }
        rethrowIfAborted();
        return pages[index];
      },
      cancel: async () => {
        if (!terminal) {
          terminal = true;
          cancelled = true;
          controller.abort();
        }
        request.signal?.removeEventListener('abort', relayAbort);
        await disposeExecutor();
      },
      dispose: async () => {
        terminal = true;
        request.signal?.removeEventListener('abort', relayAbort);
        await disposeExecutor();
      },
    };
    return Object.freeze(session);
  }
}
