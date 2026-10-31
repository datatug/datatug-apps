import { abortableWait } from '../ovdb/abortable-wait';
import { isSelfRetryingFetch } from '../ovdb/ovdb-retrying-fetch';
import { nativeHttpFailure, nativeQueryDiagnostic, nativeQueryFetch, withNativeQueryStage } from './native-query-failure';
import { currentDemoDbOvdbUrl } from './demodb-ovdb';
import { IngitdbGithubSources } from './ingitdb-github-source';
import { bindQueryParameters, hasQueryParameter } from './query-parameter-binding';
import { preflightSourceRights, type FederatedSourceRights } from './federated-source-rights';
import {
  executeJoinedTugQLQuery,
  executeJoinedTugQLQueryPages,
  executeRecordLookupPages,
  executeRecordLookups,
  isJoinedTugQLQuery,
  key,
  parseTugQLYaml,
  type TugQLExpression,
  type JoinedQueryExecutionOptions,
  type JoinedQueryProgress,
  type QueryExecutor,
  type QueryPage,
  type QueryRelation,
  type StructuredQuery,
} from '@dalgo/core';
import { IndexedDbDatabase } from '@dalgo/indexeddb';
import type { RunQueryResponse, TypedValue } from '@sneat/datatug-semantic';
import type {
  IQueryDef,
  ITextQueryRequest,
} from '../models/definition/query-def';
import { OVDB_ERROR_STREAM_MIME, readOvdbEarlyError, readOvdbJsonRecordStream } from './ovdb-json-record-stream';
import { consumeOvdbOrdinaryQuery } from './ovdb-ordinary-execution';
import { ovdbResultColumns, ovdbStreamRow } from './ovdb-stream-values';
import { localResultBytes } from './local-result-bytes';
import { strictJson } from './public-data/strict-json';
import {
  deleteQueryDatabase,
  queryStorageError,
} from './federated-query-storage';
import { createBoundedFederationFetch, validateBoundedAdmission } from './public-data/bounded-federation';
import { BoundedRunBudget } from './public-data/bounded-run-budget';
import type { ImmutableReadReceipt } from './public-data/immutable-federation';
import { NATIVE_GRAPH_PUBLICATION_BLOCKER } from './public-data/native-graph-contract';
import type {
  GraphRelatedRecordset,
  NativeGraphResult,
} from './public-data/native-graph-executor';
import { isTugqlYamlRequest } from './tugql-representation';
import {
  publicDataExceptions,
  SAVED_SCENARIO_PUBLICATION_BLOCKER,
  type PublicDataExceptions,
} from './public-data/public-data-scenario';

type Data = Record<string, unknown>;
interface OvdbRecord {
  readonly key: string;
  readonly data: Data;
}
interface OvdbPage {
  readonly records: readonly OvdbRecord[];
  readonly nextPageToken?: string;
  readonly snapshotToken?: string;
  readonly snapshotExpiresAt?: string;
}

function containsAggregate(expression: TugQLExpression): boolean {
  return (
    expression.kind === 'aggregate' ||
    (expression.kind === 'binary' &&
      (containsAggregate(expression.left) ||
        containsAggregate(expression.right)))
  );
}

export function federatedVisibleMode(definition: IQueryDef): {
  supported: boolean;
  defaultMode: FederatedQueryMode;
  reason?: string;
} {
  const config = definition.federation;
  if (!config) return { supported: false, defaultMode: 'full' };
  try {
    if (nativeQueryPlan(definition))
      return { supported: false, defaultMode: 'full', reason: 'A whole-query execution returns its complete result.' };
    const parsed = parseTugQLYaml((definition.request as ITextQueryRequest).text, {
      tables: config.tables,
    });
    if (!isJoinedTugQLQuery(parsed))
      return {
        supported: false,
        defaultMode: 'full',
        reason: 'Visible rows requires a cross-source detail query.',
      };
    const global =
      parsed.groupBy !== undefined ||
      parsed.having !== undefined ||
      parsed.orders.length > 0 ||
      (parsed.columns ?? []).some(
        (column) =>
          column.expression !== undefined &&
          containsAggregate(column.expression),
      );
    if (global)
      return {
        supported: false,
        defaultMode: 'full',
        reason: 'Aggregates and global ordering require Full result.',
      };
    const lookup =
      parsed.from.joins.length === 0 &&
      (config.lookups?.length ?? 0) > 0 &&
      parsed.filters.length === 0 &&
      parsed.columns === undefined &&
      parsed.offset === undefined;
    const flatJoin =
      parsed.from.joins.length === 1 &&
      parsed.from.joins[0].from.joins.length === 0;
    if (!lookup && !flatJoin)
      return {
        supported: false,
        defaultMode: 'full',
        reason: 'Visible rows supports direct lookups or one flat join.',
      };
    return {
      supported: true,
      defaultMode:
        lookup || parsed.from.joins[0]?.type === 'left' ? 'visible' : 'full',
    };
  } catch {
    return {
      supported: false,
      defaultMode: 'full',
      reason: 'Visible rows is unavailable until this query can be parsed.',
    };
  }
}

export interface FederatedQueryProgress {
  readonly stage:
    | 'preparing'
    | 'loading'
    | 'streaming'
    | 'processing'
    | 'lookup'
    | 'complete';
  readonly rowsLoaded: number;
  readonly rowsProcessed: number;
  readonly requestsCompleted: number;
  readonly requestsInFlight: number;
  readonly requestsPending: number;
}

type Lookup = NonNullable<
  NonNullable<IQueryDef['federation']>['lookups']
>[number];

/** One source scan that finished: what this run actually read from it. */
export interface FederatedSourceLoaded {
  readonly database: string;
  readonly name: string;
  readonly rows: number;
  readonly requests: number;
  readonly elapsedMs: number;
}

/** Optional seams: where HTTP goes (a static data adapter) and what the run reports about each source. */
export interface FederatedQueryObserver {
  readonly deadline?: number;
  readonly onStorageOwned?: (name: string) => void;
  readonly storageId?: string;
  readonly onRuntimeSession?: (session: FederatedRuntimeSession) => void;
  readonly fetch?: typeof fetch;
  readonly onSourceLoaded?: (event: FederatedSourceLoaded) => void;
  /** Called once when the executor decodes its first query output record. */
  readonly onFirstRecord?: () => void;
  /** Raw JSON rows are staged before the server's final column union exists. */
  readonly onNativeRecord?: (data: Readonly<Record<string, unknown>>, signal?: AbortSignal) => Promise<void>;
  readonly disableNativeStream?: boolean;
}
export interface FederatedRuntimeSession {
  readonly reserveOutputStorage?: (bytes: number) => void;
  readonly commitOutputMetadata?: () => void;
  readonly rollbackOutputMetadata?: () => void;
  readonly prepareOutputMetadata?: (
    sizer: (response: FederatedQueryResult) => number,
  ) => void;
  readonly reserveOutputMetadata?: (bytes: number) => void;
  readonly commitOutput?: () => void;
  readonly rollbackOutput?: () => void;
  readonly readPage: (
    sourceId: string,
    page: import('./public-data/immutable-federation').OrdinaryPage,
  ) => Promise<FederatedQueryResult>;
  readonly close: () => void;
}

