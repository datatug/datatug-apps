import type { AppliedEvidenceRequest } from '../evidence/applied-evidence';
import type { IQueryDef } from '../models/definition/query-def';
import type {
  ExecutionBindingOrigin,
  Limitation,
  TypedValue,
} from '@sneat/datatug-semantic';
import { isLocalProjectRef, type IProjectRef } from '../core/project-context';
import type { OvdbConnection } from '../ovdb/ovdb-connection';
import { QueryType } from '../models/definition/query-def';
import type {
  FederatedQueryMode,
  FederatedQueryProgress,
  FederatedQueryResult,
} from './federated-query-executor';
import type {
  FederatedRunExtras,
  LocalResultRef,
} from './federated-query.service';
import type { RunQueryRequest } from '@sneat/datatug-semantic';
import type { HostedQueryResponse } from '../detective/detective-client.service';
import type { BrowserProviderRuntimeBinding } from './browser-provider-contract';
import { cloneBrowserProviderRuntimeBinding } from './browser-provider-contract';

/** Client-authored admission failure whose message is safe to show in a board card. */
export class QueryDispatchError extends Error {}

/** Runtime selection is separate from the reference used to load a definition. */
export type QueryRuntimeTarget =
  | { readonly kind: 'local-agent'; readonly agentStoreId: string }
  | { readonly kind: 'hosted-cloud' }
  | { readonly kind: 'ovdb-federation' }
  | {
      readonly kind: 'ovdb-connection';
      readonly connectionId: string;
      readonly databaseId: string;
    }
  | { readonly kind: 'browser-sqlite' }
  /** TugQL read in the browser on the app's own signed-in Firebase session. */
  | { readonly kind: 'browser-firestore' }
  | { readonly kind: 'browser-provider' };

export interface QueryDispatchRequest {
  readonly evidence?: AppliedEvidenceRequest;
  readonly operationId?: string;
  readonly principal?: string;
  readonly projectRef: IProjectRef;
  readonly definition: IQueryDef;
  /** Canonical path-qualified saved-query identity; never derive it from a basename. */
  readonly queryId?: string;
  readonly environment?: string;
  readonly target?: QueryRuntimeTarget;
  readonly securityContextId?: string;
  readonly agentRequest?: RunQueryRequest;
  readonly hostedInputs?: Readonly<Record<string, TypedValue>>;
  /** Explicit runtime object selected by the open database session; its fetch stays request-owned. */
  readonly runtimeBinding?: OvdbConnection;
  /**
   * Provider-owned browser runtime selected by an open, device-local profile.
   * Its executor (and memory-only credentials) stays request-owned.
   */
  readonly browserProviderRuntime?: BrowserProviderRuntimeBinding;
  /** Opaque identity of a currently registered provider-owned browser runtime. */
  readonly runtimeSelectionId?: string;
  /** Explicit runtime object selected by the open database session; its fetch stays request-owned. */
  readonly federationRun?: {
    readonly token?: string;
    readonly mode?: FederatedQueryMode;
    readonly onProgress?: (progress: FederatedQueryProgress) => void;
    readonly onFinished?: (totalRows: number) => void;
    readonly extras?: FederatedRunExtras;
  };
  readonly parameters?: Readonly<Record<string, TypedValue>>;
  readonly bindingOrigins?: readonly ExecutionBindingOrigin[];
  /**
   * Browser SQLite only: a session that downloads each pinned fixture once and
   * keeps one worker for several statements (for example one lookup dialog).
   * Without it every statement fetches the fixture and starts its own worker.
   */
  readonly browserSqliteSession?: import('./browser-sqlite-query.service').BrowserSqliteSession;
  /** Called only once a browser worker has accepted the prepared request. */
  readonly onDispatched?: () => void;
  readonly signal?: AbortSignal;
}

