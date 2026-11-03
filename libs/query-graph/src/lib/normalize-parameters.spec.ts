import { expect, it } from 'vitest';
import { normalizeGraphParameters } from './normalize-parameters';

it('preserves original UTF-16/UTF-8 offsets and quoted/comment contents', () => {
  const source =
    'SELECT "🦊", ":quoted", \':string\' FROM t -- :comment\nWHERE n >= :minimum /* @comment */ AND n < @maximum + $other';
  const result = normalizeGraphParameters(source, 'sqlite');
  expect(result).toBe(
    source
      .replace(':minimum', '0       ')
      .replace('@maximum', '0       ')
      .replace('$other', '0     '),
  );
  expect(result.length).toBe(source.length);
  expect(new TextEncoder().encode(result).length).toBe(
    new TextEncoder().encode(source).length,
  );
});

it('distinguishes casts, dollar quotes, nested comments and escaped E strings', () => {
  const source = String.raw`SELECT $$:body$$, $tag$@body$tag$, E'escaped\' :body', ':ordinary' /* outer /* :nested */ @outer */ FROM t WHERE n >= :minimum::integer`;
  expect(normalizeGraphParameters(source, 'postgresql')).toBe(
    source.replace(':minimum', '0       '),
  );
});

it('does not let an ordinary PostgreSQL string backslash hide a following parameter', () => {
  const source = String.raw`SELECT '\' FROM t WHERE n >= :minimum`;
  expect(normalizeGraphParameters(source, 'postgresql')).toBe(
    source.replace(':minimum', '0       '),
  );
});

it('keeps SQLite bracket/backtick identifiers intact even when parser coverage rejects them', () => {
  const source =
    'SELECT [@identifier], `:identifier` FROM [Odd Table] WHERE id >= :minimum';
  expect(normalizeGraphParameters(source, 'sqlite')).toBe(
    source.replace(':minimum', '0       '),
  );
});

it.each([
  "SELECT 'unterminated",
  'SELECT /* unterminated',
  'SELECT $tag$unterminated',
])('fails closed for unterminated quoting: %s', (source) => {
  expect(() => normalizeGraphParameters(source, 'postgresql')).toThrow(
    'invalid-source',
  );
});