export type FederatedQueryResult = Omit<RunQueryResponse, 'provenance'> & {
  /** Worker-issued proof of the exact prepared request that produced this result. */
  readonly publicSqliteReceipt?: import('./public-sqlite-tugql').PublicSqliteExecutionReceipt;
  readonly localResult?: { readonly id: string; readonly generation: number };
  readonly relatedRecordsets?: readonly GraphRelatedRecordset[];
  readonly nativeGraph?: Pick<
    NativeGraphResult,
    | 'coverage'
    | 'edges'
    | 'ledger'
    | 'planIdentity'
    | 'stageActions'
    | 'stopped'
  >;
  readonly totalRows?: number;
  readonly hasMore?: boolean;
  readonly publicDataExceptions?: PublicDataExceptions;
  readonly publicDataBytes?: number;
  /** inGitDB databases this run read straight from GitHub, for the provenance line. */
  readonly gitSources?: readonly import('./ingitdb-github-source').IngitdbGitSource[];
  readonly runtimeRead?: import('./public-data/immutable-federation').RuntimeReadReport;
  readonly providerReads?: unknown;
  readonly nativeStream?: true;
  /** Local transport observation, not a provider execution profile or source attestation. */
  readonly nativeStreamRead?: {
    readonly endpoint: string;
    readonly queryId: string;
    readonly plannedSources: readonly { readonly database: string; readonly collection: string }[];
    readonly terminalComplete: true;
    readonly observedRows: number;
    readonly providerSources?: readonly { readonly database: string; readonly collection: string }[];
    readonly providerRows?: number;
  };
  /** Worker staging marker for a complete ordinary /tugql response. */
  readonly nativeDirect?: true;
  /** Validated ordinary envelope, distinct from a protected execution receipt. */
  readonly ordinaryComplete?: true;
  readonly ordinarySources?: readonly { readonly database: string; readonly collection: string }[];
  /** Local browser execution has no server issued execution profile or retention receipt. */
  readonly provenance: RunQueryResponse['provenance'] | BrowserResultProvenance;
  readonly browserExecution?: {
    readonly runtime: 'sqlite-fixture' | 'ovdb-connection' | 'browser-provider';
    readonly fixtureSha256?: string;
    readonly connectionId?: string;
    readonly databaseId?: string;
    readonly workingCopyModified?: boolean;
    readonly canonicalFixtureSha256?: string;
    /** Provider-owned browser execution is a live direct adapter call, not OVDB. */
    readonly providerId?: string;
    readonly profileId?: string;
  };
};

export interface BrowserResultProvenance {
  readonly source: string;
  readonly queryId?: string;
  readonly mode: 'snapshot' | 'live';
  readonly observedAt: string;
  readonly executionProfile?: never;
}
export type FederatedOutputPage = (
  rows: readonly (readonly TypedValue[])[],
) => Promise<void>;
export type FederatedQueryMode = 'full' | 'visible';

function typed(value: unknown): TypedValue {
  if (value === null || value === undefined)
    return { type: 'null', value: null };
  if (typeof value === 'string') return { type: 'string', value };
  if (typeof value === 'boolean') return { type: 'boolean', value };
  if (typeof value === 'number' && Number.isFinite(value))
    return { type: 'number', value };
  throw new Error('OVDB returned a value that cannot be shown in this result.');
}

const LOOPBACK_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

/** The most rows a native PostgreSQL OVDB mount returns for one whole (unpaged) read. */
const NATIVE_POSTGRES_WHOLE_READ_ROWS = 1000;

/** Shown when a hosted page runs a query whose OVDB server is on the visitor's own computer. */
export const LOCAL_OVDB_FROM_HOSTED_PAGE =
  'This query reads an OpenVaultDB server on your own computer, so it runs only in a DataTug app you run locally. The project README shows how to start both.';

/** A page served from this computer may reach a loopback OVDB; a hosted page never tries (no local-network prompt, no request). */
function pageMayReachLoopback(): boolean {
  const location = (globalThis as { location?: { hostname?: string } }).location;
  // No page at all (a non-browser runtime) has no local-network boundary to cross.
  if (!location) return true;
  // An opaque or blob origin has no hostname: it is not known to be local.
  const host = location.hostname ?? '';
  return LOOPBACK_HOSTS.includes(host) || host === '::1' || host.endsWith('.localhost');
}

function ovdbBaseUrl(raw: string): string {
  const url = new URL(raw);
  if ((url.protocol === 'http:' || url.protocol === 'https:') &&
    (LOOPBACK_HOSTS.includes(url.hostname) || url.hostname.endsWith('.localhost')) && !pageMayReachLoopback())
    throw new Error(LOCAL_OVDB_FROM_HOSTED_PAGE);
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.protocol !== 'https:' &&
      !(
        url.protocol === 'http:' &&
        LOOPBACK_HOSTS.includes(url.hostname)
      ))
  ) {
    throw new Error(
      'The OVDB base URL must use HTTPS or local HTTP and contain no credentials or query parameters.',
    );
  }
  // A query saved before the DemoDB OVDB API moved still runs: the old base only redirects.
  return currentDemoDbOvdbUrl(url.href.replace(/\/$/, ''));
}

function nativeQueryPlan(definition: IQueryDef): { database?: string; sources: PlannedNativeSource[] } | undefined {
  const config = definition.federation;
  // An inGitDB source on GitHub is read by the browser, so the plan cannot run on the OVDB server.
  if (!config || config.lookups?.length || config.bounds || config.ingitdbSources?.length ||
    !isTugqlYamlRequest(definition.request)) return undefined;
  const parsed = parseTugQLYaml((definition.request as ITextQueryRequest).text, { tables: config.tables });
  // The server cannot bind a parameter: the run binds it here, or refuses it by name.
  if (hasQueryParameter(parsed)) return undefined;
  const configured = new Set(config.tables.map((table) => table.database).filter((database): database is string => !!database));
  const implicit = configured.size === 1 && config.tables.every((table) => table.database)
    ? [...configured][0] : undefined;
  if (!isJoinedTugQLQuery(parsed)) {
    if (parsed.source.kind !== 'collection') return undefined;
    const matches = config.tables.filter((table) => table.name === parsed.source.name && table.database);
    return matches.length === 1 && implicit && matches[0].database === implicit
      ? { database: implicit, sources: [{ database: implicit, name: matches[0].name, ...(matches[0].schema ? { schema: matches[0].schema } : {}) }] }
      : undefined;
  }
  const sources: PlannedNativeSource[] = [];
  let fullyQualified = true;
  const visit = (relation: QueryRelation): void => {
    const database = relation.database ?? implicit;
    if (!database) fullyQualified = false;
    else sources.push({ database, name: relation.name, ...(relation.schema ? { schema: relation.schema } : {}) });
    relation.joins.forEach((join) => visit(join.from));
  };
  visit(parsed.from);
  if (!fullyQualified || !sources.length) return undefined;
  const unique = [...new Map(sources.map((source) => [JSON.stringify([source.database, source.name]), source])).values()];
  const multipleDatabases = new Set(unique.map((source) => source.database)).size > 1;
  // Detail joins keep their existing visible-row continuation contract.
  // Global queries need all inputs and can execute as one whole server plan.
  if (multipleDatabases && parsed.groupBy === undefined && parsed.having === undefined &&
    !parsed.orders.length && !parsed.columns?.some((column) => column.expression !== undefined && containsAggregate(column.expression))) return undefined;
  return {
    ...(!multipleDatabases ? { database: unique[0].database } : {}),
    sources: unique,
  };
}

interface PlannedNativeSource { readonly database: string; readonly name: string; readonly schema?: string }

/**
 * The collection ID a native PostgreSQL OVDB mount reports for a schema-qualified relation:
 * `pg1_` + unpadded URL-safe base64 of (u32 BE schema length, schema, u32 BE name length, name).
 * See openvaultdb-go docs/native-postgres-read.md ("Discovery and collection IDs").
 */
