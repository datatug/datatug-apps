import type { Result } from '@sneat/datatug-semantic';
import type { ChartSeries } from '@datatug/board-models';

export interface CategoryBarFields {
  readonly categoryColumn: string;
  readonly measureColumn?: string;
  readonly series?: readonly ChartSeries[];
  readonly title: string;
  readonly unit?: string;
}

export interface CategoryBar {
  readonly category: string;
  readonly value: number;
  readonly sourceRow: number;
}

export type CategoryBarsResult =
  | { readonly ok: true; readonly bars: readonly CategoryBar[] }
  | { readonly ok: false; readonly message: string };

/** Only displays a previously admitted, held result; never executes or alters a query. */
export function prepareCategoryBars(
  result: Pick<Result, 'recordset'>,
  fields: CategoryBarFields,
): CategoryBarsResult {
  const columns = result.recordset.columns;
  const names = columns.map((column) => column.name);
  if (new Set(names).size !== names.length)
    return { ok: false, message: 'This result has duplicate column names.' };
  const categoryIndex = names.indexOf(fields.categoryColumn);
  const measureIndex = names.indexOf(fields.measureColumn ?? '');
  if (categoryIndex < 0 || measureIndex < 0 || categoryIndex === measureIndex) {
    return {
      ok: false,
      message: 'Choose distinct category and measure columns from this result.',
    };
  }
  if (
    columns[categoryIndex].type !== 'string' ||
    !['integer', 'number'].includes(columns[measureIndex].type)
  ) {
    return {
      ok: false,
      message: 'This chart needs a string category and an integer count.',
    };
  }

  const seen = new Set<string>();
  const bars: CategoryBar[] = [];
  for (const [sourceRow, row] of result.recordset.rows.entries()) {
    if (row.length !== columns.length)
      return {
        ok: false,
        message: `Row ${sourceRow + 1} has the wrong number of values.`,
      };
    const category = row[categoryIndex];
    const measure = row[measureIndex];
    if (
      category.type !== 'string' ||
      !category.value.trim() ||
      (measure.type !== 'number' && measure.type !== 'integer')
    ) {
      return {
        ok: false,
        message: `Row ${sourceRow + 1} cannot be displayed as a category count.`,
      };
    }
    const value = Number(measure.value);
    if (!Number.isSafeInteger(value) || value < 0) {
      return {
        ok: false,
        message: `Row ${sourceRow + 1} has an unsupported count.`,
      };
    }
    if (seen.has(category.value))
      return {
        ok: false,
        message: `Category ${category.value} occurs more than once.`,
      };
    seen.add(category.value);
    bars.push({ category: category.value, value, sourceRow });
  }
  bars.sort(
    (left, right) =>
      right.value - left.value || left.category.localeCompare(right.category),
  );
  return { ok: true, bars };
}
