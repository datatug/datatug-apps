import type { QueryDockCell, QueryDockRunResult } from '../execution';
/** Exact display text: never round BIGINT/NUMERIC or reinterpret dates using the host timezone. */
export function resultCellText(cell: QueryDockCell): string {
  if (cell === null) return '';
  if (cell instanceof Uint8Array)
    return (
      '0x' +
      Array.from(cell, (byte) => byte.toString(16).padStart(2, '0')).join('')
    );
  return String(cell);
}
export function resultGridRows(
  result: QueryDockRunResult,
): Readonly<Record<string, string | null>>[] {
  return result.rows.map((row) =>
    Object.fromEntries(
      row.map((cell, index) => [
        `c${index}`,
        cell === null ? null : resultCellText(cell),
      ]),
    ),
  );
}
