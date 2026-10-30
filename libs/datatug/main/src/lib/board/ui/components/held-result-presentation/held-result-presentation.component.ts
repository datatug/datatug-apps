import { RouterLink, type UrlTree } from '@angular/router';
import { HeldResultControlsComponent } from './held-result-controls.component';
import {
  groupedDifferenceAvailable,
  orderGroupedBars,
  type GroupedBarOrder,
} from './grouped-bar-order';
import { prepareGroupedBars, type GroupedBars } from './grouped-bars';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Input,
  Output,
  EventEmitter,
  OnChanges,
  SimpleChanges,
  ViewChild,
  signal,
  computed,
} from '@angular/core';
import {
  LimitationHeaderComponent,
  chartEvidenceError,
  SourceRightsNoticeComponent,
  type Result,
  type BrowserPublicApiChartRecordset,
  type BrowserSqliteChartRecordset,
  type TypedValue,
} from '@sneat/datatug-semantic';

import type { FederatedQueryResult } from '../../../../queries/federated-query-executor';

export {
  prepareCategoryBars,
  type CategoryBarFields,
  type CategoryBar,
  type CategoryBarsResult,
} from './category-bars';
import {
  prepareCategoryBars,
  type CategoryBarFields,
  type CategoryBar,
  type CategoryBarsResult,
} from './category-bars';

