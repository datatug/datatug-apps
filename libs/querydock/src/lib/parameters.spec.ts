import { describe, expect, it } from 'vitest';
import { bindNamedParameters, namedParameterTokens } from './parameters';
import type { QueryDockEngine, QueryDockParameter } from './snapshot';
const bindings = {
  name: { type: 'string', value: "O'Brien; DROP TABLE t; --" },
  flag: { type: 'boolean', value: true },
  empty: { type: 'null', value: null },
  number: { type: 'number', value: 3 },
} as const;
describe('named parameter tokenization and native binding', () => {
  it.each(['postgres', 'sqlite', 'duckdb'] as const)(
    '%s rewrites recognized tokens only and shares repeated values',
    (engine) => {
      const sql = 'SELECT :name, :name, :flag, :empty, :number';
      const result = bindNamedParameters(sql, bindings, engine);
      const prefix = engine === 'sqlite' ? '?' : '$';
      expect(result.sql).toBe(
        `SELECT ${prefix}1, ${prefix}1, ${prefix}2, ${prefix}3, ${prefix}4`,
      );
      expect(result.values).toEqual([
        bindings.name.value,
        engine === 'sqlite' ? 1 : true,
        null,
        3,
      ]);
      expect(result.sql).not.toContain(bindings.name.value);
      expect(result.names).toEqual(['name', 'flag', 'empty', 'number']);
    },
  );
  it.each(['postgres', 'sqlite', 'duckdb'] as const)(
    '%s ignores escaped quote pairs, quoted identifiers and comments',
    (engine) => {
      const sql = `SELECT ':fake'' :also_fake', "a"" :not", :real -- :ignored\r\n /* :hidden */ , :real`;
      const tokens = namedParameterTokens(sql, engine);
      expect(tokens.map((t) => t.name)).toEqual(['real', 'real']);
      for (const token of tokens)
        expect(sql.slice(token.start, token.end)).toBe(':real');
    },
  );
  it('handles PostgreSQL casts, dollar quote tags, E strings and nested block comments', () => {
    const sql = String.raw`SELECT :x::int, $$:hidden$$, $tag$:also_hidden$tag$, E'it\'s :hidden', /* outer /* inner */ :no */ :x, foo$tag$ :last`;
    expect(namedParameterTokens(sql, 'postgres').map((t) => t.name)).toEqual([
      'x',
      'x',
      'last',
    ]);
    expect(
      bindNamedParameters(
        ':x::int + :x',
        { x: { type: 'number', value: 1 } },
        'postgres',
      ).sql,
    ).toBe('$1::int + $1');
  });
  it('handles SQLite bracket/backtick identifiers and closes a nonnested comment at its first terminator', () => {
    expect(
      namedParameterTokens(
        'SELECT [a :hidden], `a`` :also_hidden`, /* outer /* inner */ :x */ :y',
        'sqlite',
      ).map((t) => t.name),
    ).toEqual(['x', 'y']);
  });
  it('handles Unicode dollar tags and leaves ordinary single-quote backslashes alone', () => {
    expect(
      namedParameterTokens('SELECT $тег$:hidden$тег$, :x', 'postgres').map(
        (t) => t.name,
      ),
    ).toEqual(['x']);
    expect(
      namedParameterTokens(String.raw`SELECT '\', :x`, 'postgres').map(
        (t) => t.name,
      ),
    ).toEqual(['x']);
  });
  it.each([
    "SELECT 'x",
    'SELECT "x',
    'SELECT /*x',
    'SELECT $x$x',
    'SELECT $$x',
  ])('reports malformed source without inventing a line: %s', (sql) => {
    expect(() => namedParameterTokens(sql, 'postgres')).toThrow(
      expect.objectContaining({
        pane: 'query',
        code: 'query',
        line: undefined,
      }),
    );
  });
  it('reports missing and unused values before execution', () => {
    expect(() => bindNamedParameters('SELECT :missing', {}, 'sqlite')).toThrow(
      expect.objectContaining({
        pane: 'parameters',
        message: 'Missing parameter :missing.',
      }),
    );
    expect(() =>
      bindNamedParameters(
        'SELECT 1',
        { unused: { type: 'null', value: null } },
        'postgres',
      ),
    ).toThrow('Unused');
    expect(() =>
      bindNamedParameters(
        'SELECT 1',
        { 'bad-name': { type: 'null', value: null } },
        'postgres',
      ),
    ).toThrow('invalid');
    expect(() =>
      bindNamedParameters('SELECT :toString', {}, 'postgres'),
    ).toThrow('Missing');
  });
  it.each([
    { type: 'number', value: '1' },
    { type: 'number', value: Infinity },
    { type: 'boolean', value: 1 },
    { type: 'string', value: 3 },
    { type: 'null', value: 0 },
    { type: 'date', value: 'x' },
    null,
  ])('rejects mismatched binding %j', (parameter) => {
    expect(() =>
      bindNamedParameters(
        'SELECT :x',
        { x: parameter } as unknown as Record<string, QueryDockParameter>,
        'postgres',
      ),
    ).toThrow(
      expect.objectContaining({ pane: 'parameters', code: 'parameters' }),
    );
  });
  it('preserves null, false, zero, empty string and negative-zero normalization', () => {
    const parameters = {
      a: { type: 'boolean', value: false },
      b: { type: 'number', value: -0 },
      c: { type: 'string', value: '' },
      d: { type: 'null', value: null },
    } as const;
    for (const engine of [
      'postgres',
      'sqlite',
      'duckdb',
    ] as QueryDockEngine[]) {
      const result = bindNamedParameters(':a,:b,:c,:d', parameters, engine);
      expect(result.values).toEqual([
        engine === 'sqlite' ? 0 : false,
        0,
        '',
        null,
      ]);
    }
  });
  const nativeCases: readonly [QueryDockEngine, string][] = [
    ['postgres', '$1'],
    ['postgres', '$2'],
    ['sqlite', '?'],
    ['sqlite', '?1'],
    ['sqlite', '?27'],
    ['sqlite', '@name'],
    ['sqlite', '$name'],
    ['sqlite', '$1'],
    ['sqlite', '$ns::name(suffix)'],
    ['sqlite', ':1'],
    ['sqlite', ':имя'],
    ['duckdb', '?'],
    ['duckdb', '$1'],
    ['duckdb', '$name'],
    ['duckdb', '$missing'],
  ];
  it.each(nativeCases)(
    '%s rejects native %s both alone and before a generated bind',
    (engine, marker) => {
      expect(() => bindNamedParameters(`SELECT ${marker}`, {}, engine)).toThrow(
        expect.objectContaining({ pane: 'parameters', code: 'parameters' }),
      );
      expect(() =>
        bindNamedParameters(
          `SELECT ${marker}, :x`,
          { x: { type: 'number', value: 7 } },
          engine,
        ),
      ).toThrow('Native placeholder');
    },
  );
  it('preserves PostgreSQL JSON, containment and unary operators while binding only :name', () => {
    const sql =
      "SELECT payload ? :key, payload ?| ARRAY['a'], payload ?& ARRAY['b'], payload @> '{}'::jsonb, payload <@ '{}'::jsonb, payload @? '$.thing', payload @@ '$.thing', @ -3";
    expect(
      bindNamedParameters(
        sql,
        { key: { type: 'string', value: 'a' } },
        'postgres',
      ).sql,
    ).toBe(sql.replace(':key', '$1'));
    expect(
      bindNamedParameters(
        'SELECT column$1, :x',
        { x: { type: 'number', value: 7 } },
        'postgres',
      ).sql,
    ).toBe('SELECT column$1, $1');
  });
  it.each(['postgres', 'sqlite', 'duckdb'] as const)(
    '%s ignores native-looking content in literals, identifiers and comments',
    (engine) => {
      const sql = `SELECT '$1 ? ?1 @name $name', "$1 ? @name $name", :x -- $1 ? @name $name\n /* $1 ?1 @name $name */`;
      const result = bindNamedParameters(
        sql,
        { x: { type: 'number', value: 7 } },
        engine,
      );
      expect(result.sql).toBe(
        sql.replace(':x', engine === 'sqlite' ? '?1' : '$1'),
      );
      expect(result.values).toEqual([7]);
    },
  );
  it('ignores native markers inside dollar quotes and SQLite quoted identifiers', () => {
    expect(
      bindNamedParameters(
        'SELECT $$ $1 ? $name $$, $tag$ $2 $name $tag$, :x',
        { x: { type: 'number', value: 7 } },
        'postgres',
      ).values,
    ).toEqual([7]);
    expect(
      bindNamedParameters(
        'SELECT $$ $1 ? $name $$, $tag$ $2 $name $tag$, :x',
        { x: { type: 'number', value: 7 } },
        'duckdb',
      ).values,
    ).toEqual([7]);
    expect(
      bindNamedParameters(
        'SELECT [?1], `@name`, :x',
        { x: { type: 'number', value: 7 } },
        'sqlite',
      ).sql,
    ).toBe('SELECT [?1], `@name`, ?1');
  });
  it('does not partially bind longer unsupported native parameter names', () => {
    for (const sql of ['SELECT :name$rest', 'SELECT :nameé'])
      expect(() =>
        bindNamedParameters(
          sql,
          { name: { type: 'number', value: 7 } },
          'sqlite',
        ),
      ).toThrow('Parameter names');
  });
});
