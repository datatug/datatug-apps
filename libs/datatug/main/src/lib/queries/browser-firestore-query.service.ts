// Read-only by construction: this file and its imports never touch a Firestore
// write API. ESLint (libs/datatug/main/eslint.config.cjs) refuses setDoc,
// updateDoc, deleteDoc, addDoc, writeBatch and runTransaction here, and allows
// @dalgo/firestore only through its read-only `@dalgo/firestore/tugql` subpath.
import { Injectable, InjectionToken, inject } from '@angular/core';
import { parseTugQL, resolveTugQL, type TugQLTree } from '@dalgo/core';
import { runFirestoreTugQL } from '@dalgo/firestore/tugql';
import type { TypedValue } from '@sneat/datatug-semantic';
import { Firestore } from 'firebase/firestore';
import {
  DatatugContextVariablesService,
  missingContextVariableReason,
  SIGN_IN_TO_VIEW_YOUR_DATA,
} from './context-variables/datatug-context-variables';
import type { FederatedQueryResult } from './federated-query-executor';
import {
  QueryType,
  type ITextQueryRequest,
} from '../models/definition/query-def';
import { ovdbStreamCell } from './ovdb-stream-values';
import {
  isBrowserFirestoreConnection,
  QueryDispatchError,
  type QueryDispatchPlan,
  type QueryDispatchRequest,
} from './query-dispatch';

/** The browser's row bound: a query never fetches or returns more documents. */
export const BROWSER_FIRESTORE_MAX_ROWS = 1000;

/** The read-only TugQL runner; a seam for tests, `runFirestoreTugQL` in the app. */
export const BROWSER_FIRESTORE_TUGQL_RUNNER = new InjectionToken<
  typeof runFirestoreTugQL
>('BROWSER_FIRESTORE_TUGQL_RUNNER', {
  providedIn: 'root',
  factory: () => runFirestoreTugQL,
});

/** A Firestore Timestamp (or anything else with `toDate()`) shown as an ISO date-time. */
function firestoreCell(value: unknown): TypedValue {
  if (
    value &&
    typeof value === 'object' &&
    typeof (value as { toDate?: unknown }).toDate === 'function'
  ) {
    const date = (value as { toDate(): Date }).toDate();
    if (!Number.isNaN(date.getTime()))
      return { type: 'string', value: date.toISOString() };
  }
  return ovdbStreamCell(value);
}

/** The TugQL bindings of the query's own declared parameters. */
function declaredBindings(
  tree: TugQLTree,
  parameters: Readonly<Record<string, TypedValue>> | undefined,
): {
  readonly name: string;
  readonly set: boolean;
  readonly value?: unknown;
}[] {
  return (tree.parameters ?? []).flatMap((parameter) => {
    const typed = parameters?.[parameter.name];
    return typed === undefined
      ? []
      : [{ name: parameter.name, set: true, value: typed.value }];
  });
}

/**
 * Runs a saved TugQL query against the app's own Firestore database on the
 * signed-in user's Firebase session, with the DataTug context variables bound.
 */
@Injectable({ providedIn: 'root' })
export class BrowserFirestoreQueryService {
  private readonly firestore = inject(Firestore);
  private readonly contextVariables = inject(DatatugContextVariablesService);
  private readonly run = inject(BROWSER_FIRESTORE_TUGQL_RUNNER);

  async execute(
    plan: QueryDispatchPlan,
    request: QueryDispatchRequest,
  ): Promise<FederatedQueryResult> {
    const connection = plan.connection;
    if (
      plan.target.kind !== 'browser-firestore' ||
      !isBrowserFirestoreConnection(connection)
    )
      throw new QueryDispatchError('Invalid browser Firestore execution plan.');
    if (request.definition.request.queryType !== QueryType.TugQL)
      throw new QueryDispatchError(
        'A Firestore connection runs TugQL queries only.',
      );
    const projectId = this.firestore.app?.options?.projectId;
    if (connection.source !== undefined && connection.source !== projectId)
      throw new QueryDispatchError(
        `This connection reads Firebase project ${connection.source}; this app can read only its own project.`,
      );
    const parsed = parseTugQL(
      (request.definition.request as ITextQueryRequest).text,
    );
    const tree = parsed.document.tree;
    if (parsed.diagnostics.length || !tree)
      throw new QueryDispatchError(
        parsed.diagnostics[0]?.message ?? 'This TugQL query could not be read.',
      );
    const variables = await this.contextVariables.current();
    request.signal?.throwIfAborted();
    if (!variables.signedIn)
      throw new QueryDispatchError(SIGN_IN_TO_VIEW_YOUR_DATA);
    const missing = missingContextVariableReason(tree, variables);
    if (missing) throw new QueryDispatchError(missing);
    const resolved = resolveTugQL(parsed.document, {
      authorizedSchemas: [],
      relationships: [],
      pinnedImports: [],
      schemaless: true,
      bindings: declaredBindings(tree, request.parameters),
      contextVariables: variables.values as Readonly<Record<string, string>>,
    });
    if (!resolved.resolved)
      throw new QueryDispatchError(
        resolved.diagnostics[0]?.message ??
          'This TugQL query could not be resolved.',
      );
    let result: Awaited<ReturnType<typeof runFirestoreTugQL>>;
    try {
      result = await this.run(this.firestore, resolved.resolved, {
        maxFetchedRows: BROWSER_FIRESTORE_MAX_ROWS,
        maxResultRows: BROWSER_FIRESTORE_MAX_ROWS,
        ...(request.signal ? { signal: request.signal } : {}),
      });
    } catch (error) {
      request.signal?.throwIfAborted();
      const code = (error as { code?: unknown })?.code;
      if (code === 'permission-denied')
        throw new QueryDispatchError(
          'Firestore refused this read: your account cannot read this data.',
        );
      // The adapter refuses, before any read, a query Firestore cannot run as one query; the app
      // never opts in to in-memory evaluation, which would bill a read per scanned document.
      if (code === 'in_memory_evaluation')
        throw new QueryDispatchError(
          `This query cannot run as a single Firestore query (${String((error as { reason?: unknown }).reason ?? 'unsupported shape')}).`,
        );
      if (code === 'query_limit')
        throw new QueryDispatchError(
          `This query reads more than ${BROWSER_FIRESTORE_MAX_ROWS} rows; lower its LIMIT or OFFSET.`,
        );
      throw error;
    }
    request.signal?.throwIfAborted();
    const columns = result.columns.map((name) => ({ name, type: 'unknown' }));
    return {
      recordset: {
        columns,
        rows: result.rows.map((row) =>
          result.columns.map((name) =>
            firestoreCell(Object.hasOwn(row, name) ? row[name] : null),
          ),
        ),
      },
      limitations: [],
      bindingsApplied: [],
      truncated: result.rows.length >= BROWSER_FIRESTORE_MAX_ROWS,
      hasMore: false,
      provenance: {
        source: connection.title ?? connection.id ?? 'Firestore',
        queryId: request.queryId,
        mode: 'live',
        observedAt: new Date().toISOString(),
      },
    };
  }
}
