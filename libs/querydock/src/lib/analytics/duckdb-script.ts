import type { ScriptTokens } from '@duckdb/duckdb-wasm';
import type { QueryDockBoundQuery } from '../parameters';
import { QueryDockRuntimeError } from '../execution-errors';

const encoder = new TextEncoder(),
  decoder = new TextDecoder('utf-8', { fatal: true });
export interface DuckDbScriptStatement {
  readonly sql: string;
  readonly words: readonly string[];
  readonly values: readonly (string | number | boolean | null)[];
}
/** Offsets come from DuckDB's dialect-aware native tokenizer and refer to UTF-8 bytes. */
export function duckDbStatements(
  sql: string,
  tokens: ScriptTokens,
  values: QueryDockBoundQuery['values'] = [],
): readonly DuckDbScriptStatement[] {
  const bytes = encoder.encode(sql);
  if (tokens.offsets.length !== tokens.types.length)
    throw new QueryDockRuntimeError(
      'engine',
      'Invalid DuckDB tokenizer output.',
      'engine',
    );
  const result: DuckDbScriptStatement[] = [];
  let start = 0,
    indexes: number[] = [];
  const finish = (end: number): void => {
    if (indexes.length) {
      const selected = new Map<number, number>();
      const bound: (string | number | boolean | null)[] = [];
      const words: string[] = [];
      let position = start,
        text = '',
        depth = 0;
      for (const i of indexes) {
        const offset = tokens.offsets[i];
        const tail = decoder.decode(
          bytes.subarray(offset, tokens.offsets[i + 1] ?? bytes.length),
        );
        if (tokens.types[i] === 3 && bytes[offset] === 41) depth--;
        if (depth === 0 && (tokens.types[i] === 4 || tokens.types[i] === 0)) {
          const word = /^[A-Za-z_][A-Za-z0-9_]*/.exec(tail)?.[0];
          if (word) words.push(word.toUpperCase());
        }
        if (tokens.types[i] === 3 && bytes[offset] === 40) depth++;
        const parameter = tokens.types[i] === 3 ? /^\$(\d+)/.exec(tail) : null;
        if (parameter) {
          const original = Number(parameter[1]);
          if (
            !Number.isSafeInteger(original) ||
            original < 1 ||
            original > values.length
          )
            throw new QueryDockRuntimeError(
              'parameters',
              'Invalid native binding index.',
              'parameters',
            );
          if (!selected.has(original)) {
            selected.set(original, bound.length + 1);
            bound.push(values[original - 1]);
          }
          text +=
            decoder.decode(bytes.subarray(position, offset)) +
            `$${selected.get(original)}`;
          position = offset + parameter[0].length;
        }
      }
      text += decoder.decode(bytes.subarray(position, end));
      result.push({ sql: text, values: bound, words });
    }
    indexes = [];
    start = end + 1;
  };
  let previous = -1;
  for (let i = 0; i < tokens.offsets.length; i++) {
    const offset = tokens.offsets[i];
    if (
      !Number.isSafeInteger(offset) ||
      offset <= previous ||
      offset >= bytes.length
    )
      throw new QueryDockRuntimeError(
        'engine',
        'Invalid DuckDB token offset.',
        'engine',
      );
    previous = offset;
    if (tokens.types[i] === 5) continue;
    if (tokens.types[i] === 3 && bytes[offset] === 59) finish(offset);
    else indexes.push(i);
  }
  finish(bytes.length);
  return result;
}
/** Schema is DDL only. Security is enforced separately by locked native capabilities. */
export function assertDuckDbSchemaStatement(
  statement: DuckDbScriptStatement,
): void {
  const words = [...statement.words];
  const verb = words.shift();
  if (verb === 'CREATE') {
    if (words[0] === 'OR' && words[1] === 'REPLACE') words.splice(0, 2);
    if (words[0] === 'TEMP' || words[0] === 'TEMPORARY') words.shift();
    if (words[0] === 'UNIQUE') words.shift();
  }
  if (
    !['CREATE', 'ALTER', 'DROP'].includes(verb ?? '') ||
    !['TABLE', 'VIEW', 'INDEX', 'SCHEMA', 'SEQUENCE', 'TYPE'].includes(
      words[0] ?? '',
    )
  )
    throw new QueryDockRuntimeError(
      'schema',
      'Schema accepts table/view/index/schema/sequence/type DDL only.',
      'query',
    );
}
