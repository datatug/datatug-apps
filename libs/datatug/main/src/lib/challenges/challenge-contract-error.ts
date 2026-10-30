/**
 * Stable refusal codes for a published challenge definition. They mirror
 * `datatug-core/pkg/challenge/errors.go`; `definition_pin_mismatch` and
 * `asset_unavailable` are browser-only recoverable failures raised by the
 * project-asset loader (Core never loads assets itself).
 */
export type ChallengeContractErrorCode =
  | 'invalid_manifest'
  | 'unsupported_schema'
  | 'unsupported_grading_version'
  | 'unsupported_dialect'
  | 'unsupported_engine'
  | 'fixture_missing'
  | 'fixture_unknown'
  | 'fixture_bytes'
  | 'fixture_hash'
  | 'invalid_answer'
  | 'definition_pin_mismatch'
  | 'definition_bytes_mismatch'
  | 'asset_unavailable';

/**
 * A refused definition. Every refusal is recoverable: reloading a supported
 * revision or its original pinned bytes resolves it, and no completion can be
 * derived from a refused definition.
 */
export class ChallengeContractError extends Error {
  public readonly code: ChallengeContractErrorCode;
  public readonly field: string;
  public readonly recoverable = true;

  public constructor(
    code: ChallengeContractErrorCode,
    field: string,
    message: string,
  ) {
    super(
      field
        ? `challenge: ${code}: ${field}: ${message}`
        : `challenge: ${code}: ${message}`,
    );
    this.name = 'ChallengeContractError';
    this.code = code;
    this.field = field;
  }

  public toInfo(): {
    readonly code: ChallengeContractErrorCode;
    readonly message: string;
    readonly recoverable: true;
  } {
    return { code: this.code, message: this.message, recoverable: true };
  }
}

export function refuseChallenge(
  code: ChallengeContractErrorCode,
  field: string,
  message: string,
): never {
  throw new ChallengeContractError(code, field, message);
}

export function isChallengeContractError(
  value: unknown,
): value is ChallengeContractError {
  return value instanceof ChallengeContractError;
}
