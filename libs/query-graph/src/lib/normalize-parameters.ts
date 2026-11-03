import { QueryGraphInputError } from './types';

/** Parser-only: no values, execution binder or parameter validation is involved. */
export function normalizeGraphParameters(
  source: string,
  dialect: 'sqlite' | 'postgresql',
): string {
  const result = source.split('');
  let offset = 0;
  while (offset < source.length) {
    if (source.startsWith('--', offset)) {
      const end = source.indexOf('\n', offset + 2);
      offset = end < 0 ? source.length : end + 1;
      continue;
    }
    if (source.startsWith('/*', offset)) {
      let depth = 1;
      offset += 2;
      while (offset < source.length && depth) {
        if (dialect === 'postgresql' && source.startsWith('/*', offset)) {
          depth++;
          offset += 2;
        } else if (source.startsWith('*/', offset)) {
          depth--;
          offset += 2;
        } else offset++;
      }
      if (depth) throw new QueryGraphInputError('invalid-source');
      continue;
    }
    const char = source[offset];
    if (
      char === "'" ||
      char === '"' ||
      (dialect === 'sqlite' && (char === '`' || char === '['))
    ) {
      const close = char === '[' ? ']' : char;
      // Only E-prefixed PostgreSQL strings use backslash escaping. Applying
      // it to ordinary strings would hide real placeholders after a quote.
      const escaped =
        dialect === 'postgresql' &&
        char === "'" &&
        /[eE]/.test(source[offset - 1] ?? '') &&
        !/[\p{L}\p{N}_$]/u.test(source[offset - 2] ?? '');
      offset++;
      let closed = false;
      while (offset < source.length) {
        if (source[offset] === close) {
          if (char !== '[' && source[offset + 1] === close) {
            offset += 2;
            continue;
          }
          offset++;
          closed = true;
          break;
        }
        if (escaped && source[offset] === '\\') offset += 2;
        else offset++;
      }
      if (!closed) throw new QueryGraphInputError('invalid-source');
      continue;
    }
    if (
      dialect === 'postgresql' &&
      char === '$' &&
      !/[\p{L}\p{N}_$]/u.test(source[offset - 1] ?? '')
    ) {
      const delimiter = /^(?:\$\$|\$[A-Za-z_][A-Za-z0-9_]*\$)/.exec(
        source.slice(offset),
      )?.[0];
      if (delimiter) {
        const end = source.indexOf(delimiter, offset + delimiter.length);
        if (end < 0) throw new QueryGraphInputError('invalid-source');
        offset = end + delimiter.length;
        continue;
      }
    }
    if (source.startsWith('::', offset)) {
      offset += 2;
      continue;
    }
    if (
      '@:$'.includes(char) &&
      !/[\p{L}\p{N}_$@]/u.test(source[offset - 1] ?? '')
    ) {
      const name = /^[A-Za-z_][A-Za-z0-9_]*/.exec(
        source.slice(offset + 1),
      )?.[0];
      if (name) {
        // Equal-width ASCII replacement preserves UTF-16 and UTF-8 locations,
        // including when Unicode precedes a repeated/unbound placeholder.
        const end = offset + name.length + 1;
        result[offset] = '0';
        for (let i = offset + 1; i < end; i++) result[i] = ' ';
        offset = end;
        continue;
      }
    }
    offset++;
  }
  return result.join('');
}