export interface QueryConnectionDescriptor {
  readonly archived?: boolean;
  readonly id?: string;
  readonly title?: string;
  readonly dataset?: string;
  /**
   * `firestore`: the connection is the app's own Firestore database, read in the browser with the
   * signed-in user's Firebase session (no credentials). `source`, when set, names the Firebase
   * project and must be the app's own.
   */
  readonly storage?: string;
  readonly source?: string;
  readonly readiness?: string;
  readonly query?: string;
  readonly environment?: string;
  readonly environments?: readonly string[];
  readonly fixtureSha256?: string;
  readonly browserFixture?: {
    readonly url?: string;
    readonly bytes?: number;
    readonly sourceRights?: {
      readonly url: string;
      readonly bytes: number;
      readonly sha256: string;
    };
  };
}

/**
 * A connection the browser can run by itself: a SQLite entry pinned to a verified fixture (for example the DemoDB.dev
 * Chinook and Northwind samples a DataTug Cloud project adds). Every surface runs such a connection in `browser-sqlite`.
 */
export function isBrowserFixtureConnection(
  connection: QueryConnectionDescriptor | undefined,
): boolean {
  return (
    connection?.storage === 'sqlite' &&
    typeof connection.browserFixture?.url === 'string' &&
    typeof connection.fixtureSha256 === 'string'
  );
}

export interface QueryDispatchPlan {
  readonly projectRef: IProjectRef;
  readonly definition: IQueryDef;
  readonly connection?: QueryConnectionDescriptor;
  readonly target: QueryRuntimeTarget;
  readonly environment?: string;
  readonly runtimeBinding?: OvdbConnection;
  readonly browserProviderRuntime?: BrowserProviderRuntimeBinding;
  readonly runtimeSelectionId?: string;
}

/**
 * One atomic page read. Rows and the session's current continuation state travel
 * together, so a caller can never infer completion from a short page alone: a
 * safety budget discovered while fetching this page reports its own truncation.
 */
export interface QueryResultPage {
  readonly rows: readonly (readonly TypedValue[])[];
  /** `true` when another logical page exists or the provider can still continue. */
  readonly hasMore: boolean;
  /** `true` when a safety budget or a non-continuable provider withheld rows. */
  readonly truncated: boolean;
  /** The admitted total when this is the last readable page. */
  readonly totalRows?: number;
  readonly limitations: readonly Limitation[];
}

export interface QueryExecutionSession {
  readonly result: Promise<FederatedQueryResult>;
  readonly hostedResponse?: Promise<HostedQueryResponse>;
  cancel(): Promise<void>;
  dispose(): Promise<void>;
  /** Row-only compatibility path for providers and history callers without page metadata. */
  getPage?(
    index: number,
    resultSet?: string,
    localResult?: LocalResultRef,
  ): Promise<TypedValue[][]>;
  /** Additive atomic page read; runtime sessions that can describe continuation truthfully implement it. */
  getPageWithMetadata?(
    index: number,
    resultSet?: string,
    localResult?: LocalResultRef,
  ): Promise<QueryResultPage>;
  /**
   * Aborts only the later-page read in flight. The session and the provider
   * cursor it retained stay usable, so the same page can be retried.
   */
  abortPage?(): void;
  continueSource?(
    sourceId: string,
    limit: number,
    offset: number,
  ): Promise<FederatedQueryResult>;
  associateLocalResult?(
    projectRef: IProjectRef,
    queryId: string,
    result: LocalResultRef,
  ): Promise<void>;
}

