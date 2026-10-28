import { Injectable } from '@angular/core';
import {
  isJoinedTugQLQuery,
  isRecursiveTugQLQuery,
  parseTugQLYaml,
  type QueryCursor,
} from '@dalgo/core';
import { decodeTypedValue, type Limitation, type TypedValue } from '@sneat/datatug-semantic';
import type { FederatedQueryResult } from './federated-query-executor';
import type { ITextQueryRequest } from '../models/definition/query-def';
import { QueryType } from '../models/definition/query-def';
import {
  QueryDispatchError,
  type QueryDispatchPlan,
  type QueryDispatchRequest,
  type QueryResultPage,
} from './query-dispatch';
import { isTugqlYamlRequest } from './tugql-representation';
import { QUERY_RESULT_PAGE_SIZE } from './query-result-paging';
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
  getPageWithMetadata(index: number, resultSet?: string): Promise<QueryResultPage>;
  /**
   * Aborts only the later-page request that is in flight. The session keeps the
   * provider cursor it already retained, so the same page can be retried
   * without running the query again.
   */
  abortPage(): void;
  cancel(): Promise<void>;
  dispose(): Promise<void>;
}

interface PreparedQuery {
  readonly binding: BrowserProviderRuntimeBinding;
  readonly profile: BrowserProviderProfile;
  /**
   * The query the adapter receives. Its `limit` is the provider's page size,
   * not the caller's semantic total, so one long-lived cursor can span several
   * provider pages while the service still stops at the caller's total.
   */
  readonly providerQuery: BrowserProviderStructuredQuery;
  readonly limits: BrowserProviderQueryLimits;
  /** Caller's semantic TOTAL row count; independent from safety budgets and provider pages. */
  readonly semanticLimit: number | undefined;
}

interface ResultColumn {
  readonly name: string;
  readonly type: string;
}

type PagingStop = 'rows' | 'bytes' | 'pages' | 'pagination' | 'limit';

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

/**
 * The semantic cell type a declared datatug column type can carry. `unknown`
 * (and an unrecognised declaration) accepts any cell rather than inventing a
 * conversion; every other declared type must produce exactly one cell type so a
 * later page cannot silently change a column's meaning.
 */
const EXPECTED_CELL_TYPE: Readonly<Record<string, TypedValue['type'] | undefined>> =
  Object.freeze({
    string: 'string',
    text: 'string',
    UUID: 'string',
    GUID: 'string',
    binary: 'string',
    integer: 'integer',
    number: 'number',
    float: 'number',
    money: 'number',
    decimal: 'decimal',
    boolean: 'boolean',
    bit: 'boolean',
    date: 'date',
    datetime: 'datetime',
  });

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

/**
 * A value that arrives under a declared column must keep that column's cell
 * type. Nulls are allowed everywhere; a mismatch is refused instead of silently
 * reinterpreting a later page's value under the first page's column list.
 */
function assertColumnType(column: ResultColumn, cell: TypedValue): void {
  const expected = EXPECTED_CELL_TYPE[column.type];
  if (!expected || cell.type === 'null' || cell.type === expected) return;
  throw new QueryDispatchError(
    `The browser provider returned a value that does not match the declared column type (${column.name}: ${column.type}).`,
  );
}

