import type { Result, TypedValue } from '@sneat/datatug-semantic';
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

function exactChartNumber(cell: TypedValue | undefined): number | undefined {
  if (cell?.type === 'integer') {
    if (
      typeof cell.value !== 'number' &&
      (typeof cell.value !== 'string' || !/^-?(0|[1-9]\d*)$/.test(cell.value))
    )
      return undefined;
    const value = Number(cell.value);
    return Number.isSafeInteger(value) ? value : undefined;
  }
  if (
    cell?.type === 'number' &&
    typeof cell.value === 'number' &&
    Number.isFinite(cell.value) &&
    Math.abs(cell.value) <= Number.MAX_SAFE_INTEGER
  )
    return cell.value;
  return undefined;
}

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
    !['string', 'integer', 'number'].includes(columns[categoryIndex].type) ||
    !['integer', 'number'].includes(columns[measureIndex].type)
  ) {
    return {
      ok: false,
      message:
        'This chart needs a text or numeric category and a numeric measure.',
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
    const numericCategory = exactChartNumber(category);
    const categoryLabel =
      category?.type === 'string'
        ? category.value
        : numericCategory === undefined
          ? undefined
          : String(numericCategory);
    if (
      category?.type !== columns[categoryIndex].type ||
      !categoryLabel?.trim() ||
      measure?.type !== columns[measureIndex].type
    ) {
      return {
        ok: false,
        message: `Row ${sourceRow + 1} cannot be displayed as a category measure.`,
      };
    }
    const value = exactChartNumber(measure);
    if (value === undefined || value < 0) {
      return {
        ok: false,
        message: `Row ${sourceRow + 1} has an unsupported measure.`,
      };
    }
    if (seen.has(categoryLabel))
      return {
        ok: false,
        message: `Category ${categoryLabel} occurs more than once.`,
      };
    seen.add(categoryLabel);
    bars.push({ category: categoryLabel, value, sourceRow });
  }
  bars.sort(
    (left, right) =>
      right.value - left.value || left.category.localeCompare(right.category),
  );
  return { ok: true, bars };
}