export function nativePostgresCollectionId(schema: string, name: string): string {
  const encoder = new TextEncoder();
  const schemaBytes = encoder.encode(schema);
  const nameBytes = encoder.encode(name);
  const tuple = new Uint8Array(8 + schemaBytes.length + nameBytes.length);
  const view = new DataView(tuple.buffer);
  view.setUint32(0, schemaBytes.length);
  tuple.set(schemaBytes, 4);
  view.setUint32(4 + schemaBytes.length, nameBytes.length);
  tuple.set(nameBytes, 8 + schemaBytes.length);
  let binary = '';
  for (const byte of tuple) binary += String.fromCharCode(byte);
  return 'pg1_' + btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** The collection a provider reports for one planned source in `execution.sources`. */
function plannedProviderCollection(source: PlannedNativeSource): string {
  return source.schema ? nativePostgresCollectionId(source.schema, source.name) : source.name;
}
interface NativeQueryCapability {
  readonly streaming: boolean;
  readonly ordinary: boolean;
  readonly mappedErrors: boolean;
}

async function streamCapability(base: string, database: string, fetcher: typeof fetch,
  authHeaders: Record<string, string>, expectedServerId: string | undefined, effective: AbortSignal): Promise<NativeQueryCapability> {
  return withNativeQueryStage('capability_discovery', effective, async () => {
    const response = await nativeQueryFetch(fetcher, `${base}/v1/databases/${encodeURIComponent(database)}`, {
      headers: { Accept: 'application/json', ...authHeaders }, redirect: 'error', signal: effective,
    }, 'capability_discovery');
    if (response.redirected || !response.ok || !response.body)
      throw nativeHttpFailure('capability_discovery', response);
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    let reachedEnd = false;
    try {
      for (;;) {
        effective.throwIfAborted();
        const part = await new Promise<ReadableStreamReadResult<Uint8Array>>((resolve, reject) => {
          const abort = (): void => {
            reject(effective.reason);
            void reader.cancel(effective.reason).catch(() => undefined);
          };
          effective.addEventListener('abort', abort, { once: true });
          if (effective.aborted) abort();
          reader.read().then(resolve, reject).finally(() => effective.removeEventListener('abort', abort));
        });
        if (part.done) { reachedEnd = true; break; }
        size += part.value.byteLength;
        if (size > 1024 * 1024) throw new Error('OVDB capability discovery exceeds the browser limit.');
        chunks.push(part.value);
      }
    } finally {
      if (reachedEnd) reader.releaseLock();
      else void reader.cancel().catch(() => undefined).finally(() => reader.releaseLock());
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    const metadata: unknown = strictJson(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata))
      throw new Error('OVDB returned invalid database capabilities.');
    const document = metadata as Record<string, unknown>;
    const capabilities = document['capabilities'];
    if (capabilities === undefined) return { streaming: false, ordinary: false, mappedErrors: false }; // Legacy route.
    if (!capabilities || typeof capabilities !== 'object' || Array.isArray(capabilities))
      throw new Error('OVDB returned invalid database capabilities.');
    const flags = capabilities as Record<string, unknown>;
    if (document['id'] !== database || (expectedServerId && document['serverId'] !== expectedServerId))
      throw new Error('OVDB query capability identity differs from the selected database.');
    if (flags['tugqlStreaming'] === true && flags['tugql'] !== true)
      throw new Error('OVDB advertises a query stream without TugQL capability.');
    return {
      streaming: flags['tugqlStreaming'] === true,
      ordinary: flags['tugql'] === true && flags['tugqlStreaming'] !== true,
      mappedErrors: flags['tugqlStreaming'] === true && flags['tugqlStreamingErrors'] === true,
    };
  });
}

async function runNativeOrdinary(
  definition: IQueryDef,
  database: string | undefined,
  sources: readonly PlannedNativeSource[],
  base: string,
  token: string,
  onProgress?: (progress: FederatedQueryProgress) => void,
  onOutputPage?: FederatedOutputPage,
  signal?: AbortSignal,
  observer?: FederatedQueryObserver,
): Promise<FederatedQueryResult> {
  const fetcher: typeof fetch =
    observer?.fetch ?? ((input, init) => fetch(input, init));
  const authHeaders: Record<string, string> = token
    ? { Authorization: `Bearer ${token}` }
    : {};
  const config = definition.federation;
  if (!config) throw new Error('This query has no direct OVDB configuration.');
  const rights = await preflightSourceRights(
    base,
    sources,
    fetcher,
    authHeaders,
    signal,
    undefined,
    config.expectedSourceRights,
    admittedServerId(config, base),
  );
  signal?.throwIfAborted();
  const path = database === undefined ? '/v1/tugql' : `/v1/databases/${encodeURIComponent(database)}/tugql`;
  const response = await nativeQueryFetch(fetcher,
    `${base}${path}`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/yaml',
        Accept: 'application/json',
        ...authHeaders,
      },
      body: (definition.request as ITextQueryRequest).text,
      redirect: 'error',
      signal,
    }, 'query_execution',
  );
  if (response.redirected || !response.ok) {
    const mapped = response.redirected ? undefined : await readOvdbEarlyError(response, signal);
    throw nativeHttpFailure('query_execution', response, mapped);
  }
  return consumeOvdbOrdinaryQuery(
    response,
    definition,
    base,
    database ?? '',
    rights,
    signal,
    onProgress,
    onOutputPage,
    observer,
    database === undefined ? sources : undefined,
  );
}

