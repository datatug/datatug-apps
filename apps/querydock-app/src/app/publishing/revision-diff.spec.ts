import { describe, expect, it } from 'vitest';
import { SAMPLE_SNAPSHOT } from '../sample';
import { revisionDiff } from './revision-diff';

describe('bounded revision comparison', () => {
  it('uses canonical object semantics and displays the context of a late SQL change', () => {
    const before = {
      ...SAMPLE_SNAPSHOT,
      queries: SAMPLE_SNAPSHOT.queries.map((query) => ({
        ...query,
        parameters: {
          alpha: { type: 'number' as const, value: 1 },
          beta: { type: 'number' as const, value: 2 },
        },
      })),
    };
    const reordered = {
      ...before,
      queries: before.queries.map((query) => ({
        ...query,
        parameters: {
          beta: { value: 2, type: 'number' as const },
          alpha: { value: 1, type: 'number' as const },
        },
      })),
    };
    expect(revisionDiff(before, reordered).changedFields).toBe(0);
    const prefix = '-- unchanged comment\n'.repeat(100);
    const left = {
      ...SAMPLE_SNAPSHOT,
      schemaSql: prefix + 'CREATE TABLE before_name(n INTEGER);',
    };
    const right = {
      ...left,
      schemaSql: prefix + 'CREATE TABLE after_name(n INTEGER);',
    };
    const diff = revisionDiff(left, right);
    expect(diff.changes).toHaveLength(1);
    expect(diff.changes[0].before).toContain('before_name');
    expect(diff.changes[0].after).toContain('after_name');
    expect(diff.changes[0].excerptStart).toBeGreaterThan(768);
    expect(diff.changes[0].clipped).toBe(true);
    expect(diff.changes[0].before.length).toBeLessThanOrEqual(768);
    expect(diff.changes[0].after.length).toBeLessThanOrEqual(768);
  });
  it('includes metadata, engine, schema, seed, query order, selection, SQL and parameters', () => {
    const changed = {
      ...SAMPLE_SNAPSHOT,
      title: 'Changed title',
      engine: 'sqlite' as const,
      engineVersion: '3.54.1',
      schemaSql: 'CREATE TABLE changed(n INTEGER);',
      seed: { format: 'sql' as const, sql: 'INSERT INTO changed VALUES (1);' },
      queries: [...SAMPLE_SNAPSHOT.queries]
        .reverse()
        .map((query) => ({
          ...query,
          name: query.name + ' changed',
          sql: 'SELECT :number;',
          parameters: { number: { type: 'number' as const, value: 3 } },
        })),
      activeQueryId: SAMPLE_SNAPSHOT.queries[1].id,
    };
    const diff = revisionDiff(SAMPLE_SNAPSHOT, changed);
    expect(diff.changes.map((change) => change.field)).toEqual(
      expect.arrayContaining([
        'title',
        'engine',
        'engineVersion',
        'schemaSql',
        'seed',
        'activeQueryId',
        'query order',
        ...SAMPLE_SNAPSHOT.queries.flatMap((query) => [
          `query ${query.id} · name`,
          `query ${query.id} · SQL`,
          `query ${query.id} · parameters`,
        ]),
      ]),
    );
    expect(revisionDiff(SAMPLE_SNAPSHOT, SAMPLE_SNAPSHOT)).toEqual({
      changes: [],
      changedFields: 0,
      truncated: false,
    });
  });
  it('covers added and removed queries and bounds hostile long text without interpreting markup', () => {
    const snapshot = {
      ...SAMPLE_SNAPSHOT,
      queries: Array.from({ length: 100 }, (_, i) => ({
        id: `q${i}`,
        name: `Query ${i}`,
        sql: '<img src=x onerror=alert(1)>'.repeat(20_000),
        parameters: {},
      })),
      activeQueryId: 'q0',
    };
    const diff = revisionDiff(SAMPLE_SNAPSHOT, snapshot);
    expect(diff.changedFields).toBeGreaterThan(32);
    expect(diff.changes).toHaveLength(32);
    expect(diff.truncated).toBe(true);
    expect(
      diff.changes.every(
        (change) => change.before.length <= 768 && change.after.length <= 768,
      ),
    ).toBe(true);
    expect(diff.changes.some((change) => change.after.includes('<img'))).toBe(
      true,
    );
    expect(diff.changes.some((change) => change.kind === 'added')).toBe(true);
    expect(diff.changes.some((change) => change.kind === 'removed')).toBe(true);
    expect(SAMPLE_SNAPSHOT.queries[0].sql).not.toContain('<img');
  });
});
