import type { QueryDockSeed, QueryDockTableSeed } from '../snapshot';
import { SEED_MAX_BYTES } from '../snapshot';
import { parseStrictJson, type JsonValue } from '../strict-json';
import { parseCsv } from '../sqlite/seed-data';
const encoder = new TextEncoder();
function columns(rows: JsonValue): string[] {
  if (!Array.isArray(rows))
    throw new Error('A table JSON seed must be an array of rows.');
  const first = rows[0];
  return first && typeof first === 'object' && !Array.isArray(first)
    ? Object.keys(first)
    : [];
}
/** Retains the exact source substring for each keyed table; parsing never normalizes file contents. */
function objectSlices(source: string): { name: string; content: string }[] {
  const result: { name: string; content: string }[] = [];
  let i = source.indexOf('{') + 1;
  const space = () => {
    while (/\s/u.test(source[i] ?? 'x')) i++;
  };
  const quoted = () => {
    const start = i++;
    while (i < source.length) {
      if (source[i] === '\\') i += 2;
      else if (source[i++] === '"') break;
    }
    return source.slice(start, i);
  };
  for (;;) {
    space();
    if (source[i] === '}') break;
    const name = JSON.parse(quoted()) as string;
    space();
    i++; // colon, already validated by parseStrictJson
    const start = i;
    let depth = 0;
    while (i < source.length) {
      const char = source[i];
      if (char === '"') {
        quoted();
        continue;
      }
      if (char === '[' || char === '{') depth++;
      if ((char === ',' || char === '}') && depth === 0) break;
      if (char === ']' || char === '}') depth--;
      i++;
    }
    result.push({ name, content: source.slice(start, i) });
    if (source[i] === '}') break;
    i++;
  }
  return result;
}
export function importSeedFile(
  format: QueryDockSeed['format'],
  content: string,
  fileName: string,
  tableName: string,
): QueryDockSeed {
  if (encoder.encode(content).length > SEED_MAX_BYTES)
    throw new Error('Seed exceeds 384 KiB UTF-8.');
  if (format === 'sql') return { format, sql: content };
  if (format === 'csv') {
    const header = parseCsv(content)[0] ?? [];
    return {
      format,
      tables: [{ table: tableName, fileName, content, columns: header }],
    };
  }
  const value = parseStrictJson(content);
  let tables: QueryDockTableSeed[];
  if (Array.isArray(value))
    tables = [{ table: tableName, fileName, content, columns: columns(value) }];
  else if (value && typeof value === 'object')
    tables = objectSlices(content).map(({ name, content: raw }) => ({
      table: name,
      fileName: `${name}.json`,
      content: raw,
      columns: columns(value[name]),
    }));
  else
    throw new Error(
      'JSON seed must be an array of rows or an object keyed by table name.',
    );
  return { format, tables };
}
