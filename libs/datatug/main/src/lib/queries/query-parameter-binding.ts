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