export function captureQueryDispatchRequest(
  request: QueryDispatchRequest,
): QueryDispatchRequest {
  if (!request.projectRef || !request.definition)
    throw new QueryDispatchError(
      'A project reference and query definition are required to run this query.',
    );
  const {
    signal,
    runtimeBinding,
    browserProviderRuntime,
    federationRun,
    onDispatched,
    browserSqliteSession,
    ...snapshot
  } = request;
  const captured = structuredClone({
    ...snapshot,
    projectRef: request.projectRef,
    definition: request.definition,
    ...(request.parameters ? { parameters: request.parameters } : {}),
  });
  // AbortSignal is not structured-cloneable; keep the original request-owned signal.
  const capturedBinding = runtimeBinding
    ? Object.freeze({
        ...runtimeBinding,
        descriptor: Object.freeze(structuredClone(runtimeBinding.descriptor)),
      })
    : undefined;
  const capturedProvider = browserProviderRuntime
    ? cloneBrowserProviderRuntimeBinding(browserProviderRuntime)
    : undefined;
  const capturedRun = federationRun
    ? Object.freeze({
        ...federationRun,
        ...(federationRun.extras
          ? {
              extras: Object.freeze({
                ...federationRun.extras,
                ...(federationRun.extras.staticSource
                  ? {
                      staticSource: Object.freeze(
                        structuredClone(federationRun.extras.staticSource),
                      ),
                    }
                  : {}),
              }),
            }
          : {}),
      })
    : undefined;
  return Object.freeze({
    ...captured,
    ...(capturedBinding ? { runtimeBinding: capturedBinding } : {}),
    ...(capturedProvider ? { browserProviderRuntime: capturedProvider } : {}),
    ...(capturedRun ? { federationRun: capturedRun } : {}),
    ...(onDispatched ? { onDispatched } : {}),
    // A live session object (worker, cached bytes): passed by reference, never cloned.
    ...(browserSqliteSession ? { browserSqliteSession } : {}),
    signal,
  });
}

export function resolveQueryDispatchPlan(
  request: QueryDispatchRequest,
  catalog:
    | { readonly connections?: readonly QueryConnectionDescriptor[] }
    | null
    | undefined,
): QueryDispatchPlan {
  const connectionId = request.definition.connectionId;
  const serverOwnedTarget = serverOwnsSourceAdmission(request);
  const matches =
    !serverOwnedTarget && connectionId
      ? (catalog?.connections?.filter(
          (connection) => connection.id === connectionId,
        ) ?? [])
      : [];
  if (!serverOwnedTarget && connectionId && matches.length !== 1)
    throw new QueryDispatchError(
      matches.length
        ? 'The saved query connection is ambiguous.'
        : 'The saved query connection is missing from this project.',
    );
  const connection = matches[0];
  if (
    connection?.readiness === 'not-published' ||
    connection?.query === 'admission-required'
  )
    throw new QueryDispatchError(
      'This connection is not published for query execution. A supported runtime must be admitted before it can run.',
    );
  const target = request.target ?? inferRuntimeTarget(connection, request);
  validateRuntimeTarget(target, connection, request);
  return Object.freeze({
    projectRef: Object.freeze(structuredClone(request.projectRef)),
    definition: Object.freeze(structuredClone(request.definition)),
    ...(connection
      ? { connection: Object.freeze(structuredClone(connection)) }
      : {}),
    target: Object.freeze(structuredClone(target)),
    ...(request.environment ? { environment: request.environment } : {}),
    ...(request.runtimeBinding
      ? { runtimeBinding: request.runtimeBinding }
      : {}),
    ...(request.browserProviderRuntime
      ? { browserProviderRuntime: request.browserProviderRuntime }
      : {}),
    ...(request.runtimeSelectionId
      ? { runtimeSelectionId: request.runtimeSelectionId }
      : {}),
  });
}

/** Saved-query servers admit source IDs from their own project/environment bindings. */
export function serverOwnsSourceAdmission(
  request: QueryDispatchRequest,
): boolean {
  if (request.target)
    return (
      request.target.kind === 'hosted-cloud' ||
      request.target.kind === 'local-agent'
    );
  if (
    request.runtimeBinding ||
    request.browserProviderRuntime ||
    request.runtimeSelectionId
  )
    return false;
  return (
    (request.projectRef.storeId === 'firestore' &&
      !!request.projectRef.spaceID) ||
    isLocalProjectRef(request.projectRef)
  );
}

/**
 * `true` when a saved query that names no connection can still be sent somewhere: a runtime binding, a hosted or
 * local-agent project, or a federation plan. A board shows the query as browse-only instead of offering a Run that can
 * only fail with "Choose a supported execution target".
 */
