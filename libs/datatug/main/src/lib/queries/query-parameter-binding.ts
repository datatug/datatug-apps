import type { TypedValue } from '@sneat/datatug-semantic';

/** The message prefix a board card shows as is. */
export const MISSING_QUERY_PARAMETER = 'This query needs a value for ';

/** Replaces each `{param: id}` of a parsed query with its value; a query is never run with one unbound. */
export function bindQueryParameters<T>(
  node: T,
  values: Readonly<Record<string, string | number | boolean | null>>,
): T {
  if (Array.isArray(node))
    return node.map((item) => bindQueryParameters(item, values)) as T;
  if (!node || typeof node !== 'object') return node;
  const record = node as Record<string, unknown>;
  if (record['kind'] === 'param') {
    const name = String(record['name']);
    if (!Object.hasOwn(values, name)) throw new Error(`${MISSING_QUERY_PARAMETER}${name}.`);
    return { kind: 'literal', value: values[name] } as T;
  }
  return Object.fromEntries(
    Object.entries(record).map(([key, value]) => [key, bindQueryParameters(value, values)]),
  ) as T;
}

/** Whether a parsed query still holds a `{param: id}`. */
export function hasQueryParameter(node: unknown): boolean {
  if (Array.isArray(node)) return node.some(hasQueryParameter);
  if (!node || typeof node !== 'object') return false;
  const record = node as Record<string, unknown>;
  return record['kind'] === 'param' || Object.values(record).some(hasQueryParameter);
}

/**
 * Scalars for {@link bindQueryParameters}. A query compares types strictly, and integers and decimals travel as
 * strings: left as strings they would match nothing, or everything.
 */
export function boundParameterValues(
  parameters: Readonly<Record<string, TypedValue>>,
): Record<string, string | number | boolean | null> {
  return Object.fromEntries(
    Object.entries(parameters).map(([id, parameter]) => {
      const { type, value } = parameter as { type: string; value: unknown };
      if (type !== 'integer' && type !== 'decimal')
        return [id, value as string | number | boolean | null];
      const number = Number(value);
      if (type === 'integer' ? !Number.isSafeInteger(number) : !Number.isFinite(number))
        throw new Error(`${id} cannot be compared as a number: ${String(value)}.`);
      return [id, number];
    }),
  );
}
