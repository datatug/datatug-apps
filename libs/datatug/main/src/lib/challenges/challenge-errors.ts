/** Every runtime refusal is reported with one of these stable codes. */
export type ChallengeErrorCode =
  | 'fixture_bytes'
  | 'fixture_hash'
  | 'sql_bytes'
  | 'sql_multiple'
  | 'sql_forbidden'
  | 'sql_error'
  | 'result_rows'
  | 'result_columns'
  | 'result_bytes'
  | 'result_value'
  | 'memory'
  | 'not_open'
  | 'deadline'
  | 'submission_deadline'
  | 'cancelled'
  | 'disposed'
  | 'busy'
  | 'worker'
  | 'engine'
  | 'not_a_database';

/** A bounded, serializable error for worker replies and UI feedback. */
export interface ChallengeErrorInfo {
  readonly code: ChallengeErrorCode;
  readonly message: string;
  readonly recoverable: boolean;
}

const MAX_MESSAGE_LENGTH = 500;

export function boundChallengeMessage(message: string): string {
  return message.length <= MAX_MESSAGE_LENGTH ? message : `${message.slice(0, MAX_MESSAGE_LENGTH - 1)}…`;
}

/**
 * A runtime error a learner can recover from by retrying, resetting or opening a
 * new attempt. Worker errors are re-created on the main thread with the same
 * code, so callers never depend on a worker-local error class.
 */
export class ChallengeRuntimeError extends Error {
  public readonly code: ChallengeErrorCode;
  public readonly recoverable: boolean;

  public constructor(code: ChallengeErrorCode, message: string, options?: ErrorOptions) {
    super(boundChallengeMessage(message), options);
    this.name = 'ChallengeRuntimeError';
    this.code = code;
    this.recoverable = true;
  }

  public toInfo(): ChallengeErrorInfo {
    return { code: this.code, message: this.message, recoverable: this.recoverable };
  }
}

export function challengeErrorInfo(error: unknown, fallback: ChallengeErrorCode = 'engine'): ChallengeErrorInfo {
  if (error instanceof ChallengeRuntimeError) return error.toInfo();
  const code = (error as { readonly code?: unknown } | null)?.code;
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : 'The challenge runtime failed.';
  return {
    code: typeof code === 'string' ? code as ChallengeErrorCode : fallback,
    message: boundChallengeMessage(message),
    recoverable: true,
  };
}

export function challengeErrorFromInfo(info: ChallengeErrorInfo): ChallengeRuntimeError {
  return new ChallengeRuntimeError(info.code, info.message);
}