export function hasRuntimeTargetWithoutConnection(
  request: QueryDispatchRequest,
): boolean {
  if (
    request.target ||
    request.runtimeSelectionId ||
    request.browserProviderRuntime
  )
    return true;
  try {
    inferRuntimeTarget(undefined, request);
    return true;
  } catch {
    return false;
  }
}

function inferRuntimeTarget(
  connection: QueryConnectionDescriptor | undefined,
  request: QueryDispatchRequest,
): QueryRuntimeTarget {
  if (request.browserProviderRuntime) return { kind: 'browser-provider' };
  if (request.runtimeBinding)
    return {
      kind: 'ovdb-connection',
      connectionId: request.runtimeBinding.id,
      databaseId: request.runtimeBinding.databaseId,
    };
  if (request.projectRef.storeId === 'firestore' && request.projectRef.spaceID)
    return { kind: 'hosted-cloud' };
  if (isLocalProjectRef(request.projectRef))
    return { kind: 'local-agent', agentStoreId: request.projectRef.storeId };
  if (request.definition.federation) return { kind: 'ovdb-federation' };
  if (connection?.storage === 'sqlite' && connection.browserFixture)
    return { kind: 'browser-sqlite' };
  if (isBrowserFirestoreConnection(connection))
    return { kind: 'browser-firestore' };
  throw new QueryDispatchError(
    'Choose a supported execution target before running this saved query.',
  );
}

