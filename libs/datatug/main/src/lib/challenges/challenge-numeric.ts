import type { TypedValue } from '@sneat/datatug-semantic';
import { CANONICAL_DECIMAL } from './challenge-strict-json';

/**
 * Exact decimal/rational arithmetic for declared numeric tolerance. Values are
 * never coerced through `number`: integers and decimals are parsed from their
 * canonical strings, and a JSON `number` is decomposed into the exact rational
 * value of its IEEE-754 double (the same value Go's `big.Rat.SetFloat64`
 * produces). An explicit tolerance of "0" is a declared tolerance, not an
 * omitted one.
 */
export interface ChallengeRational {
  readonly numerator: bigint;
  readonly denominator: bigint;
}

export function parseChallengeTolerance(value: string): {
  readonly tolerance?: ChallengeRational;
  readonly error?: string;
} {
  if (value === '') return {};
  if (value.length > 32) {
    return { error: 'numeric tolerance is too long' };
  }
  if (!CANONICAL_DECIMAL.test(value)) {
    return {
      error: 'numeric tolerance must be a canonical non-negative decimal',
    };
  }
  const tolerance = parseCanonicalDecimal(value);
  if (tolerance === undefined || tolerance.numerator < 0n) {
    return {
      error: 'numeric tolerance must be a canonical non-negative decimal',
    };
  }
  // An explicit "0" (or "-0") is returned as a non-undefined tolerance.
  return { tolerance };
}

export function parseCanonicalDecimal(
  value: string,
): ChallengeRational | undefined {
  if (!CANONICAL_DECIMAL.test(value)) return undefined;
  const negative = value.startsWith('-');
  const body = negative ? value.slice(1) : value;
  const dot = body.indexOf('.');
  const whole = dot === -1 ? body : body.slice(0, dot);
  const fraction = dot === -1 ? '' : body.slice(dot + 1);
  let numerator = BigInt(`${whole}${fraction}`);
  if (negative) numerator = -numerator;
  const denominator = 10n ** BigInt(fraction.length);
  return reduceRational({ numerator, denominator });
}

export function rationalFromFloat64(
  value: number,
): ChallengeRational | undefined {
  if (!Number.isFinite(value)) return undefined;
  if (value === 0) return { numerator: 0n, denominator: 1n };
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, value);
  const bits = view.getBigUint64(0);
  const negative = (bits >> 63n) === 1n;
  const exponentBits = Number((bits >> 52n) & 0x7ffn);
  const fraction = bits & 0xfffffffffffffn;
  let mantissa: bigint;
  let exponent: number;
  if (exponentBits === 0) {
    mantissa = fraction;
    exponent = 1 - 1023 - 52;
  } else {
    mantissa = fraction | (1n << 52n);
    exponent = exponentBits - 1023 - 52;
  }
  if (mantissa === 0n) return { numerator: 0n, denominator: 1n };
  let numerator = negative ? -mantissa : mantissa;
  let denominator = 1n;
  if (exponent >= 0) numerator <<= BigInt(exponent);
  else denominator <<= BigInt(-exponent);
  return reduceRational({ numerator, denominator });
}

export function rationalFromTypedValue(
  value: TypedValue,
): ChallengeRational | undefined {
  switch (value.type) {
    case 'integer':
    case 'decimal':
      return parseCanonicalDecimal(value.value);
    case 'number':
      return rationalFromFloat64(value.value);
    default:
      return undefined;
  }
}

export function compareRationals(
  left: ChallengeRational,
  right: ChallengeRational,
): number {
  const difference =
    left.numerator * right.denominator - right.numerator * left.denominator;
  return difference < 0n ? -1 : difference > 0n ? 1 : 0;
}

export function absoluteDifference(
  left: ChallengeRational,
  right: ChallengeRational,
): ChallengeRational {
  const numerator =
    left.numerator * right.denominator - right.numerator * left.denominator;
  return reduceRational({
    numerator: numerator < 0n ? -numerator : numerator,
    denominator: left.denominator * right.denominator,
  });
}

export function rationalLessThanOrEqual(
  left: ChallengeRational,
  right: ChallengeRational,
): boolean {
  return compareRationals(left, right) <= 0;
}

function reduceRational(value: ChallengeRational): ChallengeRational {
  if (value.numerator === 0n) return { numerator: 0n, denominator: 1n };
  const divisor = greatestCommonDivisor(
    value.numerator < 0n ? -value.numerator : value.numerator,
    value.denominator,
  );
  return {
    numerator: value.numerator / divisor,
    denominator: value.denominator / divisor,
  };
}

function greatestCommonDivisor(left: bigint, right: bigint): bigint {
  let a = left;
  let b = right;
  while (b !== 0n) {
    const next = a % b;
    a = b;
    b = next;
  }
  return a === 0n ? 1n : a;
}
