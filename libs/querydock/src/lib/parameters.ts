import type { QueryDockEngine, QueryDockParameter } from './snapshot';
import { PARAMETER_NAME } from './snapshot';
import { QueryDockRuntimeError } from './execution-errors';
export type QueryDockBindingValue = string | number | boolean | null;
export interface NamedParameterToken {
  readonly name: string;
  readonly start: number;
  readonly end: number;
}
export interface QueryDockBoundQuery {
  readonly mode?: 'explain';
  readonly sql: string;
  readonly values: readonly QueryDockBindingValue[];
  readonly names: readonly string[];
}
const identifier = (char: string | undefined): boolean =>
  !!char && /[A-Za-z0-9_$\u0080-\uffff]/.test(char);
/** Dialect-aware lexing only; source offsets refer to the original UTF-16 string. */
export function namedParameterTokens(
  sql: string,
  engine: QueryDockEngine,
): readonly NamedParameterToken[] {
  const tokens: NamedParameterToken[] = [];
  let i = 0;
  const unclosed = (kind: string): never => {
    throw new QueryDockRuntimeError('query', `Unterminated ${kind}.`, 'query');
  };
  while (i < sql.length) {
    const char = sql[i];
    if (char === '-' && sql[i + 1] === '-') {
      i += 2;
      while (i < sql.length && sql[i] !== '\n' && sql[i] !== '\r') i++;
      continue;
    }
    if (char === '/' && sql[i + 1] === '*') {
      i += 2;
      let depth = 1;
      while (i < sql.length && depth) {
        if (sql[i] === '*' && sql[i + 1] === '/') {
          depth--;
          i += 2;
        } else if (
          engine !== 'sqlite' &&
          sql[i] === '/' &&
          sql[i + 1] === '*'
        ) {
          depth++;
          i += 2;
        } else i++;
      }
      if (depth) unclosed('block comment');
      continue;
    }
    if (
      char === "'" ||
      char === '"' ||
      (engine === 'sqlite' && (char === '`' || char === '['))
    ) {
      const end = char === '[' ? ']' : char;
      const escapes =
        char === "'" &&
        engine !== 'sqlite' &&
        /[eE]/.test(sql[i - 1] ?? '') &&
        !identifier(sql[i - 2]);
      i++;
      let closed = false;
      while (i < sql.length) {
        if (escapes && sql[i] === '\\') {
          i += 2;
          continue;
        }
        if (sql[i] === end) {
          i++;
          if (char !== '[' && sql[i] === end) {
            i++;
            continue;
          }
          closed = true;
          break;
        }
        i++;
      }
      if (!closed)
        unclosed(char === "'" ? 'string literal' : 'quoted identifier');
      continue;
    }
    if (engine !== 'sqlite' && char === '$' && !identifier(sql[i - 1])) {
      const delimiter =
        /^\$(?:[A-Za-z_\u0080-\uffff][A-Za-z0-9_\u0080-\uffff]*)?\$/.exec(
          sql.slice(i),
        )?.[0];
      if (delimiter) {
        const end = sql.indexOf(delimiter, i + delimiter.length);
        if (end < 0) unclosed('dollar-quoted string');
        i = end + delimiter.length;
        continue;
      }
    }
    // Reject engine-native binds before allocating a worker: otherwise a source
    // $1 or ?1 can alias the positional index generated for a later :name.
    // PostgreSQL's ?, ?|, ?&, @>, <@, @? and @@ remain operators.
    const nativeQuestion = engine !== 'postgres' && char === '?';
    const nativeDollar =
      char === '$' &&
      !identifier(sql[i - 1]) &&
      (engine === 'postgres'
        ? /[0-9]/.test(sql[i + 1] ?? '')
        : identifier(sql[i + 1]));
    const nativeAt =
      engine === 'sqlite' && char === '@' && identifier(sql[i + 1]);
    const nativeColon =
      engine === 'sqlite' &&
      char === ':' &&
      /[0-9\u0080-\uffff$]/.test(sql[i + 1] ?? '');
    if (nativeQuestion || nativeDollar || nativeAt || nativeColon) {
      const marker =
        /^[?][0-9]*|^[@$:][A-Za-z0-9_$\u0080-\uffff]+/.exec(
          sql.slice(i),
        )?.[0] ?? char;
      throw new QueryDockRuntimeError(
        'parameters',
        `Native placeholder ${marker} is not supported; use :name parameters.`,
        'parameters',
      );
    }
    if (char === ':' && sql[i + 1] === ':') {
      i += 2;
      continue;
    }
    if (char === ':' && /[A-Za-z_]/.test(sql[i + 1] ?? '')) {
      const start = i++;
      while (/[A-Za-z0-9_]/.test(sql[i] ?? '')) i++;
      if (identifier(sql[i]) && !/[A-Za-z0-9_]/.test(sql[i] ?? ''))
        throw new QueryDockRuntimeError(
          'parameters',
          'Parameter names must match [A-Za-z_][A-Za-z0-9_]*.',
          'parameters',
        );
      tokens.push({ name: sql.slice(start + 1, i), start, end: i });
      continue;
    }
    i++;
  }
  return tokens;
}
function nativeValue(
  parameter: QueryDockParameter,
  engine: QueryDockEngine,
  name: string,
): QueryDockBindingValue {
  const fail = (): never => {
    throw new QueryDockRuntimeError(
      'parameters',
      `Parameter :${name} has an invalid typed value.`,
      'parameters',
    );
  };
  if (!parameter || typeof parameter !== 'object') return fail();
  switch (parameter.type) {
    case 'string':
      return typeof parameter.value === 'string' ? parameter.value : fail();
    case 'number':
      return typeof parameter.value === 'number' &&
        Number.isFinite(parameter.value)
        ? Object.is(parameter.value, -0)
          ? 0
          : parameter.value
        : fail();
    case 'boolean':
      return typeof parameter.value === 'boolean'
        ? engine === 'sqlite'
          ? Number(parameter.value)
          : parameter.value
        : fail();
    case 'null':
      return parameter.value === null ? null : fail();
    default:
      return fail();
  }
}
/** Values never enter SQL text. Repeated tokens reference the same native binding. */
export function bindNamedParameters(
  sql: string,
  parameters: Readonly<Record<string, QueryDockParameter>>,
  engine: QueryDockEngine,
): QueryDockBoundQuery {
  const tokens = namedParameterTokens(sql, engine);
  const names = [...new Set(tokens.map((token) => token.name))];
  const expected = new Set(names);
  for (const name of Object.keys(parameters))
    if (!PARAMETER_NAME.test(name) || !expected.has(name))
      throw new QueryDockRuntimeError(
        'parameters',
        `Unused or invalid parameter :${name}.`,
        'parameters',
      );
  const values = names.map((name) => {
    if (!Object.hasOwn(parameters, name))
      throw new QueryDockRuntimeError(
        'parameters',
        `Missing parameter :${name}.`,
        'parameters',
      );
    return nativeValue(parameters[name], engine, name);
  });
  const positions = new Map(names.map((name, index) => [name, index + 1]));
  let result = '',
    offset = 0;
  for (const token of tokens) {
    result +=
      sql.slice(offset, token.start) +
      (engine === 'sqlite' ? '?' : '$') +
      positions.get(token.name);
    offset = token.end;
  }
  return { sql: result + sql.slice(offset), values, names };
}
