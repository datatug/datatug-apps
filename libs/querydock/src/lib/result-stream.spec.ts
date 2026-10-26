import { describe, expect, it } from 'vitest';
import { QUERYDOCK_RUN_LIMITS } from './execution';
import { QueryDockResultStream } from './result-stream';
const column = { name: 'value', type: 'text' };
describe('bounded result prefix', () => {
  it('keeps exactly 1000 rows, flags overflow and never fills a gap later', () => {
    const stream = new QueryDockResultStream();
    stream.setColumns([column]);
    for (let i = 0; i < 1000; i++) expect(stream.addRow([i])).toEqual([i]);
    expect(stream.truncated).toBe(false);
    expect(stream.addRow([1000])).toBeUndefined();
    expect(stream.addRow([0])).toBeUndefined();
    expect(stream.rows).toHaveLength(1000);
    expect(stream.truncated).toBe(true);
  });
  it('keeps the first 100 columns and labels column truncation', () => {
    const stream = new QueryDockResultStream();
    expect(
      stream.setColumns(
        Array.from({ length: 101 }, (_, i) => ({ ...column, name: String(i) })),
      ),
    ).toHaveLength(100);
    expect(stream.addRow(Array(101).fill(1))).toHaveLength(100);
    expect(stream.truncated).toBe(true);
  });
  it('enforces exact serialized UTF-8 cell byte bounds', () => {
    const stream = new QueryDockResultStream();
    stream.setColumns([column]);
    expect(
      stream.addRow(['a'.repeat(QUERYDOCK_RUN_LIMITS.cellBytes - 2)]),
    ).toHaveLength(1);
    expect(stream.addRow([null])).toBeUndefined();
    expect(stream.truncated).toBe(true);
    const unicode = new QueryDockResultStream();
    unicode.setColumns([column]);
    expect(
      unicode.addRow(['é'.repeat(QUERYDOCK_RUN_LIMITS.cellBytes / 2)]),
    ).toBeUndefined();
    expect(unicode.addRow(['small'])).toBeUndefined();
    expect(unicode.rows).toEqual([]);
  });
  it('copies binary cells and counts their serialized numeric bytes', () => {
    const stream = new QueryDockResultStream();
    stream.setColumns([column]);
    const cell = new Uint8Array([1, 255]);
    stream.addRow([cell]);
    cell[0] = 9;
    expect(stream.rows[0][0]).toEqual(new Uint8Array([1, 255]));
    expect(
      stream.addRow([new Uint8Array(QUERYDOCK_RUN_LIMITS.cellBytes + 1)]),
    ).toBeUndefined();
  });
  it('rejects invalid order, duplicate columns, row widths and nonfinite cells', () => {
    const stream = new QueryDockResultStream();
    expect(() => stream.addRow([1])).toThrow('before');
    stream.setColumns([column]);
    expect(() => stream.setColumns([column])).toThrow('twice');
    expect(() => stream.addRow([])).toThrow('width');
    expect(() => stream.addRow([Infinity])).toThrow('cell');
    expect(() =>
      new QueryDockResultStream().setColumns([
        { name: 'x'.repeat(4097), type: 'text' },
      ]),
    ).toThrow('column');
  });
});
