/**
 * Stable refusal codes and the structured issue shape shared by the pure
 * walkthrough declaration contract.
 *
 * The list mirrors `datatug-core/pkg/walkthrough/errors.go`; both languages are
 * asserted against the same raw-byte conformance corpus.
 */
export const WalkthroughIssueCode = Object.freeze({
  tooLarge: 'too_large',
  invalidUtf8: 'invalid_utf8',
  invalidJson: 'invalid_json',
  duplicateKey: 'duplicate_key',
  trailingData: 'trailing_data',
  notObject: 'not_object',
  missingField: 'missing_field',
  unknownField: 'unknown_field',
  invalidType: 'invalid_type',
  invalidValue: 'invalid_value',
  tooLong: 'too_long',
  tooMany: 'too_many',
  duplicateId: 'duplicate_id',
  invalidReference: 'invalid_reference',
  missingDefault: 'missing_default',
  unknownCapture: 'unknown_capture',
  captureNotEarlier: 'capture_not_earlier',
  captureNotAllowed: 'capture_not_allowed',
  missingExploreEntry: 'missing_explore_entry',
  invalidEntryTarget: 'invalid_entry_target',
  invalidPath: 'invalid_path',
  missingContext: 'missing_context',
  notAdmitted: 'not_admitted',
  mismatch: 'mismatch',
  pinMismatch: 'pin_mismatch',
  digestMismatch: 'digest_mismatch',
  byteCountMismatch: 'byte_count_mismatch',
  inconsistentSummary: 'inconsistent_summary',
  ineligible: 'ineligible',
} as const);

export type WalkthroughIssueCode =
  (typeof WalkthroughIssueCode)[keyof typeof WalkthroughIssueCode];

export interface WalkthroughIssue {
  readonly code: WalkthroughIssueCode;
  /** JSON Pointer into the input; `''` is the root. */
  readonly path: string;
  readonly message: string;
}

/** One recoverable declaration refusal. */
export class WalkthroughContractError extends Error {
  readonly issue: WalkthroughIssue;

  constructor(code: WalkthroughIssueCode, path: string, message: string) {
    super(`walkthrough: ${code} at ${path}: ${message}`);
    this.name = 'WalkthroughContractError';
    this.issue = { code, path, message };
  }
}

export function refuseWalkthrough(
  code: WalkthroughIssueCode,
  path: string,
  message: string,
): never {
  throw new WalkthroughContractError(code, path, message);
}
