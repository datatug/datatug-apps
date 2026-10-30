import type { QueryDockRunResult } from '@datatug/querydock';
import { prepareCategoryBars } from '@datatug/query-ui/category-bars';
export function localCategoryBars(
  result: QueryDockRunResult | null,
  category: number,
  measure: number,
) {
  if (!result || result.truncated || !result.rows.length) return null;
  if (
    !result.columns[category] ||
    !result.columns[measure] ||
    category === measure
  )
    return null;
  if (
    new Set(result.columns.map((column) => column.name)).size !==
    result.columns.length
  )
    return null;
  const rows = [];
  for (const row of result.rows) {
    const label = row[category],
      raw = row[measure];
    if (
      typeof label !== 'string' ||
      raw === null ||
      typeof raw === 'boolean' ||
      raw instanceof Uint8Array
    )
      return null;
    if (typeof raw === 'string' && !/^[+]?[0-9]+(?:\.0+)?$/.test(raw))
      return null;
    const count = Number(raw);
    if (!Number.isSafeInteger(count) || count < 0) return null;
    rows.push([
      { type: 'string', value: label },
      { type: 'number', value: count },
    ]);
  }
  const prepared = prepareCategoryBars(
    {
      recordset: {
        columns: [
          { name: 'category', type: 'string' },
          { name: 'count', type: 'number' },
        ],
        rows,
      },
    } as Parameters<typeof prepareCategoryBars>[0],
    {
      categoryColumn: 'category',
      measureColumn: 'count',
      title: result.columns[measure].name,
    },
  );
  return prepared.ok ? prepared.bars : null;
}