async function runNativeStream(
  definition: IQueryDef, database: string, sources: readonly PlannedNativeSource[],
  base: string, token: string, onProgress?: (progress: FederatedQueryProgress) => void,
  onOutputPage?: FederatedOutputPage, signal?: AbortSignal, observer?: FederatedQueryObserver,
  mappedErrors = false,
): Promise<FederatedQueryResult> {
  const fetcher: typeof fetch = observer?.fetch ?? ((input, init) => fetch(input, init));
  const authHeaders: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
  const config = definition.federation;
  if (!config) throw new Error('This query has no direct OVDB configuration.');
  const expectedServerId = admittedServerId(config, base);
  const rights = await preflightSourceRights(base, sources, fetcher, authHeaders, signal, undefined,
    config.expectedSourceRights, expectedServerId);
  signal?.throwIfAborted();
  const response = await nativeQueryFetch(fetcher, `${base}/v1/databases/${encodeURIComponent(database)}/tugql`, {
    method: 'POST', headers: { 'Content-Type': 'application/yaml',
      Accept: mappedErrors ? OVDB_ERROR_STREAM_MIME : 'application/json', ...authHeaders },
    body: (definition.request as ITextQueryRequest).text, redirect: 'error', signal,
  }, 'query_execution');
  if (response.redirected || !response.ok) {
    const mapped = response.redirected ? undefined : await readOvdbEarlyError(response, signal);
    throw nativeHttpFailure('query_execution', response, mapped);
  }
  const first: Readonly<Record<string, unknown>>[] = [];
  let previewBytes = 0;
  let count = 0;
  const stream = await readOvdbJsonRecordStream(response, async (record) => {
    signal?.throwIfAborted();
    observer?.onFirstRecord?.();
    count++;
    if (!observer?.onNativeRecord) {
      const bytes = localResultBytes(record.data);
      if (count > 100 || previewBytes + bytes > 1024 * 1024)
        throw new Error('The streamed query needs a paged result sink beyond the direct preview limit.');
      first.push(record.data);
      previewBytes += bytes;
    }
    await observer?.onNativeRecord?.(record.data, signal);
    signal?.throwIfAborted();
    if (count === 1 || count % 100 === 0)
      onProgress?.({ stage: 'streaming', rowsLoaded: count, rowsProcessed: count,
        requestsCompleted: 0, requestsInFlight: 1, requestsPending: 0 });
  }, signal, undefined, mappedErrors);
  signal?.throwIfAborted();
  rights.acceptWholeQuery(stream.footer as unknown as Record<string, unknown>);
  const footer = stream.footer as unknown as Record<string, unknown>;
  if ((footer['hasMore'] !== undefined && footer['hasMore'] !== false) || (footer['truncated'] !== undefined && footer['truncated'] !== false))
    throw new Error('The native query stream is partial.');
  const execution = footer['execution'] as Record<string, unknown> | undefined;
  const declaredSources = execution?.['sources'];
  let providerSources: { database: string; collection: string }[] | undefined;
  if (declaredSources !== undefined) {
    if (!Array.isArray(declaredSources) || declaredSources.some((source) => !source || typeof source !== 'object' || typeof source.database !== 'string' || typeof source.collection !== 'string'))
      throw new Error('The native query stream has invalid execution sources.');
    providerSources = declaredSources.map((source) => ({ database: source.database, collection: source.collection }));
    const planned = sources.map((source) => `${source.database}/${plannedProviderCollection(source)}`).sort();
    const actual = providerSources.map((source) => `${source.database}/${source.collection}`).sort();
    if (JSON.stringify(planned) !== JSON.stringify(actual)) throw new Error('The native query stream execution sources differ from its plan.');
  }
  const providerRows = execution?.['rowsReturned'];
  if (providerRows !== undefined && (!Number.isSafeInteger(providerRows) || providerRows !== count))
    throw new Error('The native query stream execution count differs from its records.');
  const columns = ovdbResultColumns(stream.footer.columns, definition);
  const rows = first.map((record) => ovdbStreamRow(record, columns));
  if (onOutputPage && !observer?.onNativeRecord) await onOutputPage(rows);
  onProgress?.({ stage: 'complete', rowsLoaded: count, rowsProcessed: count,
    requestsCompleted: 1, requestsInFlight: 0, requestsPending: 0 });
  return {
    ...rights.evidence(),
    ...(stream.footer.providerReads === undefined ? {} : { providerReads: stream.footer.providerReads }),
    recordset: { columns, rows }, totalRows: count, hasMore: false, nativeStream: true,
    nativeStreamRead: {
      endpoint: `${base}/v1/databases/${encodeURIComponent(database)}/tugql`, queryId: definition.id,
      plannedSources: sources.map((source) => ({ database: source.database, collection: source.name })),
      terminalComplete: true, observedRows: count,
      ...(providerSources ? { providerSources } : {}),
      ...(typeof providerRows === 'number' ? { providerRows } : {}),
    },
    limitations: [], bindingsApplied: [], truncated: false,
    provenance: { source: `${base}/v1/databases/${database} (direct OVDB)`, queryId: definition.id,
      mode: 'live', observedAt: new Date().toISOString() },
  };
}

/** Capture one selected origin/identity pair before any I/O; never adopt it from a response. */
function admittedServerId(config: NonNullable<IQueryDef['federation']>, base: string): string | undefined {
  const selected = config.expectedServerIdentity;
  if (selected === undefined) return undefined;
  if (!selected || typeof selected !== 'object' || Array.isArray(selected) ||
    Object.keys(selected).some((key) => !['baseUrl', 'serverId'].includes(key)) ||
    ovdbBaseUrl(selected.baseUrl) !== base || typeof selected.serverId !== 'string' ||
    !selected.serverId.trim() || new TextEncoder().encode(selected.serverId).length > 4096 ||
    Array.from(selected.serverId).some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127))
    throw new Error('The expected OVDB server identity is not bound to this admitted base.');
  return selected.serverId;
}

function retryDelay(attempt: number, signal?: AbortSignal): Promise<void> {
  return abortableWait(200 * (attempt + 1), signal);
}

