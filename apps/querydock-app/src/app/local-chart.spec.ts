import { describe, expect, it } from 'vitest';
import { localCategoryBars } from './local-chart';
import type { QueryDockRunResult } from '@datatug/querydock';
const result = (rows: QueryDockRunResult['rows']): QueryDockRunResult => ({
  engine: 'postgres',
  engineVersion: '18.6',
  columns: [
    { name: 'label', type: 'text' },
    { name: 'count', type: 'bigint' },
  ],
  rows,
  durationMs: 1,
  changes: 0,
  truncated: false,
});
describe('local chart preparation without hosted receipts', () => {
  it('reuses neutral category bars for exact local counts', () =>
    expect(
      localCategoryBars(
        result([
          ['a', 2n],
          ['b', '3'],
        ]),
        0,
        1,
      )?.map((bar) => [bar.category, bar.value]),
    ).toEqual([
      ['b', 3],
      ['a', 2],
    ]));
  it('explains unsupported data through a null admission result rather than rounding values or fabricating bars', () => {
    for (const rows of [
      [['a', '9007199254740993']],
      [['a', '1.2']],
      [['a', -1]],
      [['a', new Uint8Array([1])]],
      [[null, 1]],
      [
        ['a', 1],
        ['a', 2],
      ],
    ] as QueryDockRunResult['rows'][])
      expect(localCategoryBars(result(rows), 0, 1)).toBeNull();
    expect(
      localCategoryBars({ ...result([['a', 1]]), truncated: true }, 0, 1),
    ).toBeNull();
  });
});
