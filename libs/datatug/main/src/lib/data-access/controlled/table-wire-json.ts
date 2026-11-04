/** Closed table profile JSON reader: duplicate/case-folded keys, invalid Unicode,
 * trailing input and bounds refuse. Number tokens are never converted to JS numbers. */
export interface TableJson {
  readonly raw: string;
  readonly value:
    | string
    | boolean
    | null
    | TableNumber
    | readonly TableJson[]
    | Readonly<Record<string, TableJson>>;
}
export class TableNumber {
  constructor(readonly token: string) {}
}
export function parseTableJson(source: string): TableJson {
  let at = 0,
    nodes = 0;
  const fail = (): never => {
    throw new Error('Unsupported table wire response.');
  };
  const white = () => {
    while (/[\x20\t\r\n]/.test(source[at] ?? '!')) at++;
  };
  function string(): string {
    const start = at++;
    let escaped = false;
    for (; at < source.length; at++) {
      const char = source[at];
      if (!escaped && char === '"') {
        at++;
        const value: unknown = JSON.parse(source.slice(start, at));
        if (typeof value !== 'string') return fail();
        for (const point of value) {
          const code = point.codePointAt(0);
          if (code === undefined || (code >= 0xd800 && code <= 0xdfff))
            return fail();
        }
        return value;
      }
      if (!escaped && char === '\\') {
        escaped = true;
        continue;
      }
      if (char.charCodeAt(0) < 32) return fail();
      escaped = false;
    }
    return fail();
  }
  function read(depth: number): TableJson {
    if (depth > 32 || ++nodes > 20000) return fail();
    white();
    const start = at;
    let value: TableJson['value'];
    const char = source[at];
    if (char === '"') value = string();
    else if (char === '[') {
      at++;
      const items: TableJson[] = [];
      white();
      if (source[at] !== ']')
        for (;;) {
          items.push(read(depth + 1));
          white();
          if (source[at] !== ',') break;
          at++;
        }
      if (source[at++] !== ']') return fail();
      value = items;
    } else if (char === '{') {
      at++;
      const items: Record<string, TableJson> = Object.create(null);
      const seen = new Set<string>();
      white();
      if (source[at] !== '}')
        for (;;) {
          white();
          if (source[at] !== '"') return fail();
          const key = string(),
            folded = key.toLowerCase();
          if (seen.has(folded)) return fail();
          seen.add(folded);
          white();
          if (source[at++] !== ':') return fail();
          items[key] = read(depth + 1);
          white();
          if (source[at] !== ',') break;
          at++;
        }
      if (source[at++] !== '}') return fail();
      value = items;
    } else {
      const match =
        /^(?:null|true|false|-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?)/.exec(
          source.slice(at),
        );
      if (!match) return fail();
      at += match[0].length;
      value =
        match[0] === 'null'
          ? null
          : match[0] === 'true'
            ? true
            : match[0] === 'false'
              ? false
              : new TableNumber(match[0]);
    }
    return { raw: source.slice(start, at), value };
  }
  const result = read(0);
  white();
  if (at !== source.length) return fail();
  return result;
}
/** Exactly Go json.Compact's relevant behavior: remove whitespace outside strings, retain original lexical bytes. */
export function compactTableJson(source: string): string {
  let string = false,
    escaped = false,
    result = '';
  for (const char of source) {
    if (string) {
      result += char;
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') string = false;
    } else if (char === '"') {
      string = true;
      result += char;
    } else if (!/[\x20\t\r\n]/.test(char)) result += char;
  }
  return result;
}
export function wireObject(
  node: TableJson,
  keys: readonly string[],
): Readonly<Record<string, TableJson>> {
  const value = node.value;
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    value instanceof TableNumber ||
    Object.keys(value).length !== keys.length ||
    !keys.every((key) => Object.hasOwn(value, key))
  )
    throw new Error('Unsupported table wire fields.');
  return value as Readonly<Record<string, TableJson>>;
}
export function wireString(node: TableJson): string {
  if (typeof node.value !== 'string')
    throw new Error('Unsupported table wire string.');
  return node.value;
}
export function wireUInt(node: TableJson, max: number): number {
  if (
    !(node.value instanceof TableNumber) ||
    !/^(?:0|[1-9][0-9]*)$/.test(node.value.token)
  )
    throw new Error('Unsupported table wire integer.');
  const value = Number(node.value.token);
  if (!Number.isSafeInteger(value) || value > max)
    throw new Error('Unsupported table wire integer.');
  return value;
}
export function goJsonString(value: string): string {
  return JSON.stringify(value).replace(
    /[<>&\u2028\u2029]/g,
    (char) => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'),
  );
}
