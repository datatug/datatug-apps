import type {
  WalkthroughActivityProject,
  WalkthroughActivityScalar,
} from '@datatug/product-profiles/tab-runtime';
import type { IProjectRef } from '../core/project-context';

/**
 * The bounded, lossless projections the generic product owners use before
 * publishing an ordinary activity fact. This module is deliberately pure: no
 * Angular injector, DOM, storage, network or logging, and no walkthrough
 * dependency. It never widens the accepted channel contract; it only refuses
 * values that contract cannot carry safely.
 */

/** Longer text is refused instead of truncated: a half value is not the value the person saw. */
export const MAX_ACTIVITY_SCALAR_TEXT = 4096;

/** The retained tab-state capture limit for one record's key/row. */
export const MAX_ACTIVITY_RECORD_CELLS = 64;

const NUMBER_LEXEME = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?$/;

/**
 * Copies the full project identity the owners already hold. All five fields
 * are preserved and a missing optional field stays missing: never inferred,
 * never defaulted, never replaced by an address-only or ambient project.
 */
export function activityProjectFromRef(
  ref: IProjectRef | undefined,
): WalkthroughActivityProject | undefined {
  if (!ref || typeof ref.storeId !== 'string' || typeof ref.projectId !== 'string')
    return undefined;
  if (!ref.storeId || !ref.projectId) return undefined;
  return {
    storeId: ref.storeId,
    projectId: ref.projectId,
    ...(typeof ref.spaceID === 'string' && ref.spaceID
      ? { spaceID: ref.spaceID }
      : {}),
    ...(ref.projectApi === 'cloud' || ref.projectApi === 'local'
      ? { projectApi: ref.projectApi }
      : {}),
    ...(typeof ref.branch === 'string' && ref.branch
      ? { branch: ref.branch }
      : {}),
  };
}

/**
 * A number scalar keeps the native lexeme. The caller that already validated a
 * native editor value passes that exact text; a caller whose owner only has a
 * JS number (where the native code itself already used `Number`) passes its
 * shortest round-tripping form. The lexeme is never converted to a JS number:
 * a canonical native decimal of any length stays lossless. NaN, Infinity and
 * non-number forms are refused.
 */
export function activityNumberScalar(
  lexeme: string,
): WalkthroughActivityScalar | undefined {
  if (lexeme.length > MAX_ACTIVITY_SCALAR_TEXT) return undefined;
  if (!NUMBER_LEXEME.test(lexeme)) return undefined;
  return { kind: 'number', lexeme };
}

/** A well-formed surrogate pair, or any non-surrogate character. */
const WELL_FORMED_TEXT =
  /^(?:[\uD800-\uDBFF][\uDC00-\uDFFF]|[^\uD800-\uDFFF])*$/u;

export function activityStringScalar(
  value: string,
  maxLength: number = MAX_ACTIVITY_SCALAR_TEXT,
): WalkthroughActivityScalar | undefined {
  // The accepted capture limit is in Unicode code points, not UTF-16 units, and
  // an unpaired surrogate is not text a person saw. Never truncate.
  if (!WELL_FORMED_TEXT.test(value)) return undefined;
  if (Array.from(value).length > maxLength) return undefined;
  return { kind: 'string', value };
}

/**
 * Projects one native value to an accepted scalar. Object/array/binary/date
 * values are refused rather than stringified, so a record cell is never a
 * lossy display copy. `undefined` means "not supplied" and is refused; only an
 * explicit `null` becomes the null scalar.
 */
export function activityScalarFromTypedValue(
  value: unknown,
  maxTextLength: number = MAX_ACTIVITY_SCALAR_TEXT,
): WalkthroughActivityScalar | undefined {
  if (value === null) return { kind: 'null' };
  switch (typeof value) {
    case 'boolean':
      return { kind: 'boolean', value };
    case 'number':
      return Number.isFinite(value)
        ? activityNumberScalar(Object.is(value, -0) ? '-0' : String(value))
        : undefined;
    case 'string':
      return activityStringScalar(value, maxTextLength);
    default:
      return undefined;
  }
}

export interface BoundedActivityRecordOptions {
  readonly maxCells?: number;
  /**
   * Native numeric values whose lexeme the owner still holds (a typed editor
   * string) are projected from that lexeme instead of `String(Number(...))`.
   */
  readonly lexemeFor?: (
    field: string,
    value: number,
  ) => string | undefined;
  readonly maxTextLength?: number;
}

/**
 * Projects an own-property record (field → native value) within the retained
 * capture limits. An unsupported cell, an over-long text or more than
 * {@link MAX_ACTIVITY_RECORD_CELLS} cells rejects the whole record: the caller
 * sees `undefined` and publishes no partial row. `Object.defineProperty` keeps
 * a legitimate own `__proto__` column a data cell.
 */
export function boundedActivityRecord(
  entries: Iterable<readonly [string, unknown]>,
  options: BoundedActivityRecordOptions = {},
): Readonly<Record<string, WalkthroughActivityScalar>> | undefined {
  const maxCells = options.maxCells ?? MAX_ACTIVITY_RECORD_CELLS;
  const maxTextLength = options.maxTextLength ?? MAX_ACTIVITY_SCALAR_TEXT;
  const out: Record<string, WalkthroughActivityScalar> = {};
  let cells = 0;
  for (const [field, value] of entries) {
    if (cells >= maxCells) return undefined;
    const scalar =
      typeof value === 'number' && options.lexemeFor
        ? activityNumberScalar(options.lexemeFor(field, value) ?? '')
        : activityScalarFromTypedValue(value, maxTextLength);
    if (!scalar) return undefined;
    Object.defineProperty(out, field, {
      value: scalar,
      enumerable: true,
      configurable: true,
      writable: true,
    });
    cells += 1;
  }
  return out;
}
