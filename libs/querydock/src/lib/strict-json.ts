/** JSON data only, never class instances, accessors, undefined or toJSON hooks. */
export type JsonValue =
  null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}
export function assertUnicode(value: string): void {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(++i);
      if (!(next >= 0xdc00 && next <= 0xdfff))
        throw new SnapshotError('Lone Unicode surrogate');
    } else if (code >= 0xdc00 && code <= 0xdfff)
      throw new SnapshotError('Lone Unicode surrogate');
  }
}
/** Duplicate detection must happen before JSON.parse can discard a key. */
export function parseStrictJson(source: string, maxDepth = 64): JsonValue {
  assertUnicode(source);
  let offset = 0;
  const fail = (): never => {
    throw new SnapshotError(`Invalid JSON at offset ${offset}`);
  };
  const whitespace = (): void => {
    while (/[\x20\t\r\n]/.test(source[offset] ?? '\uffff')) offset++;
  };
  const string = (): string => {
    const start = offset++;
    while (offset < source.length) {
      const char = source[offset++];
      if (char === '"') {
        let result: string;
        try {
          result = JSON.parse(source.slice(start, offset)) as string;
        } catch {
          return fail();
        }
        assertUnicode(result);
        return result;
      }
      if (char === '\\') offset++;
    }
    return fail();
  };
  const value = (depth: number): JsonValue => {
    if (depth > maxDepth)
      throw new SnapshotError('JSON nesting limit exceeded');
    whitespace();
    const char = source[offset];
    if (char === '"') return string();
    if (char === '{') {
      offset++;
      whitespace();
      const result: Record<string, JsonValue> = Object.create(null) as Record<
        string,
        JsonValue
      >;
      if (source[offset] === '}') {
        offset++;
        return result;
      }
      for (;;) {
        whitespace();
        if (source[offset] !== '"') return fail();
        const key = string();
        whitespace();
        if (Object.hasOwn(result, key))
          throw new SnapshotError(`Duplicate JSON key: ${key}`);
        if (source[offset++] !== ':') return fail();
        result[key] = value(depth + 1);
        whitespace();
        const end = source[offset++];
        if (end === '}') return result;
        if (end !== ',') return fail();
      }
    }
    if (char === '[') {
      offset++;
      whitespace();
      const result: JsonValue[] = [];
      if (source[offset] === ']') {
        offset++;
        return result;
      }
      for (;;) {
        result.push(value(depth + 1));
        whitespace();
        const end = source[offset++];
        if (end === ']') return result;
        if (end !== ',') return fail();
      }
    }
    for (const [token, literal] of [
      ['true', true],
      ['false', false],
      ['null', null],
    ] as const) {
      if (source.startsWith(token, offset)) {
        offset += token.length;
        return literal;
      }
    }
    const match = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/.exec(
      source.slice(offset),
    );
    if (!match) return fail();
    offset += match[0].length;
    const number = Number(match[0]);
    if (!Number.isFinite(number))
      throw new SnapshotError('Non-finite JSON number');
    return Object.is(number, -0) ? 0 : number;
  };
  const result = value(0);
  whitespace();
  if (offset !== source.length) fail();
  return result;
}

/** RFC 8785: UTF-16 key order and ECMAScript number/string serialization. */
export function canonicalizeJson(value: JsonValue): string {
  if (value === null || typeof value === 'boolean')
    return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value))
      throw new SnapshotError('Non-finite JSON number');
    return JSON.stringify(value);
  }
  if (typeof value === 'string') {
    assertUnicode(value);
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalizeJson).join(',')}]`;
  return `{${Object.keys(value)
    .sort()
    .map((key) => {
      assertUnicode(key);
      return `${JSON.stringify(key)}:${canonicalizeJson(value[key])}`;
    })
    .join(',')}}`;
}