/** Runs each leaf against OVDB directly and merges/aggregates in this runtime. */
export async function runFederatedQuery(
  definition: IQueryDef,
  onProgress?: (progress: FederatedQueryProgress) => void,
  token = '',
  onOutputPage?: FederatedOutputPage,
  signal?: AbortSignal,
  mode: FederatedQueryMode = 'full',
  onPageReady?: (result: FederatedQueryResult) => void,
  waitForNextPage?: () => Promise<void>,
  observer?: FederatedQueryObserver,
): Promise<FederatedQueryResult> {
  let firstRecordReported = false;
  const runObserver: FederatedQueryObserver = {
    ...observer,
    onFirstRecord: () => {
      if (firstRecordReported) return;
      firstRecordReported = true;
      observer?.onFirstRecord?.();
    },
  };
  if (definition.federation?.nativeGraph)
    throw new Error(NATIVE_GRAPH_PUBLICATION_BLOCKER);
  if (definition.publicData)
    throw new Error(SAVED_SCENARIO_PUBLICATION_BLOCKER);
  const bounds = definition.federation?.bounds;
  if (!bounds) {
    const native = runObserver.disableNativeStream ? undefined : nativeQueryPlan(definition);
    if (native) {
      const config = definition.federation;
      if (!config) throw new Error('This query has no direct OVDB configuration.');
      const base = ovdbBaseUrl(config.ovdbBaseUrl);
      const fetcher: typeof fetch = runObserver.fetch ?? ((input, init) => fetch(input, init));
      const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
      const remaining = Math.min(60_000, (runObserver.deadline ?? Date.now() + 60_000) - Date.now());
      if (!Number.isFinite(remaining) || remaining <= 0)
        throw new Error('The OVDB query deadline has expired.');
      const timeout = AbortSignal.timeout(remaining);
      const nativeSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
      if (native.database === undefined) {
        // Select the root route before reading any source rows. Failure here or
        // in the server request must never turn into a client-side table scan.
        for (const database of new Set(native.sources.map((source) => source.database))) {
          const capability = await streamCapability(base, database, fetcher, headers,
            admittedServerId(config, base), nativeSignal);
          if (!capability.ordinary && !capability.streaming)
            throw new Error('OVDB cross-database execution requires TugQL capability for every database.');
        }
        return runNativeOrdinary(definition, undefined, native.sources, base, token,
          onProgress, onOutputPage, nativeSignal, runObserver);
      }
      const capability = await streamCapability(base, native.database, fetcher, headers,
        admittedServerId(config, base), nativeSignal);
      if (capability.streaming)
        return runNativeStream(definition, native.database, native.sources, base, token,
          onProgress, onOutputPage, nativeSignal, runObserver, capability.mappedErrors);
      if (capability.ordinary)
        return runNativeOrdinary(definition, native.database, native.sources, base, token,
          onProgress, onOutputPage, nativeSignal, runObserver);
    }
    return runFederatedQueryInternal(
      definition,
      onProgress,
      token,
      onOutputPage,
      signal,
      mode,
      onPageReady,
      waitForNextPage,
      runObserver,
    );
  }
  if (mode !== 'full')
    throw new Error(
      'Bounded public-data runs calculate one selected page. Browse result pages after it finishes.',
    );
  const config = definition.federation;
  if (!config) throw new Error('This query has no direct OVDB configuration.');
  const base = ovdbBaseUrl(config.ovdbBaseUrl);
  validateBoundedAdmission(base, bounds);
  const expectedServerId = admittedServerId(config, base);
  const deadline = new AbortController();
  const timer = bounds.runtime
    ? undefined
    : setTimeout(
        () =>
          deadline.abort(
            new Error('The bounded lookup exceeded its deadline.'),
          ),
        bounds.timeoutMs,
      );
  const combined = signal
    ? AbortSignal.any([signal, deadline.signal])
    : deadline.signal;
  const budget = bounds.runtime
    ? new BoundedRunBudget(
        bounds.bytes,
        bounds.timeoutMs,
        signal,
        observer?.deadline,
      )
    : undefined;
  const runSignal = budget?.signal ?? combined;
  let retained = false;
  try {
    let preflightBytes = 0;
    const rights = await preflightSourceRights(base,
      bounds.sources.filter((source) => !bounds.driver || source.database !== bounds.driver.database || source.name !== bounds.driver.name),
      runObserver.fetch ?? fetch, token ? { Authorization: `Bearer ${token}` } : {}, runSignal,
      (count) => { preflightBytes += count; if (budget) budget.consumeNetwork(count); else if (preflightBytes > bounds.bytes) throw new Error('Source terms preflight exceeds run byte budget.'); }, definition.federation?.expectedSourceRights, expectedServerId);
    const transport = createBoundedFederationFetch(
      base,
      budget ? bounds : { ...bounds, bytes: bounds.bytes - preflightBytes },
      runObserver.fetch ?? fetch,
      runSignal,
      budget,
      rights,
    );
    const execute = async (): Promise<FederatedQueryResult> => {
      budget?.beginOutput();
      // Reserve the bounded evidence ceiling before first rows, including ids
      // disclosed by undeclared inputs; actual storage bytes remain charged.
      budget?.consumeOutput(" ".repeat(262144));
      let outputRows = 0;
      const collected: TypedValue[][] = [];
      const result = await runFederatedQueryInternal(
        definition,
        onProgress,
        token,
        async (rows) => {
          budget?.check();
          runSignal.throwIfAborted();
          outputRows += rows.length;
          if (outputRows > bounds.resultRows)
            throw new Error(
              'The lookup exceeds the result-row bound; ambiguous or multiplied matches require a narrower query.',
            );
          budget?.consumeOutput(rows);
          if (onOutputPage) await onOutputPage(rows);
          else collected.push(...rows.map((row) => [...row]));
        },
        runSignal,
        'full',
        undefined,
        undefined,
        { ...runObserver, fetch: transport.fetch },
        rights,
        true,
      );
      budget?.check();
      runSignal.throwIfAborted();
      if (result.recordset.rows.length > bounds.resultRows)
        throw new Error('The lookup exceeds the result-row bound.');
      if (!outputRows) budget?.consumeOutput(result.recordset);
      // Nested joins use DALgo's batch result rather than the flat join callback.
      if (!outputRows && result.recordset.rows.length) {
        runObserver.onFirstRecord?.();
        if (onOutputPage) await onOutputPage(result.recordset.rows);
      }
      const runtime: ImmutableReadReceipt | undefined =
        transport.receipt.runtime;
      return {
        ...result,
        ...(!onOutputPage && outputRows
          ? { recordset: { ...result.recordset, rows: collected } }
          : {}),
        publicDataExceptions: publicDataExceptions(
          bounds,
          transport.receipt.sources,
          runtime?.pages,
        ),
        publicDataBytes: transport.receipt.bytes() + (budget ? 0 : preflightBytes),
        ...(runtime
          ? {
              runtimeRead: {
                pins: Object.fromEntries(runtime.pins),
                pages: Object.fromEntries(runtime.pages),
                history: Object.fromEntries(runtime.history),
              },
            }
          : {}),
        limitations: [
          ...result.limitations,
          {
            rowsFiltered: false,
            hiddenColumns: [],
            policy: `Selected user page: at most ${bounds.userRows} rows from offset ${bounds.userOffset}; ${bounds.identifierLimit} identifiers, ${bounds.resultRows} results, ${bounds.bytes} network bytes, ${bounds.timeoutMs}ms.${runtime && [...runtime.pages.values()].some((page) => page.possiblyMore) ? ' A full source page may have more rows; matches and cardinalities depending on it are unresolved. Further reads require explicit action before the original deadline.' : ''}`,
          },
        ],
      };
    };
    const result = await execute();
    const readPage = transport.readPage;
    if (
      budget &&
      readPage &&
      runObserver.onRuntimeSession &&
      [...(transport.receipt.runtime?.pages.values() ?? [])].some(
        (page) => !page.complete,
      )
    ) {
      const sessionBudget = budget;
      runObserver.onRuntimeSession({
        readPage: async (sourceId, page) => {
          sessionBudget.check();
          await readPage(sourceId, page);
          return execute();
        },
        close: () => {
          sessionBudget.controller.abort(new Error('The query was cancelled.'));
          sessionBudget.close();
        },
      });
      retained = true;
    }
    return result;
  } finally {
    clearTimeout(timer);
    if (!retained) budget?.close();
  }
}

