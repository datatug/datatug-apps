import type { ChallengeAllowedOperation } from './challenge-contract';
import type { ChallengeErrorInfo } from './challenge-errors';
import type { ChallengeEngineDiagnostics, ChallengeQueryResult } from './challenge-sqlite-engine';

/**
 * The only inputs a worker accepts: fixture bytes already bounded and verified by
 * the main thread, one SQL string, and the closed read/write capability derived
 * from the validated manifest. There is no URL, header, credential or
 * connection field anywhere in this protocol.
 */
export type ChallengeWorkerRequest =
  | {
      readonly generation: number;
      readonly op: 'open';
      readonly allowedOperation: ChallengeAllowedOperation;
      readonly fixture: Uint8Array;
    }
  | { readonly generation: number; readonly op: 'exec'; readonly sql: string }
  | {
      readonly generation: number;
      readonly op: 'reset';
      readonly allowedOperation: ChallengeAllowedOperation;
      readonly fixture: Uint8Array;
    }
  | { readonly generation: number; readonly op: 'close' };

export interface ChallengeWorkerReply {
  readonly generation: number;
  readonly ok: boolean;
  readonly result?: ChallengeEngineDiagnostics | ChallengeQueryResult | { readonly closed: true };
  readonly error?: ChallengeErrorInfo;
  /** Present on every reply, including failures, so the memory cap is observable. */
  readonly memoryBytes?: number;
}

function isAllowedOperation(value: unknown): value is ChallengeAllowedOperation {
  return value === 'read' || value === 'write';
}

export function isChallengeWorkerRequest(value: unknown): value is ChallengeWorkerRequest {
  if (typeof value !== 'object' || value === null) return false;
  const request = value as { readonly generation?: unknown; readonly op?: unknown };
  if (typeof request.generation !== 'number' || !Number.isSafeInteger(request.generation)) return false;
  switch (request.op) {
    case 'open':
    case 'reset':
      return (
        (request as { readonly fixture?: unknown }).fixture instanceof Uint8Array &&
        isAllowedOperation((request as { readonly allowedOperation?: unknown }).allowedOperation)
      );
    case 'exec':
      return typeof (request as { readonly sql?: unknown }).sql === 'string';
    case 'close':
      return true;
    default:
      return false;
  }
}
