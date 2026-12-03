import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { ColDef } from 'ag-grid-community';
import { ResultsGridComponent } from '../../components/results-grid/results-grid.component';
import {
  resultColumnDef,
  type GridCell,
  type GridRow,
} from '../../components/results-grid/results-grid-columns';
import type { PreviewColumn } from '../pipelines.models';

/** One item of a stream as a grid cell: `null` stays null, a nested value shows as its JSON. */
export function previewCell(value: unknown): GridCell {
  if (value === null || value === undefined) return null;
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

/** Items of a port or rows of a dataset as rows of the grid; an item that is not an object has the column `value`. */
export function previewRows(
  columns: readonly PreviewColumn[],
  items: readonly unknown[],
): GridRow[] {
  return items.map((item) => {
    const record =
      item && typeof item === 'object' && !Array.isArray(item)
        ? (item as Record<string, unknown>)
        : undefined;
    return Object.fromEntries(
      columns.map((column, index) => [
        `c${index}`,
        previewCell(record ? record[column.name] : index === 0 ? item : null),
      ]),
    );
  });
}

/**
 * Items of a stream in the one results grid of the app (sorting, filters, export). Loaded with the first
 * preview, so the designer does not pay for the grid until someone looks at rows.
 */
@Component({
  selector: 'sneat-datatug-pipeline-rows-grid',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ResultsGridComponent],
  template: `
    <sneat-datatug-results-grid
      [columnDefs]="columnDefs()"
      [rowData]="rows()"
      [exportName]="exportName()"
      [snapshotKey]="snapshotKey()"
      analyticsScope="Analytics use the rows shown here"
    />
  `,
  styles: `
    :host {
      display: block;
      height: 100%;
      min-height: 160px;
    }
  `,
})
export class PipelineRowsGridComponent {
  readonly columns = input.required<readonly PreviewColumn[]>();
  readonly items = input.required<readonly unknown[]>();
  readonly exportName = input('preview');
  readonly snapshotKey = input<unknown>(undefined);

  protected readonly columnDefs = computed<ColDef<GridRow>[]>(() =>
    this.columns().map((column, index) =>
      resultColumnDef({ name: column.name, type: column.type }, `c${index}`),
    ),
  );
  protected readonly rows = computed(() =>
    previewRows(this.columns(), this.items()),
  );
}