/** Bar view and row inspection share the exact same Result input and never refetch. */
@Component({
  selector: 'sneat-datatug-held-result-presentation',
  standalone: true,
  imports: [
    LimitationHeaderComponent,
    SourceRightsNoticeComponent,
    HeldResultControlsComponent,
    RouterLink,
  ],
  templateUrl: './held-result-presentation.component.html',
  styleUrl: './held-result-presentation.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HeldResultPresentationComponent implements OnChanges {
  /** Where a row links to; a row without a target has no link. */
  @Input() rowHref?: (
    row: readonly { readonly value?: unknown }[],
    columns: readonly { readonly name: string }[],
  ) => UrlTree | undefined;
  @Input() result:
    | Result
    | FederatedQueryResult
    | BrowserPublicApiChartRecordset
    | BrowserSqliteChartRecordset
    | null = null;
  @Input() fields: CategoryBarFields | null = null;
  @Input() defaultView: 'chart' | 'grid' = 'chart';
  /** Parent owns the row/grid switch; bar clicks inspect this held snapshot in place. */
  @Input() chartOnly = false;
  /** The enclosing board card already supplies the visible title and purpose. */
  @Input() embedded = false;
  @Input() selectionEnabled = false;
  @Input() selectedCategory: string | null = null;
  @Output() readonly categorySelected = new EventEmitter<string>();
  @Output() readonly selectionCleared = new EventEmitter<void>();
  private readonly groupedData = signal<GroupedBars | null>(null);
  get grouped(): GroupedBars | null {
    return this.groupedData();
  }
  set grouped(value: GroupedBars | null) {
    this.groupedData.set(value);
  }
  readonly groupedOrder = signal<GroupedBarOrder>('country');
  readonly orderedGroups = computed(() => {
    const grouped = this.groupedData();
    return grouped ? orderGroupedBars(grouped, this.groupedOrder()) : [];
  });
  readonly differenceAvailable = computed(() => {
    const grouped = this.groupedData();
    return !!grouped && groupedDifferenceAvailable(grouped);
  });
  setGroupedOrder(value: string): void {
    const grouped = this.grouped;
    if (!grouped) return;
    try {
      orderGroupedBars(grouped, value as GroupedBarOrder);
      this.groupedOrder.set(value as GroupedBarOrder);
    } catch {
      /* Native options are bounded; refuse stale or forged values. */
    }
  }
  groupedError: string | null = null;
  readonly seriesColors = [
    '#1764c0',
    '#bf4f00',
    '#117c70',
    '#8b45a8',
    '#8c6800',
    '#ab3560',
    '#3d758c',
    '#625aaf',
  ];
  @Input() loading = false;
  @Input() error: string | null = null;

  get ovdbServerExecution(): boolean {
    return (
      !!this.result &&
      (('nativeDirect' in this.result && this.result.nativeDirect === true) ||
        ('nativeStream' in this.result && this.result.nativeStream === true))
    );
  }

  get publicApiReceipt() {
    return this.result &&
      'runtime' in this.result &&
      this.result.runtime === 'browser-public-api'
      ? this.result.publicApiReceipt
      : null;
  }

  get sqliteReceipt() {
    return this.result &&
      'runtime' in this.result &&
      this.result.runtime === 'browser-sqlite'
      ? this.result.sqliteReceipt
      : null;
  }

  readonly topN = signal(10);
  readonly view = signal<'chart' | 'grid'>('chart');
  readonly page = signal(0);
  readonly selectedRow = signal<number | null>(null);
  readonly pageSize = 25;
  readonly numberFormat = new Intl.NumberFormat();
  displayMeasure(value: number): string { return Number.isInteger(value) ? this.numberFormat.format(value) : String(value); }
  prepared: CategoryBarsResult | null = null;
  private focusSelectedDetails = false;

  @ViewChild('selectedDetails') set selectedDetails(
    ref: ElementRef<HTMLElement> | undefined,
  ) {
    if (ref && this.focusSelectedDetails) {
      this.focusSelectedDetails = false;
      ref.nativeElement.focus();
    }
  }

  groupedWidth(value: number): number {
    const span = (this.grouped?.maximum ?? 0) - (this.grouped?.minimum ?? 0);
    return span === 0 ? 0 : (Math.abs(value) / span) * 100;
  }
  groupedLeft(value: number): number {
    const span = (this.grouped?.maximum ?? 0) - (this.grouped?.minimum ?? 0);
    return span === 0
      ? 0
      : ((Math.min(0, value) - (this.grouped?.minimum ?? 0)) / span) * 100;
  }
  get bars(): readonly CategoryBar[] {
    return this.prepared?.ok ? this.prepared.bars.slice(0, this.topN()) : [];
  }

  get topNOptions(): readonly number[] {
    const count = this.prepared?.ok ? this.prepared.bars.length : 0;
    return [
      ...new Set([5, 10, 20, 50, 100].map((limit) => Math.min(count, limit))),
    ].filter(Boolean);
  }

  get maxValue(): number {
    return Math.max(0, ...this.bars.map((bar) => bar.value)) || 1;
  }

  get rows(): readonly (readonly TypedValue[])[] {
    return (
      this.result?.recordset.rows.slice(
        this.page() * this.pageSize,
        (this.page() + 1) * this.pageSize,
      ) ?? []
    );
  }

  get pageCount(): number {
    return Math.max(
      1,
      Math.ceil((this.result?.recordset.rows.length ?? 0) / this.pageSize),
    );
  }

  get selectedValues(): readonly TypedValue[] | null {
    const row = this.selectedRow();
    return row === null ? null : (this.result?.recordset.rows[row] ?? null);
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['result'] || changes['fields'] || changes['defaultView']) {
      const evidenceError =
        this.result &&
        'runtime' in this.result &&
        this.result.runtime === 'browser-sqlite'
          ? chartEvidenceError(this.result)
          : undefined;
      this.grouped = null;
      this.groupedError = null;
      if (this.result && this.fields?.series) {
        try {
          if (
            evidenceError ||
            this.result.truncated ||
            ('hasMore' in this.result && this.result.hasMore) ||
            ('complete' in this.result && !this.result.complete)
          )
            throw new Error(
              evidenceError ?? 'Grouped bars require a complete held result.',
            );
          this.grouped = prepareGroupedBars(
            this.result,
            this.fields.categoryColumn,
            this.fields.series,
          );
        } catch (error) {
          this.groupedError =
            error instanceof Error
              ? error.message
              : 'This grouped chart is unavailable.';
        }
      }
      if (this.grouped) {
        try {
          orderGroupedBars(this.grouped, this.groupedOrder());
        } catch {
          this.groupedOrder.set('country');
        }
      }
      this.prepared = this.fields?.series
        ? null
        : evidenceError && this.fields
          ? { ok: false, message: evidenceError }
          : this.result && this.fields
            ? prepareCategoryBars(this.result, this.fields)
            : null;
      this.view.set(
        (this.prepared?.ok || this.grouped) && this.defaultView !== 'grid'
          ? 'chart'
          : 'grid',
      );
      this.topN.set(
        Math.min(
          10,
          this.prepared?.ok ? Math.max(1, this.prepared.bars.length) : 10,
        ),
      );
      this.page.set(0);
      this.selectedRow.set(null);
      this.focusSelectedDetails = false;
    }
  }

  setTopN(event: Event): void {
    const requested = Number((event.target as HTMLSelectElement).value);
    if (this.topNOptions.includes(requested)) this.topN.set(requested);
  }

  selectRow(index: number): void {
    if (!this.result?.recordset.rows[index]) return;
    this.selectedRow.set(index);
    this.page.set(Math.floor(index / this.pageSize));
    if (!this.chartOnly) this.view.set('grid');
  }

  inspectBar(index: number): void {
    if (!this.result?.recordset.rows[index]) return;
    this.focusSelectedDetails = true;
    this.selectRow(index);
  }

  previousPage(): void {
    this.page.set(Math.max(0, this.page() - 1));
  }
  nextPage(): void {
    this.page.set(Math.min(this.pageCount - 1, this.page() + 1));
  }

  display(value: TypedValue): string {
    if (value.type === 'null') return '—';
    if (value.type === 'boolean') return value.value ? 'True' : 'False';
    return String(value.value);
  }
}