function inferType(
  records: readonly { readonly data: Readonly<Record<string, unknown>> }[],
  name: string,
): string {
  let sawBigInt = false;
  for (const record of records) {
    const value = record.data[name];
    if (value === null || value === undefined) continue;
    if (typeof value === 'boolean') return 'boolean';
    // Only an exact bigint identifies an integer column. A native JavaScript
    // number is a double even when this page happens to hold whole values, so
    // a fractional row on a later cursor page stays in the honest `number`
    // column instead of being refused as an unsafe integer.
    if (typeof value === 'bigint') {
      sawBigInt = true;
      continue;
    }
    if (typeof value === 'number') return 'number';
    if (typeof value === 'string') return 'string';
    return 'unknown';
  }
  return sawBigInt ? 'integer' : 'unknown';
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
  if ((request.definition.recordsets?.[0]?.columns.length ?? 0) > limits.maxColumns)
    throw new QueryDispatchError(
      `This saved query declares more than the browser limit of ${limits.maxColumns} columns. Narrow the query.`,
    );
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
  const semanticLimit = parsed.limit;
  const providerLimit = Math.min(
    QUERY_RESULT_PAGE_SIZE,
    limits.maxLimit,
    semanticLimit ?? QUERY_RESULT_PAGE_SIZE,
  );
  const query = parsed as BrowserProviderStructuredQuery;
  return Object.freeze({
    binding,
    profile,
    providerQuery:
      query.limit === providerLimit
        ? query
        : Object.freeze({ ...query, limit: providerLimit }),
    limits,
    semanticLimit,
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
    // Runtime removal aborts its registry-owned lifetime independently of the
    // optional adapter dispose, so a captured session cannot issue a later page
    // after its runtime was removed.
    const lifetime = prepared.binding.lifetime;
    const signal = AbortSignal.any([
      controller.signal,
      ...(deadline ? [deadline] : []),
      ...(lifetime ? [lifetime] : []),
    ]);

    let terminal = false;
    let cancelled = false;
    let dispatched = false;
    /** A provider page was cut short, so its cursor may not be used further. */
    let gap = false;
    let pageRequests = 0;
    let totalRows = 0;
    let totalBytes = 0;
    let stop: PagingStop | undefined;
    let exhausted = false;
    let nextCursor: QueryCursor | undefined;
    /** The later-page request that can be aborted alone, without closing the session. */
    let pageController: AbortController | undefined;
    let columns: readonly ResultColumn[] | undefined;
    let columnNames: ReadonlySet<string> | undefined;

    const declaredColumns = request.definition.recordsets?.[0]?.columns ?? [];
    const strictShape = declaredColumns.length === 0;
    if (declaredColumns.length) {
      columns = Object.freeze(declaredColumns.map((column) => Object.freeze({
        name: column.name,
        type: column.type || 'unknown',
      })));
    }

    /** Provider rows admitted so far; logical UI pages are slices of this list. */
    const accumulated: TypedValue[][] = [];
    /**
     * A configured provider's owner-guaranteed identity, if this profile has
     * one. Observed-identity state is scoped to exactly this query session and
     * only committed after a page passes the existing cancellation fence, so a
     * cancelled or invalid page cannot poison a retry or another query.
     */
    const configuredIdentity =
      prepared.profile.configuredMetadata?.identity.column;
    const observedIdentities = new Set<string>();
    const identityKey = (value: unknown): string => {
      if (typeof value === 'string') return `s:${value}`;
      if (typeof value === 'number' && Number.isFinite(value)) return `n:${value}`;
      throw new QueryDispatchError(
        'The browser provider returned a row without a lossless identity value.',
      );
    };
    const semanticLimit = prepared.semanticLimit;
    const semanticComplete = (): boolean =>
      semanticLimit !== undefined && accumulated.length >= semanticLimit;
    const logicalPages = new Map<number, TypedValue[][]>();
    const logicalRequests = new Map<number, Promise<TypedValue[][]>>();
    let firstPage: TypedValue[][] | undefined;
    let queue: Promise<void> = Promise.resolve();

    const ensureColumns = (
      records: readonly { readonly data: Readonly<Record<string, unknown>> }[],
    ): void => {
      if (columns || !records.length) return;
      const inferred = resultColumns(records, request);
      if (inferred.length > prepared.limits.maxColumns)
        throw new QueryDispatchError(
          `The browser provider result exceeds the browser limit of ${prepared.limits.maxColumns} columns. Narrow the query.`,
        );
      columns = Object.freeze(inferred.map((column) => Object.freeze({
        name: column.name,
        type: column.type,
      })));
      columnNames = new Set(inferred.map((column) => column.name));
    };

    /**
     * Maps a record into the session's immutable columns. Later provider pages
     * are read by name, never by their own property order, so a reversed object
     * cannot shift values between columns. A missing field is an explicit null;
     * an inferred-shape page that introduces a new field is refused instead of
     * silently dropping it. Declared columns are the saved projection, so extra
     * fields are outside the result by contract.
     */
    const mapRecord = (
      data: Readonly<Record<string, unknown>>,
    ): TypedValue[] => {
      if (!columns)
        throw new QueryDispatchError('The browser provider returned a row before its columns were known.');
      if (strictShape && columnNames)
        for (const name of Object.keys(data))
          if (!columnNames.has(name))
            throw new QueryDispatchError(
              'The browser provider returned a field that was not present on its first page. Reload the query before its schema changes.',
            );
      return columns.map((column) => {
        let cell: TypedValue;
        try {
          cell = typedCell(
            Object.hasOwn(data, column.name) ? data[column.name] : null,
            column.type,
          );
        } catch (error) {
          if (error instanceof QueryDispatchError) throw error;
          throw new QueryDispatchError('The browser provider returned a value that does not match its declared column type.');
        }
        assertColumnType(column, cell);
        return cell;
      });
    };

    const failure = (): Error => {
      if (request.signal?.aborted || controller.signal.aborted || lifetime?.aborted)
        return abortError();
      if (deadline?.aborted) return deadlineError(prepared.limits);
      return abortError();
    };

    const invoke = async (
      query: BrowserProviderStructuredQuery,
      attempt: AbortSignal,
    ): Promise<ReturnType<typeof readPage>> => {
      if (terminal) throw cancelled ? abortError() : closedError();
      if (signal.aborted) throw failure();
      if (attempt.aborted) throw abortError();
      if (!dispatched) {
        dispatched = true;
        request.onDispatched?.();
      }
      let pending: Promise<BrowserProviderQueryPage>;
      const executor = prepared.binding.executor;
      if (typeof executor.queryWithSignal !== 'function')
        throw new QueryDispatchError('The selected browser provider runtime cannot propagate cancellation. Use an adapter with queryWithSignal.');
      try {
        // Call through the adapter object: real CouchDB/PostgREST classes keep
        // transport state in private fields, so a detached function loses `this`.
        pending = executor.queryWithSignal(query, attempt);
      } catch (error) {
        if (signal.aborted) throw failure();
        if (error instanceof QueryDispatchError) throw error;
        throw new QueryDispatchError('The browser provider query could not start. Check the connection and credentials.');
      }
      try {
        return readPage(await callWithAbort(pending, attempt, failure));
      } catch (error) {
        if (request.signal?.aborted || controller.signal.aborted || lifetime?.aborted)
          throw abortError();
        if (deadline?.aborted) throw deadlineError(prepared.limits);
        // A later page cancelled through the editor is an abort, never a
        // provider failure: the cursor it used is still the session's to retry.
        if (attempt.aborted) throw abortError();
        if (error instanceof QueryDispatchError) throw error;
        // Adapter errors may embed request details; never surface or log them raw.
        throw new QueryDispatchError('The browser provider query failed. Check the connection and credentials, then retry.');
      }
    };

    /**
     * Fetches one provider page and appends every admitted row to the query's
     * accumulated row list. Provider pages may be any size; logical UI paging
     * below slices this one ordered list. The attempt controller lets a single
     * page read be cancelled and retried without closing the session: an
     * aborted attempt never advances the cursor, and it is still charged to the
     * page budget.
     */
    const fetchPage = async (cursor: QueryCursor | undefined): Promise<void> => {
      if (pageRequests >= prepared.limits.maxPages) {
        stop = 'pages';
        throw new QueryDispatchError('The browser provider result exceeded the browser page budget. Narrow the query.');
      }
      pageRequests++;
      const query = cursor
        ? Object.freeze({ ...prepared.providerQuery, startAfter: cursor })
        : prepared.providerQuery;
      const attemptController = new AbortController();
      pageController = attemptController;
      const attemptSignal = AbortSignal.any([signal, attemptController.signal]);
      let page: ReturnType<typeof readPage>;
      try {
        page = await invoke(query, attemptSignal);
      } finally {
        if (pageController === attemptController) pageController = undefined;
      }
      // A provider promise can settle (and resolve callWithAbort's wrapper)
      // just before abortPage runs, or the abort can land between the adapter
      // resolving and this continuation. `callWithAbort` cannot reject a
      // wrapper that already resolved, so re-check every cause at this
      // admission boundary: no row, column, cursor, exhaustion or budget from
      // a cancelled attempt may be committed. The request was charged above
      // and stays charged, so a retry is still accounted for.
      if (attemptSignal.aborted) throw failure();
      if (cursor && page.nextCursor && cursorEquals(cursor, page.nextCursor))
        throw new QueryDispatchError('The browser provider returned a repeated continuation cursor.');
      ensureColumns(page.records);
      const pageRows: TypedValue[][] = [];
      // Staged beside the rows: an identity is only observed once its row is
      // actually admitted, and the whole page commits atomically below.
      const pageIdentities: string[] = [];
      let pageBytes = 0;
      let budget: 'rows' | 'bytes' | undefined;
      let limitReached = false;
      for (const record of page.records) {
        // The caller's TOTAL limit is semantic completion, not a budget stop:
        // ignore provider over-delivery without claiming truncation.
        if (semanticLimit !== undefined &&
          totalRows + pageRows.length >= semanticLimit) {
          limitReached = true;
          break;
        }
        if (totalRows + pageRows.length >= prepared.limits.maxRows) {
          budget = 'rows';
          break;
        }
        const row = mapRecord(record.data);
        const identity = configuredIdentity === undefined
          ? undefined
          : identityKey(
              Object.hasOwn(record.data, configuredIdentity)
                ? record.data[configuredIdentity]
                : undefined,
            );
        const bytes = recordBytes(record.data);
        if (totalBytes + pageBytes + bytes > prepared.limits.maxBytes) {
          if (!pageRows.length)
            throw new QueryDispatchError('The browser provider returned a row that exceeds the browser byte budget. Narrow the query.');
          budget = 'bytes';
          break;
        }
        pageRows.push(row);
        if (identity !== undefined) pageIdentities.push(identity);
        pageBytes += bytes;
      }
      if (configuredIdentity !== undefined) {
        // Refuse a duplicate this query actually observed. This does not verify
        // the guarantee: keyset paging can still hide one at a page boundary.
        const staged = new Set<string>();
        for (const identity of pageIdentities) {
          if (observedIdentities.has(identity) || staged.has(identity))
            throw new QueryDispatchError(
              'The browser provider returned the same identity value twice, which the owner’s UNIQUE guarantee says cannot happen. Recheck the guarantee before querying.',
            );
          staged.add(identity);
        }
        for (const identity of staged) observedIdentities.add(identity);
      }
      accumulated.push(...pageRows);
      totalRows += pageRows.length;
      totalBytes += pageBytes;
      if (budget) {
        gap = true;
        stop = budget;
      } else if (limitReached) {
        stop = 'limit';
      }
      nextCursor = page.nextCursor;
      if (!nextCursor) exhausted = true;
    };

    /**
     * Records why no further provider fetch is possible without issuing one.
     * This keeps truncation truthful even when the provider page is already
     * larger than the remaining logical pages (a cached tail is still readable).
     */
    const settleStop = (): void => {
      if (gap) return;
      if (semanticComplete()) {
        stop = 'limit';
        return;
      }
      if (stop !== undefined || !nextCursor || exhausted) return;
      if (pageRequests >= prepared.limits.maxPages) stop = 'pages';
      else if (totalRows >= prepared.limits.maxRows) stop = 'rows';
      else if (totalBytes >= prepared.limits.maxBytes) stop = 'bytes';
      else if (prepared.binding.capabilities.pagination === 'none') stop = 'pagination';
    };

    /** Fetches provider pages until `target` accumulated rows or an honest stop. */
    const fillThrough = async (target: number): Promise<void> => {
      // Never fetch past the caller's semantic TOTAL limit to fill a logical page.
      const goal = semanticLimit === undefined
        ? target
        : Math.min(target, semanticLimit);
      while (accumulated.length < goal && !exhausted && !gap) {
        settleStop();
        if (stop) break;
        await fetchPage(nextCursor);
      }
      settleStop();
    };

    const canContinue = (): boolean =>
      !!nextCursor &&
      !gap &&
      stop === undefined &&
      !semanticComplete() &&
      prepared.binding.capabilities.pagination !== 'none' &&
      pageRequests < prepared.limits.maxPages &&
      totalRows < prepared.limits.maxRows &&
      totalBytes < prepared.limits.maxBytes;

    /**
     * Current completion state of the whole session. A semantic total is
     * completion, never truncation: provider over-delivery past it was
     * intentionally ignored. Safety and pagination stops are truthful even when
     * their admitted rows already cover several logical pages.
     */
    const completionState = (): {
      readonly truncated: boolean;
      readonly limitations: readonly Limitation[];
    } => {
      const complete = semanticComplete();
      const truncated = gap || (
        nextCursor !== undefined && !complete && stop !== undefined && stop !== 'limit'
      );
      const limitations: Limitation[] = [];
      if (gap)
        limitations.push({
          policy: stop === 'bytes'
            ? 'The browser provider page exceeded the browser byte budget; its remaining rows were not returned. Narrow the query.'
            : 'The browser provider page exceeded the browser row budget; its remaining rows were not returned. Narrow the query.',
          rowsFiltered: false,
          hiddenColumns: [],
        });
      else if (nextCursor && !complete && stop !== undefined)
        limitations.push({
          policy: stop === 'pagination'
            ? 'This browser provider does not offer result continuation; only the rows it returned are shown.'
            : 'More provider rows are available, but this browser result reached its page, row or byte budget. Narrow the query.',
          rowsFiltered: false,
          hiddenColumns: [],
        });
      return { truncated, limitations: Object.freeze(limitations) };
    };

    const result = (async (): Promise<FederatedQueryResult> => {
      await fillThrough(QUERY_RESULT_PAGE_SIZE);
      const resultColumnsIdentity = columns ?? Object.freeze([] as ResultColumn[]);
      const first = accumulated.slice(0, QUERY_RESULT_PAGE_SIZE);
      firstPage = first;
      logicalPages.set(0, first);
      const hasMore = accumulated.length > QUERY_RESULT_PAGE_SIZE || canContinue();
      const { truncated, limitations } = completionState();
      return {
        recordset: { columns: resultColumnsIdentity, rows: first },
        limitations,
        bindingsApplied: [],
        truncated,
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
      if (controller.signal.aborted || lifetime?.aborted) throw abortError();
      if (deadline?.aborted) throw deadlineError(prepared.limits);
    };

    const closedFailure = (): Error => cancelled ? abortError() : closedError();

    /** Serializes cursor advancement; every queued job settles so the chain survives errors. */
    const enqueue = <T>(job: () => Promise<T>): Promise<T> => {
      const run = queue.then(job, job);
      queue = run.then(() => undefined, () => undefined);
      return run;
    };

    const nextPageFailure = (): Error => {
      if (gap)
        return new QueryDispatchError('This browser provider result cannot continue after a truncated page. Narrow the query.');
      switch (stop) {
        case 'pages':
          return new QueryDispatchError('The browser provider result exceeded the browser page budget. Narrow the query.');
        case 'rows':
          return new QueryDispatchError('The browser provider result exceeded the browser row budget. Narrow the query.');
        case 'bytes':
          return new QueryDispatchError('The browser provider result exceeded the browser byte budget. Narrow the query.');
        case 'pagination':
          return new QueryDispatchError('This browser provider does not offer result continuation.');
        case 'limit':
          return new QueryDispatchError('The browser provider result reached the requested row limit.');
        default:
          return new QueryDispatchError('There is no further page for this browser provider result.');
      }
    };

    /**
     * Builds one fixed-size logical page from the accumulated provider rows.
     * Fetching is queued and per-index promises are shared, so overlapping
     * `getPage(1)` calls issue one request and different indices cannot skip or
     * duplicate records while the last provider cursor advances.
     */
    const loadPage = (index: number): Promise<TypedValue[][]> => {
      const cached = logicalPages.get(index);
      if (cached) return Promise.resolve(cached);
      const inFlight = logicalRequests.get(index);
      if (inFlight) return inFlight;
      const run = enqueue(async () => {
        if (terminal) throw closedFailure();
        rethrowIfAborted();
        const start = index * QUERY_RESULT_PAGE_SIZE;
        const target = start + QUERY_RESULT_PAGE_SIZE;
        if (accumulated.length < target) await fillThrough(target);
        if (terminal) throw closedFailure();
        rethrowIfAborted();
        // Every admitted provider row stays readable, including a short cached
        // tail after a safety stop or a partial last physical page. The stop
        // only prevents new fetches, never hides rows already admitted.
        if (accumulated.length > start)
          return accumulated.slice(start, target);
        // An empty page at the end of a complete result is honest.
        if (exhausted || semanticComplete()) return [];
        throw nextPageFailure();
      }).then((page) => {
        logicalPages.set(index, page);
        return page;
      });
      logicalRequests.set(index, run);
      void run.finally(() => logicalRequests.delete(index)).catch(() => undefined);
      return run;
    };

    const validatePage = (index: number, resultSet: string | undefined): void => {
      const declaredName = request.definition.recordsets?.[0]?.name;
      if (resultSet !== undefined && resultSet !== declaredName)
        throw new QueryDispatchError('This browser provider result has only its declared recordset.');
      if (!Number.isSafeInteger(index) || index < 0)
        throw new QueryDispatchError('The requested browser provider page is invalid.');
      if (terminal) throw closedFailure();
      rethrowIfAborted();
    };

    /**
     * Rows plus the session's continuation state at the moment this page is read.
     * A safety stop discovered while fetching the page therefore reports its own
     * truncation; callers must never infer completion from a short tail alone.
     */
    const pageResult = (index: number, rows: TypedValue[][]): QueryResultPage => {
      settleStop();
      const target = (index + 1) * QUERY_RESULT_PAGE_SIZE;
      const hasMore = accumulated.length > target || canContinue();
      const { truncated, limitations } = completionState();
      return Object.freeze({
        rows: Object.freeze(rows),
        hasMore,
        truncated,
        ...(hasMore ? {} : { totalRows: accumulated.length }),
        limitations,
      });
    };

    const close = (isCancelled: boolean): void => {
      if (!terminal) {
        terminal = true;
        cancelled = isCancelled;
        // Always abort: normal disposal must also stop an in-flight later page.
        controller.abort();
      }
      request.signal?.removeEventListener('abort', relayAbort);
    };

    const session: BrowserProviderExecutionSession = {
      result,
      getPage: async (index, resultSet) => {
        validatePage(index, resultSet);
        await result;
        if (terminal) throw closedFailure();
        rethrowIfAborted();
        if (index === 0) return firstPage ?? [];
        return loadPage(index);
      },
      getPageWithMetadata: async (index, resultSet) => {
        validatePage(index, resultSet);
        await result;
        if (terminal) throw closedFailure();
        rethrowIfAborted();
        return pageResult(index, index === 0 ? (firstPage ?? []) : await loadPage(index));
      },
      abortPage: () => {
        // Only this attempt's transport is cancelled; the retained cursor and
        // the session's budgets stay exactly where the aborted attempt left them.
        pageController?.abort();
      },
      cancel: async () => {
        close(true);
      },
      dispose: async () => {
        close(false);
      },
    };
    return Object.freeze(session);
  }
}
