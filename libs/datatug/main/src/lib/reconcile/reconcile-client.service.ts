import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { buildAgentUrl } from '../services/repo/agent-url';
import type {
  ReconcileRequest,
  ReconcileResponse,
  ReconcileResult,
  RecordDiscrepancy,
} from './reconcile.models';

/** The agent route (REQ:agent-endpoint): `POST /datatug/reconcile`. */
export const RECONCILE_AGENT_PATH = '/reconcile';

/** The project and agent a reconciliation runs against: the local agent of an agent-served project. */
export interface ReconcileAgentContext {
  readonly agentStoreId: string;
  readonly project: string;
  readonly securityContextId: string;
}

const list = <T>(value: readonly T[] | null | undefined): readonly T[] =>
  Array.isArray(value) ? value : [];

function normalizeRecord(record: RecordDiscrepancy): RecordDiscrepancy {
  return {
    ...record,
    ...(record.key ? { key: list(record.key) } : {}),
    present: list(record.present),
    fields: list(record.fields).map((field) => ({
      ...field,
      groups: list(field.groups).map((group) => ({
        ...group,
        instances: list(group.instances),
      })),
    })),
  };
}

/**
 * Go encodes an empty slice as `null` when it was never allocated; every list of the
 * result is made a list here, so no template has to guard against `null`.
 */
export function normalizeReconcileResult(
  result: ReconcileResult,
): ReconcileResult {
  return {
    ...result,
    key: list(result.key),
    instances: list(result.instances),
    columns: list(result.columns),
    unexpected: list(result.unexpected).map(normalizeRecord),
    expected: list(result.expected).map(normalizeRecord),
    inconclusive: list(result.inconclusive).map(normalizeRecord),
    caveats: list(result.caveats),
    truncated: !!result.truncated,
  };
}

export function normalizeReconcileResponse(
  response: ReconcileResponse,
): ReconcileResponse {
  if (!response || typeof response !== 'object' || !response.result)
    throw new Error('The agent returned no reconciliation result.');
  return {
    result: normalizeReconcileResult(response.result),
    receipts: response.receipts ?? {},
  };
}

/** Words for a failed reconcile call; never a URL or a raw error. */
export function reconcileErrorMessage(error: unknown): string {
  if (error instanceof HttpErrorResponse) {
    switch (error.status) {
      case 0:
        return 'Could not reach this project agent. Check that it is running and retry.';
      case 401:
        return 'Sign in to reconcile this project.';
      case 403:
        return 'This security context cannot run Reconcile in this project.';
      case 404:
      case 405:
      case 501:
        return 'This agent does not provide Reconcile yet. Update the DataTug CLI and restart `datatug serve`.';
      default: {
        const body = error.error as
          { error?: { message?: unknown }; message?: unknown } | undefined;
        const message = body?.error?.message ?? body?.message;
        return typeof message === 'string' && message
          ? message
          : 'The agent could not run this reconciliation.';
      }
    }
  }
  return error instanceof Error && error.message
    ? error.message
    : 'The agent could not run this reconciliation.';
}

/** Client for the local agent's Reconcile endpoint. Reconcile is read-only: it never writes to an instance. */
@Injectable({ providedIn: 'root' })
export class ReconcileClientService {
  private readonly http = inject(HttpClient);

  reconcile(
    context: ReconcileAgentContext,
    request: Omit<
      ReconcileRequest,
      'securityContextId' | 'project' | 'storeId'
    >,
  ): Observable<ReconcileResponse> {
    const body: ReconcileRequest = {
      securityContextId: context.securityContextId,
      project: context.project,
      storeId: context.agentStoreId,
      ...request,
    };
    return this.http
      .post<ReconcileResponse>(
        buildAgentUrl(context.agentStoreId, RECONCILE_AGENT_PATH),
        body,
      )
      .pipe(map(normalizeReconcileResponse));
  }
}
