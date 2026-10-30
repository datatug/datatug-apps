import type { QueryDockTableSeed } from '../snapshot';
import { parseStrictJson } from '../strict-json';
import { QueryDockRuntimeError } from '../execution-errors';
const fail = (message: string): never => {
  throw new QueryDockRuntimeError('seed', message, 'query');
};
export function duckDbIdentifier(identifier: string): string {
  if (!identifier || identifier.includes('\0'))
    return fail('Invalid seed identifier.');
  return `"${identifier.replaceAll('"', '""')}"`;
}
/** RFC-style CSV fields; embedded CR/LF and escaped quotes are data, not delimiters. */
export function duckDbCsvRows(source: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [],
    cell = '',
    quoted = false,
    closed = false;
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (quoted) {
      if (char === '"') {
        if (source[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          quoted = false;
          closed = true;
        }
      } else cell += char;
      continue;
    }
    if (char === '"') {
      if (cell || closed) return fail('Invalid quote in CSV seed.');
      quoted = true;
    } else if (char === ',' || char === '\n' || char === '\r') {
      row.push(cell);
      cell = '';
      closed = false;
      if (char !== ',') {
        rows.push(row);
        row = [];
        if (char === '\r' && source[i + 1] === '\n') i++;
      }
    } else {
      if (closed) return fail('Unexpected content after a quoted CSV field.');
      cell += char;
    }
  }
  if (quoted) return fail('Unterminated CSV seed field.');
  if (cell || row.length || closed || source.endsWith(','))
    rows.push([...row, cell]);
  return rows;
}
export function duckDbSeedRows(
  file: QueryDockTableSeed,
  format: 'csv' | 'json',
): readonly (readonly unknown[])[] {
  if (
    !file.columns.length ||
    new Set(file.columns).size !== file.columns.length
  )
    return fail('Seed mapping requires distinct column names.');
  if (format === 'csv') {
    const rows = duckDbCsvRows(file.content);
    const header = rows.shift();
    if (
      !header ||
      header.length !== file.columns.length ||
      header.some((name, i) => name !== file.columns[i])
    )
      return fail('CSV header must match the mapped columns in order.');
    if (rows.some((row) => row.length !== file.columns.length))
      return fail('CSV row width does not match its mapping.');
    return rows;
  }
  const source = parseStrictJson(file.content);
  if (!Array.isArray(source))
    return fail('JSON seed must contain an array of row objects.');
  return source.map((row) => {
    if (
      !row ||
      typeof row !== 'object' ||
      Array.isArray(row) ||
      Object.keys(row).length !== file.columns.length ||
      file.columns.some((name) => !Object.hasOwn(row, name))
    )
      return fail('JSON seed row does not match its mapped columns.');
    return file.columns.map((name) => {
      const value = row[name];
      if (
        value !== null &&
        typeof value !== 'string' &&
        typeof value !== 'number' &&
        typeof value !== 'boolean'
      )
        return fail('JSON seed cells must be scalar values or null.');
      return value;
    });
  });
}
