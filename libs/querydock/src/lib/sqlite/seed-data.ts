import { parseStrictJson, type JsonValue } from '../strict-json';
import { QueryDockRuntimeError } from '../execution-errors';
import type { QueryDockTableSeed } from '../snapshot';
export type SeedCell = string | number | boolean | null;
const fail = (message: string): never => {
  throw new QueryDockRuntimeError('seed', message, 'engine');
};
export function parseCsv(source: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [],
    cell = '',
    quoted = false,
    closed = false,
    atStart = true;
  const finish = (): void => {
    row.push(cell);
    cell = '';
    closed = false;
    atStart = true;
  };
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
      if (!atStart) fail('Unexpected quote in CSV field.');
      quoted = true;
      atStart = false;
      continue;
    }
    if (char === ',') {
      finish();
      continue;
    }
    if (char === '\r' || char === '\n') {
      if (char === '\r' && source[i + 1] === '\n') i++;
      finish();
      rows.push(row);
      row = [];
      continue;
    }
    if (closed) fail('Unexpected text after quoted CSV field.');
    cell += char;
    atStart = false;
  }
  if (quoted) fail('Unterminated quoted CSV field.');
  if (cell !== '' || row.length || closed || (!atStart && source.length)) {
    finish();
    rows.push(row);
  }
  return rows;
}
function scalar(value: JsonValue): SeedCell {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  )
    return value;
  return fail(
    'JSON seed cells must be strings, finite numbers, booleans or null.',
  );
}
export function tableSeedRows(
  table: QueryDockTableSeed,
  format: 'json' | 'csv',
): readonly (readonly SeedCell[])[] {
  if (!table.columns.length)
    fail('Choose destination columns for the table seed.');
  if (format === 'json') {
    const data = parseStrictJson(table.content);
    if (!Array.isArray(data))
      return fail('A per-table JSON seed must contain an array of rows.');
    return data.map((row) => {
      if (Array.isArray(row)) {
        if (row.length !== table.columns.length)
          return fail('JSON row width does not match mapped columns.');
        return row.map(scalar);
      }
      if (!row || typeof row !== 'object')
        return fail('JSON rows must be objects or arrays.');
      if (
        Object.keys(row).length !== table.columns.length ||
        table.columns.some((column) => !Object.hasOwn(row, column))
      )
        return fail('JSON row keys do not match mapped columns.');
      return table.columns.map((column) => scalar(row[column]));
    });
  }
  const [header, ...rows] = parseCsv(table.content);
  if (
    !header ||
    new Set(header).size !== header.length ||
    header.length !== table.columns.length ||
    table.columns.some((column) => !header.includes(column))
  )
    return fail(
      'CSV headers must match the mapped columns without duplicates.',
    );
  const indexes = table.columns.map((column) => header.indexOf(column));
  return rows.map((row) => {
    if (row.length !== header.length)
      return fail('CSV row width does not match its header.');
    return indexes.map((index) => row[index]);
  });
}