async function runFederatedQueryInternal(
  definition: IQueryDef,
  onProgress?: (progress: FederatedQueryProgress) => void,
  token = '',
  onOutputPage?: FederatedOutputPage,
  signal?: AbortSignal,
  mode: FederatedQueryMode = 'full',
  onPageReady?: (result: FederatedQueryResult) => void,
  waitForNextPage?: () => Promise<void>,
  observer?: FederatedQueryObserver,
  capturedRights?: FederatedSourceRights,
  rightsHandledByTransport = false,
): Promise<FederatedQueryResult> {
  // Late-bound so a stubbed global fetch is honoured; an observer's fetch replaces it for this run only.
  const httpFetch: typeof fetch =
    observer?.fetch ?? ((input, init) => fetch(input, init));
  const config = definition.federation;
  if (!config) throw new Error('This query has no direct OVDB configuration.');
  const baseUrl = ovdbBaseUrl(config.ovdbBaseUrl);
  const expectedServerId = admittedServerId(config, baseUrl);
  const authHeaders: Record<string, string> = token
    ? { Authorization: `Bearer ${token}` }
    : {};
  const parsed = bindQueryParameters(
    parseTugQLYaml((definition.request as ITextQueryRequest).text, {
      tables: config.tables,
    }),
    config.boundParameters ?? {},
  );
  if (!isJoinedTugQLQuery(parsed))
    throw new Error('The direct OVDB query must contain a join.');
  const relations: QueryRelation[] = [];
  const visit = (relation: QueryRelation): void => {
    if (!relation.database)
      throw new Error(`The source ${relation.name} has no database.`);
    relations.push(relation);
    for (const joined of relation.joins) visit(joined.from);
  };
  visit(parsed.from);
  // Late-bound like httpFetch; GitHub reads are anonymous and never carry the OVDB token.
  const gitSources = new IngitdbGithubSources(config.ingitdbSources, httpFetch, signal);
  // Name only what this run reads: OVDB, GitHub, or both.
  const readsOvdb = relations.some((relation) => !gitSources.has(relation.database));
  const sourceLabel = [
    ...(readsOvdb ? [`${baseUrl} (direct OVDB)`] : []),
    ...(relations.some((relation) => gitSources.has(relation.database)) ? ['GitHub (direct, no server)'] : []),
  ].join(' and ');
  const rights = capturedRights ?? await preflightSourceRights(baseUrl,
    [...relations.filter((relation) => !gitSources.has(relation.database))
      .map((relation) => ({ database: relation.database as string, name: relation.name })),
      ...(config.lookups ?? []).map((lookup) => ({ database: lookup.database, name: lookup.collection }))],
    httpFetch, authHeaders, signal, undefined, config.expectedSourceRights, expectedServerId);
  const storeName = `datatug-federated-${observer?.storageId ?? `${Date.now()}-${crypto.randomUUID()}`}`;
  observer?.onStorageOwned?.(storeName);
  const cache = new IndexedDbDatabase({
    name: storeName,
    version: 1,
    collections: relations.map((relation) => ({
      name: `${relation.database}.${relation.name}`,
      storeName: `${relation.database}_${relation.name}`,
    })),
  });
  try {
    let rowsLoaded = 0;
    let rowsProcessed = 0;
    let lookupCompleted = 0;
    let lookupInFlight = 0;
    let lookupPending = 0;
    let stage: FederatedQueryProgress['stage'] = 'loading';
    const report = (): void =>
      onProgress?.({
        stage,
        rowsLoaded,
        rowsProcessed,
        requestsCompleted: lookupCompleted,
        requestsInFlight: lookupInFlight,
        requestsPending: lookupPending,
      });
    const lookupOptions = (lookup: Lookup) => {
      if (
        !/^[A-Za-z0-9_-]+$/.test(lookup.database) ||
        !/^[A-Za-z0-9_-]+$/.test(lookup.collection)
      )
        throw new Error(
          'Lookup database and collection names must be simple identifiers.',
        );
      const cache = new Map<string, Promise<Data>>();
      const pendingKeys = new Set<string>();
      const keyOf = (
        row: QueryPage<Data>['records'][number],
      ): string | number => {
        const value = row.data[lookup.fromColumn];
        if (
          (typeof value !== 'number' || !Number.isSafeInteger(value)) &&
          typeof value !== 'string'
        )
          throw new Error(
            `Lookup column ${lookup.fromColumn} needs a string or safe integer.`,
          );
        return value;
      };
      const schedule = (rows: QueryPage<Data>['records']): void => {
        for (const row of rows) {
          const value = String(keyOf(row));
          if (cache.has(value) || pendingKeys.has(value)) continue;
          pendingKeys.add(value);
          lookupPending++;
        }
        report();
      };
      const options = {
        ...(lookup.concurrency === undefined
          ? {}
          : { concurrency: lookup.concurrency }),
        keyOf,
        fetch: async (value: string | number): Promise<Data> => {
          stage = 'lookup';
          const cacheKey = String(value);
          let promise = cache.get(cacheKey);
          if (!promise) {
            if (pendingKeys.delete(cacheKey)) lookupPending--;
            lookupInFlight++;
            report();
            promise = fetchLookup(lookup, cacheKey).finally(() => {
              lookupInFlight--;
              lookupCompleted++;
              report();
            });
            cache.set(cacheKey, promise);
            if (cache.size > 1000) {
              const oldest = cache.keys().next().value;
              if (oldest !== undefined) cache.delete(oldest);
            }
            promise.catch(() => cache.delete(cacheKey));
          }
          return promise;
        },
        merge: (row: QueryPage<Data>['records'][number], data: Data): Data => {
          const merged = { ...row.data };
          for (const field of lookup.fields)
            merged[field.target] = data[field.source] ?? null;
          return merged;
        },
      };
      return { options, schedule };
    };
    const applyLookups = (
      source: AsyncIterable<QueryPage<Data>>,
    ): AsyncIterable<QueryPage<Data>> => {
      let pages = source;
      for (const lookup of config.lookups ?? []) {
        const handler = lookupOptions(lookup);
        const prepared = (async function* (
          input: AsyncIterable<QueryPage<Data>>,
        ) {
          for await (const page of input) {
            handler.schedule(page.records);
            yield page;
          }
        })(pages);
        pages = executeRecordLookupPages(prepared, handler.options);
      }
      return pages;
    };
    const fetchLookup = async (
      lookup: Lookup,
      value: string,
    ): Promise<Data> => {
      const url = `${baseUrl}/v1/databases/${lookup.database}/records/${lookup.collection}/${encodeURIComponent(value)}`;
      // A self-retrying fetch already waits out transient and pending-mount answers (about 110 s in total):
      // one attempt here, so the waits are never multiplied by this loop.
      const selfRetrying = isSelfRetryingFetch(httpFetch);
      const attempts = selfRetrying ? 1 : 3;
      for (let attempt = 0; attempt < attempts; attempt++) {
        signal?.throwIfAborted();
        const timeout = new AbortController();
        const timer = setTimeout(() => timeout.abort(), selfRetrying ? 120000 : 15000);
        try {
          const response = await nativeQueryFetch(httpFetch, url, {
            headers: { Accept: 'application/json', ...authHeaders },
            redirect: 'error',
            signal: signal
              ? AbortSignal.any([signal, timeout.signal])
              : timeout.signal,
          }, 'query_execution', true);
          if (!response.ok) {
            if (
              [408, 429, 502, 503, 504].includes(response.status) &&
              attempt < attempts - 1
            ) {
              await retryDelay(attempt, signal);
              continue;
            }
            throw new Error(
              `OVDB lookup ${lookup.database}/${lookup.collection} failed (${response.status}).`,
            );
          }
          const record = (await response.json()) as OvdbRecord;
          if (!rightsHandledByTransport) rights.accept({ database: lookup.database, name: lookup.collection }, record as unknown as Record<string, unknown>);
          if (
            !record.data ||
            typeof record.data !== 'object' ||
            Array.isArray(record.data)
          )
            throw new Error('OVDB lookup returned invalid JSON data.');
          return record.data;
        } catch (error) {
          signal?.throwIfAborted();
          if (attempt === attempts - 1) throw error;
          if (
            !timeout.signal.aborted &&
            !(error instanceof TypeError) &&
            nativeQueryDiagnostic(error)?.reason !== 'network'
          )
            throw error;
          await retryDelay(attempt, signal);
        } finally {
          clearTimeout(timer);
        }
      }
      throw new Error('OVDB lookup retries exhausted.');
    };

    let outputNames: string[] | undefined;
    let totalOutputRows = 0;
    const firstOutputRows: TypedValue[][] = [];
    const emitOutput = async (
      rows: QueryPage<Data>['records'],
    ): Promise<void> => {
      signal?.throwIfAborted();
      if (!outputNames && rows.length) outputNames = Object.keys(rows[0].data);
      const names = outputNames ?? [];
      const converted = rows.map((row) =>
        names.map((name) => typed(row.data[name])),
      );
      if (converted.length) observer?.onFirstRecord?.();
      for (const row of converted)
        if (firstOutputRows.length < 100) firstOutputRows.push(row);
      totalOutputRows += converted.length;
      await onOutputPage?.(converted);
      if (mode === 'visible') {
        onPageReady?.(pagedResponse());
        if (rows.length === 100) await waitForNextPage?.();
      }
    };
    const pagedResponse = (): FederatedQueryResult => ({
      ...rights.evidence(),
      ...(gitSources.sources.length ? { gitSources: gitSources.sources } : {}),
      recordset: {
        columns: (
          outputNames ??
          definition.recordsets?.[0]?.columns.map((column) => column.name) ??
          []
        ).map((name) => ({ name, type: 'unknown' })),
        rows: firstOutputRows,
      },
      ...(mode === 'visible'
        ? { hasMore: true }
        : { totalRows: totalOutputRows }),
      limitations: [],
      bindingsApplied: [],
      truncated: false,
      provenance: {
        source: sourceLabel,
        queryId: definition.id,
        mode: 'live',
        observedAt: new Date().toISOString(),
      },
    });
    const fetchPages = async function* (
      relation: QueryRelation,
      query: StructuredQuery<Data>,
    ): AsyncIterable<OvdbPage> {
      const ordered = query.orders;
      let remaining = query.limit;
      if (remaining === 0) return;
      if (gitSources.has(relation.database)) {
        // One published view file per collection; DALgo orders and filters the cached rows.
        const sourceStarted = performance.now();
        stage = 'preparing';
        report();
        const rows = await gitSources.read(relation.database as string, relation.name);
        // A view has no server-side order: limit only an unordered scan here.
        const records = remaining === undefined || ordered.length ? rows : rows.slice(0, remaining);
        rowsLoaded += records.length;
        stage = 'loading';
        report();
        yield { records };
        observer?.onSourceLoaded?.({
          database: relation.database || '',
          name: relation.name,
          rows: records.length,
          requests: 1,
          elapsedMs: performance.now() - sourceStarted,
        });
        return;
      }
      const pageSize = Math.min(
        remaining ?? (mode === 'visible' ? 100 : 500),
        mode === 'visible' ? 100 : 500,
      );
      let pageToken: string | undefined;
      let snapshotToken: string | undefined;
      let sourceRows = 0;
      let sourceRequests = 0;
      const sourceStarted = performance.now();
      const body = JSON.stringify({
        from: {
          name: relation.name,
          ...(relation.schema ? { schema: relation.schema } : {}),
        },
        ...(ordered.length
          ? {
              orderBy: ordered.map((item) => ({
                field: item.field,
                ...(item.direction === 'desc' ? { desc: true } : {}),
              })),
            }
          : {}),
      });
      if (relation.schema) {
        // A native PostgreSQL mount answers a schema-qualified read whole and refuses
        // the snapshot paging headers (422 snapshot_unsupported), so ask once for the
        // bounded result instead of opening a paged snapshot. The server returns at
        // most NATIVE_POSTGRES_WHOLE_READ_ROWS rows; a read that could be cut there is
        // refused rather than treated as the whole source.
        const requested = Math.min(remaining ?? NATIVE_POSTGRES_WHOLE_READ_ROWS, NATIVE_POSTGRES_WHOLE_READ_ROWS);
        const capped = remaining === undefined || remaining > NATIVE_POSTGRES_WHOLE_READ_ROWS;
        stage = 'preparing';
        report();
        const response = await nativeQueryFetch(
          httpFetch,
          `${baseUrl}/v1/databases/${encodeURIComponent(relation.database || '')}/tugql`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/yaml',
              Accept: 'application/json',
              ...authHeaders,
            },
            body: JSON.stringify({
              ...(JSON.parse(body) as Record<string, unknown>),
              limit: requested,
            }),
            redirect: 'error',
            signal,
          },
          'query_execution',
          true,
        );
        if (response.status === 413)
          throw new Error(
            `OVDB ${relation.database} source exceeds the server limit.`,
          );
        if (!response.ok)
          throw new Error(
            `OVDB ${relation.database} query failed (${response.status}).`,
          );
        let whole: { readonly records?: unknown; readonly complete?: unknown };
        try {
          whole = strictJson(await response.text()) as typeof whole;
        } catch {
          throw new Error(`OVDB ${relation.database} returned an invalid result.`);
        }
        if (!whole || typeof whole !== 'object' || Array.isArray(whole))
          throw new Error(`OVDB ${relation.database} returned an invalid result.`);
        if (!rightsHandledByTransport) rights.accept({ database: relation.database as string, name: relation.name }, whole as unknown as Record<string, unknown>);
        if (
          !Array.isArray(whole.records) ||
          whole.complete !== true ||
          whole.records.length > requested
        )
          throw new Error(
            `OVDB ${relation.database} returned an invalid result.`,
          );
        if (capped && whole.records.length === requested)
          throw new Error(
            `OVDB ${relation.database} ${relation.name} has more rows than one PostgreSQL read returns (${NATIVE_POSTGRES_WHOLE_READ_ROWS}). Add a scan limit to this source.`,
          );
        // Relational rows carry no OVDB record key; their position keys them within this read.
        const records = (whole.records as readonly OvdbRecord[]).map(
          (record, index): OvdbRecord => ({
            ...record,
            key: typeof record?.key === 'string' ? record.key : `#${index}`,
          }),
        );
        rowsLoaded += records.length;
        stage = 'loading';
        report();
        yield { records };
        observer?.onSourceLoaded?.({
          database: relation.database || '',
          name: relation.name,
          rows: records.length,
          requests: 1,
          elapsedMs: performance.now() - sourceStarted,
        });
        return;
      }
      try {
        for (;;) {
          signal?.throwIfAborted();
          if (pageToken === undefined) {
            stage = 'preparing';
            report();
          }
          const response = await nativeQueryFetch(
            httpFetch,
            `${baseUrl}/v1/databases/${encodeURIComponent(relation.database || '')}/tugql`,
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/yaml',
                Accept: 'application/json',
                'OVDB-Page-Size': String(pageSize),
                ...(pageToken ? { 'OVDB-Page-Token': pageToken } : {}),
                ...authHeaders,
              },
              body,
              redirect: 'error',
              signal,
            },
            'query_execution',
            true,
          );
          if (response.status === 410)
            throw new Error(
              `OVDB ${relation.database} source snapshot expired. Run the query again.`,
            );
          if (response.status === 413)
            throw new Error(
              `OVDB ${relation.database} source snapshot exceeds the server limit.`,
            );
          if (response.status === 503)
            throw new Error(
              `OVDB ${relation.database} cannot prepare a source snapshot right now.`,
            );
          if (response.status === 422)
            throw new Error(
              `OVDB ${relation.database} does not support this snapshot query.`,
            );
          if (!response.ok)
            throw new Error(
              `OVDB ${relation.database} query failed (${response.status}).`,
            );
          sourceRequests++;
          const page = (await response.json()) as OvdbPage;
          if (!rightsHandledByTransport) rights.accept({ database: relation.database as string, name: relation.name }, page as unknown as Record<string, unknown>);
          if (
            !Array.isArray(page.records) ||
            page.records.length > pageSize ||
            (page.nextPageToken !== undefined &&
              (!page.nextPageToken ||
                typeof page.nextPageToken !== 'string')) ||
            (page.snapshotToken !== undefined &&
              (!page.snapshotToken || typeof page.snapshotToken !== 'string'))
          )
            throw new Error(
              `OVDB ${relation.database} returned an invalid page.`,
            );
          if (page.snapshotToken) snapshotToken = page.snapshotToken;
          const records =
            remaining === undefined
              ? page.records
              : page.records.slice(0, remaining);
          rowsLoaded += records.length;
          sourceRows += records.length;
          stage = 'loading';
          report();
          yield { records };
          remaining =
            remaining === undefined ? undefined : remaining - records.length;
          if (remaining === 0 || !page.nextPageToken) {
            observer?.onSourceLoaded?.({
              database: relation.database || '',
              name: relation.name,
              rows: sourceRows,
              requests: sourceRequests,
              elapsedMs: performance.now() - sourceStarted,
            });
            break;
          }
          if (page.nextPageToken === pageToken)
            throw new Error(
              `OVDB ${relation.database} did not advance its snapshot page token.`,
            );
          pageToken = page.nextPageToken;
        }
      } finally {
        if (snapshotToken) {
          // A completed snapshot still occupies server capacity until explicitly released.
          // Use a fresh signal because cancellation must not abort the release request.
          try {
            await httpFetch(
              `${baseUrl}/v1/databases/${encodeURIComponent(relation.database || '')}/tugql`,
              {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/yaml',
                  Accept: 'application/json',
                  'OVDB-Page-Size': String(pageSize),
                  'OVDB-Page-Token': snapshotToken,
                  'OVDB-Page-Close': 'true',
                  ...authHeaders,
                },
                body,
                redirect: 'error',
                signal: AbortSignal.timeout(5000),
              },
            );
          } catch {
            /* The server also expires abandoned snapshots. */
          }
        }
      }
    };
    const executorFor = (relation: QueryRelation): QueryExecutor => ({
      query: async <T>(query: StructuredQuery<T>) => {
        const sourceName = `${relation.database}.${relation.name}`;
        if (query.source.name !== sourceName)
          throw new Error(`Unexpected scan source ${query.source.name}.`);
        for await (const page of fetchPages(
          relation,
          query as StructuredQuery<Data>,
        )) {
          await cache.runReadwriteTransaction(async (transaction) => {
            for (const row of page.records) {
              if (
                typeof row.key !== 'string' ||
                !row.data ||
                typeof row.data !== 'object' ||
                Array.isArray(row.data)
              ) {
                throw new Error(
                  `OVDB ${relation.database} returned an invalid row.`,
                );
              }
              await transaction.set(key(sourceName, row.key), row.data);
            }
          });
        }
        return (await cache.query(
          query as StructuredQuery<Data>,
        )) as QueryPage<T>;
      },
    });
    const streamedLookup =
      parsed.from.joins.length === 0 &&
      (config.lookups?.length ?? 0) > 0 &&
      parsed.filters.length === 0 &&
      parsed.orders.length === 0 &&
      parsed.columns === undefined &&
      parsed.groupBy === undefined &&
      parsed.having === undefined &&
      parsed.offset === undefined;
    const pagedJoin =
      parsed.from.joins.length === 1 &&
      parsed.groupBy === undefined &&
      parsed.having === undefined &&
      parsed.orders.length === 0 &&
      !(parsed.columns ?? []).some(
        (column) =>
          column.expression !== undefined &&
          containsAggregate(column.expression),
      );
    if (mode === 'visible' && !federatedVisibleMode(definition).supported) {
      throw new Error(
        federatedVisibleMode(definition).reason ??
          'Visible rows is unavailable for this query. Choose Full result.',
      );
    }
    if (streamedLookup) {
      let pages: AsyncIterable<QueryPage<Data>> = (async function* () {
        const relation = parsed.from;
        const scanLimit = relation.scan?.limit;
        const queryLimit = parsed.limit;
        const limit =
          scanLimit === undefined
            ? queryLimit
            : queryLimit === undefined
              ? scanLimit
              : Math.min(scanLimit, queryLimit);
        const source: StructuredQuery<Data> = {
          source: {
            kind: 'collection',
            name: `${relation.database}.${relation.name}`,
          },
          filters: [],
          orders: relation.scan?.orderBy ?? [],
          ...(limit === undefined ? {} : { limit }),
        };
        for await (const page of fetchPages(relation, source)) {
          yield {
            records: page.records.map((row) => ({
              key: key(`${relation.database}.${relation.name}`, row.key),
              exists: true as const,
              data: row.data,
            })),
          };
        }
      })();
      pages = applyLookups(pages);
      const records: QueryPage<Data>['records'][number][] = [];
      for await (const page of pages) {
        if (onOutputPage) await emitOutput(page.records);
        else records.push(...page.records);
        rowsProcessed += page.records.length;
        report();
      }
      stage = 'complete';
      report();
      if (onOutputPage) return pagedResponse();
      const names = records.length
        ? Object.keys(records[0].data)
        : (definition.recordsets?.[0]?.columns.map((column) => column.name) ??
          []);
      return {
        ...rights.evidence(),
        ...(gitSources.sources.length ? { gitSources: gitSources.sources } : {}),
        recordset: {
          columns: names.map((name) => ({ name, type: 'unknown' })),
          rows: records.map((row) =>
            names.map((name) => typed(row.data[name])),
          ),
        },
        limitations: [],
        bindingsApplied: [],
        truncated: false,
        provenance: {
          source: sourceLabel,
          queryId: definition.id,
          mode: 'live',
          observedAt: new Date().toISOString(),
        },
      };
    }
    const executionOptions: JoinedQueryExecutionOptions = {
      ...(config.bounds?.runtime
        ? {
            maxFetchedRows: 5000,
            maxResultRows: config.bounds.resultRows,
            maxRetainedBytes: 5 * 1024 * 1024,
            // Keep approved inputs; no invented smaller candidate quota.
            maxCandidateEvaluations: Number.MAX_SAFE_INTEGER,
          }
        : {}),
      schema: { tables: config.tables },
      resolveSource: (relation) => ({
        kind: 'collection',
        name: `${relation.database}.${relation.name}`,
      }),
      resolveExecutor: executorFor,
      scanPages: async function* (relation, query) {
        const sourceName = `${relation.database}.${relation.name}`;
        for await (const page of fetchPages(relation, query)) {
          await cache.runReadwriteTransaction(async (transaction) => {
            for (const row of page.records) {
              if (
                typeof row.key !== 'string' ||
                !row.data ||
                typeof row.data !== 'object' ||
                Array.isArray(row.data)
              )
                throw new Error(
                  `OVDB ${relation.database} returned an invalid row.`,
                );
              await transaction.set(key(sourceName, row.key), row.data);
            }
          });
          yield {
            records: page.records.map((row) => ({
              key: key(sourceName, row.key),
              exists: true as const,
              data: row.data,
            })),
          };
        }
      },
      ...(onProgress
        ? {
            onProgress: (item: JoinedQueryProgress) => {
              if (item.phase === 'process') {
                rowsProcessed = item.rows;
                stage = 'processing';
              }
              report();
            },
          }
        : {}),
    };
    let records: QueryPage<Data>['records'];
    if (pagedJoin && !config.bounds?.runtime) {
      if (onOutputPage) {
        let pages: AsyncIterable<QueryPage<Data>> = executeJoinedTugQLQueryPages(
          parsed,
          mode === 'visible'
            ? ({
                ...executionOptions,
                pageSize: 100,
              } as JoinedQueryExecutionOptions)
            : executionOptions,
        );
        pages = applyLookups(pages);
        for await (const page of pages) await emitOutput(page.records);
        stage = 'complete';
        report();
        return pagedResponse();
      }
      const paged: QueryPage<Data>['records'][number][] = [];
      for await (const page of executeJoinedTugQLQueryPages(
        parsed,
        executionOptions,
      ))
        paged.push(...page.records);
      records = paged;
    } else {
      records = (
        await executeJoinedTugQLQuery(
          executorFor(parsed.from),
          parsed,
          executionOptions,
        )
      ).records;
    }
    for (const lookup of config.lookups ?? []) {
      const handler = lookupOptions(lookup);
      handler.schedule(records);
      records = await executeRecordLookups(records, handler.options);
    }
    stage = 'complete';
    report();
    const names = records.length
      ? Object.keys(records[0].data)
      : (definition.recordsets?.[0]?.columns.map((column) => column.name) ??
        []);
    if (records.length) observer?.onFirstRecord?.();
    return {
      ...rights.evidence(),
      ...(gitSources.sources.length ? { gitSources: gitSources.sources } : {}),
      recordset: {
        columns: names.map((name) => ({ name, type: 'unknown' })),
        rows: records.map((row) => names.map((name) => typed(row.data[name]))),
      },
      limitations: [],
      bindingsApplied: [],
      truncated: false,
      provenance: {
        source: sourceLabel,
        queryId: definition.id,
        mode: 'live',
        observedAt: new Date().toISOString(),
      },
    };
  } catch (error) {
    throw queryStorageError(error);
  } finally {
    await cache.close();
    await deleteQueryDatabase(storeName);
  }
}