function validateRuntimeTarget(
  target: QueryRuntimeTarget,
  connection: QueryConnectionDescriptor | undefined,
  request: QueryDispatchRequest,
): void {
  if (
    request.definition.targets?.length &&
    (target.kind === 'browser-sqlite' ||
      target.kind === 'browser-firestore' ||
      target.kind === 'browser-provider' ||
      target.kind === 'ovdb-connection' ||
      target.kind === 'ovdb-federation')
  )
    throw new QueryDispatchError(
      'This saved query has legacy target settings that this browser runtime cannot apply. Choose its agent runtime.',
    );
  if (
    request.definition.federation &&
    target.kind !== 'ovdb-federation' &&
    target.kind !== 'hosted-cloud' &&
    target.kind !== 'local-agent'
  )
    throw new QueryDispatchError(
      'This saved query is a federation plan and cannot be sent to this browser runtime.',
    );
  if (target.kind !== 'browser-provider' && request.browserProviderRuntime)
    throw new QueryDispatchError(
      'A browser provider runtime can only run a browser provider execution plan.',
    );
  if (connection) {
    if (
      !request.environment &&
      (connection.environment !== undefined ||
        connection.environments !== undefined)
    )
      throw new QueryDispatchError(
        'Select an environment for this saved connection before running the query.',
      );
    const member =
      connection.environment === undefined
        ? connection.environments === undefined ||
          (!!request.environment &&
            connection.environments.includes(request.environment))
        : connection.environment === request.environment;
    if (!member)
      throw new QueryDispatchError(
        'The selected connection is unavailable in this environment.',
      );
  }
  if (target.kind === 'browser-sqlite') {
    if (
      !connection ||
      connection.storage !== 'sqlite' ||
      !connection.browserFixture ||
      typeof connection.browserFixture.url !== 'string' ||
      typeof connection.fixtureSha256 !== 'string'
    )
      throw new QueryDispatchError(
        'This connection has no pinned browser SQLite fixture.',
      );
    return;
  }
  if (target.kind === 'browser-firestore') {
    if (!isBrowserFirestoreConnection(connection))
      throw new QueryDispatchError(
        'This connection is not a browser Firestore connection.',
      );
    if (request.definition.request.queryType !== QueryType.TugQL)
      throw new QueryDispatchError(
        'A Firestore connection runs TugQL queries only.',
      );
    return;
  }
  if (target.kind === 'browser-provider') {
    const binding = request.browserProviderRuntime;
    if (!binding)
      throw new QueryDispatchError(
        'The selected browser provider runtime is unavailable. Open its profile again.',
      );
    if (!request.environment)
      throw new QueryDispatchError(
        'Select an environment for this browser provider profile.',
      );
    if (!request.principal)
      throw new QueryDispatchError(
        'Browser provider execution requires a signed-in principal.',
      );
    if (
      binding.scope.principal !== request.principal ||
      binding.scope.environment !== request.environment ||
      binding.scope.projectRef.storeId !== request.projectRef.storeId ||
      binding.scope.projectRef.projectId !== request.projectRef.projectId ||
      (binding.scope.projectRef.spaceID ?? '') !==
        (request.projectRef.spaceID ?? '') ||
      (binding.scope.projectRef.branch ?? '') !==
        (request.projectRef.branch ?? '') ||
      (binding.scope.projectRef.projectApi ?? '') !==
        (request.projectRef.projectApi ?? '')
    )
      throw new QueryDispatchError(
        'The selected browser provider runtime belongs to another principal, project or environment.',
      );
    if (request.definition.request.queryType !== QueryType.TugQL)
      throw new QueryDispatchError(
        'This browser provider runtime supports structured TugQL queries only.',
      );
    if (
      Object.keys(request.parameters ?? {}).length ||
      (request.definition.parameters?.length ?? 0) > 0
    )
      throw new QueryDispatchError(
        'This browser provider query requires parameter binding support that is not available in this runtime.',
      );
  }
  if (
    target.kind === 'hosted-cloud' &&
    (!request.projectRef.spaceID || !request.environment)
  )
    throw new QueryDispatchError(
      'Hosted execution requires a shared cloud project and selected environment.',
    );
  if (
    target.kind === 'hosted-cloud' &&
    request.projectRef.storeId !== 'firestore'
  )
    throw new QueryDispatchError(
      'Hosted execution is available only for shared Firestore projects.',
    );
  if (target.kind === 'hosted-cloud' && !request.queryId)
    throw new QueryDispatchError(
      'Hosted execution requires the exact saved query path.',
    );
  if (target.kind === 'ovdb-federation' && !request.definition.federation)
    throw new QueryDispatchError(
      'OVDB execution requires an admitted federation definition.',
    );
  if (target.kind === 'ovdb-connection') {
    const binding = request.runtimeBinding;
    if (
      !binding ||
      binding.id !== target.connectionId ||
      binding.databaseId !== target.databaseId
    )
      throw new QueryDispatchError(
        'The selected OVDB runtime binding is missing or changed.',
      );
    if (
      !connection ||
      connection.id !== request.definition.connectionId ||
      !connection.fixtureSha256 ||
      !/^[a-f0-9]{64}$/u.test(connection.fixtureSha256) ||
      binding.descriptor.canonical?.sha256 !== connection.fixtureSha256
    )
      throw new QueryDispatchError(
        'The selected OVDB runtime does not match the query connection in this project.',
      );
    if (request.definition.request.queryType !== QueryType.TugQL)
      throw new QueryDispatchError(
        'This OVDB runtime supports structured TugQL queries; raw SQL is unavailable.',
      );
    if (
      binding.descriptor.capabilities.query !== true &&
      binding.descriptor.capabilities.tugql !== true
    )
      throw new QueryDispatchError(
        'The selected OVDB runtime does not support query execution.',
      );
  }
  if (
    target.kind === 'local-agent' &&
    (!target.agentStoreId ||
      !request.environment ||
      !request.securityContextId ||
      !request.queryId)
  )
    throw new QueryDispatchError(
      'Local agent execution requires an explicit agent, exact saved query path, environment and security context.',
    );
  if (
    target.kind === 'local-agent' &&
    (target.agentStoreId !== request.projectRef.storeId ||
      request.projectRef.branch ||
      request.projectRef.projectApi === 'cloud')
  )
    throw new QueryDispatchError(
      'This local agent cannot bind the selected project revision to the saved query. Choose a revision-aware runtime.',
    );
}

/** A project connection to the app's own Firestore database, read in the browser (`storage: "firestore"`). */
export function isBrowserFirestoreConnection(
  connection: QueryConnectionDescriptor | undefined,
): connection is QueryConnectionDescriptor & { readonly storage: 'firestore' } {
  return connection?.storage === 'firestore';
}
