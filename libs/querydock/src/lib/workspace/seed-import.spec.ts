import { describe, expect, it } from 'vitest';
import { importSeedFile } from './seed-import';
import { resultCellText } from './result-display';
describe('local source import and exact result display', () => {
  it('preserves SQL and CSV bytes and infers CSV header mappings', () => {
    const source = 'id,"name"\r\n1,"A, B"\r\n';
    expect(importSeedFile('csv', source, 'v.csv', 'v')).toEqual({
      format: 'csv',
      tables: [
        {
          table: 'v',
          fileName: 'v.csv',
          content: source,
          columns: ['id', 'name'],
        },
      ],
    });
    expect(importSeedFile('sql', '-- source\r\n', 'seed.sql', '')).toEqual({
      format: 'sql',
      sql: '-- source\r\n',
    });
  });
  it('splits keyed multi-table JSON using original source slices, not reserialization', () => {
    const source = '{"a": [ {"text":"},\\";","id":1} ]  , "b":\n[{"x":2}]\n}';
    expect(importSeedFile('json', source, 'all.json', '')).toEqual({
      format: 'json',
      tables: [
        {
          table: 'a',
          fileName: 'a.json',
          content: ' [ {"text":"},\\";","id":1} ]  ',
          columns: ['text', 'id'],
        },
        {
          table: 'b',
          fileName: 'b.json',
          content: '\n[{"x":2}]\n',
          columns: ['x'],
        },
      ],
    });
  });
  it('rejects duplicates, invalid Unicode, invalid JSON and oversized sources', () => {
    for (const source of [
      '{"a":[],"a":[]}',
      '[{"a":"\\ud800"}]',
      'true',
      '{"t":{}}',
    ])
      expect(() => importSeedFile('json', source, 'x.json', 't')).toThrow();
    expect(() =>
      importSeedFile('sql', 'x'.repeat(384 * 1024 + 1), 'x.sql', ''),
    ).toThrow('384');
  });
  it('keeps integer/numeric strings, bigint, binary and date text exact', () => {
    for (const value of [
      '123456789012345678901234.00100',
      9007199254740993n,
      '2026-10-26 01:02:03.123456+00',
    ])
      expect(resultCellText(value)).toBe(String(value));
    expect(resultCellText(new Uint8Array([0, 1, 255]))).toBe('0x0001ff');
    expect(resultCellText(null)).toBe('');
  });
});
