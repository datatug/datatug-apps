import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  model,
  untracked,
} from '@angular/core';
import { ActivatedRoute, Router, RouterLink, UrlTree } from '@angular/router';
import {
  IonBadge,
  IonButton,
  IonCard,
  IonIcon,
  IonInput,
  IonItem,
  IonItemDivider,
  IonLabel,
  IonList,
  IonSegment,
  IonSegmentButton,
  IonSelect,
  IonSelectOption,
} from '@ionic/angular';
import {
  ListSortDirection,
  ListSortOption,
  sortDirectionIcon,
} from './list-sort';

const PARAM_FILTER = 'filter';
const PARAM_SORT = 'sort';
const PARAM_DIRECTION = 'dir';

/**
 * A card for a filterable, sortable list. The header is the standard `ion-item-divider color="light"`: title (an
 * optional link to the list's full page) with a count badge, a filter input and the sort controls on ONE line on wide
 * screens; below 768px the filter wraps to a full-width second row of the same header. The rows are projected (an
 * `ion-list`); when the filter excludes every row the card shows its own "no matches" state in their place.
 *
 * Generic: knows nothing about what the rows are. The consumer applies `filter()`, `sort()` and `direction()` to its
 * data (and keeps its own `@empty` for "no items at all"), and reports `count` (all rows) and `matchCount` (rows
 * left after filtering) so the card can word the count and the no-matches state.
 *
 * Projection: `[listRows]` (the rows' `ion-list`) is what the no-matches state replaces; `[listFooter]` follows it; anything
 * else (controls, a create row, loading or error rows) is always shown, before the rows.
 *
 * `syncUrl` mirrors the three models into the `filter`, `sort` and `dir` query parameters (replacing the history entry), and
 * restores them on load; values equal to the defaults are left out of the URL. Only ONE card per page may use it (the
 * parameter names are shared).
 */
@Component({
  selector: 'sneat-datatug-list-card',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    IonBadge,
    IonButton,
    IonCard,
    IonIcon,
    IonInput,
    IonItem,
    IonItemDivider,
    IonLabel,
    IonList,
    IonSegment,
    IonSegmentButton,
    IonSelect,
    IonSelectOption,
  ],
  template: `
    <ion-card [attr.data-testid]="testId()" class="list-card">
      <ion-item-divider color="light">
        <div class="header-row">
          <ion-label class="title">
            <h2>
              @if (link(); as href) {
                <a [routerLink]="href" data-testid="list-card-title-link">{{
                  cardTitle()
                }}</a>
              } @else {
                {{ cardTitle() }}
              }
              @if (count() !== undefined) {
                <ion-badge
                  color="medium"
                  class="count"
                  data-testid="list-card-count"
                  [attr.aria-label]="count() + ' ' + filterNoun()"
                  >{{ count() }}</ion-badge
                >
              }
            </h2>
          </ion-label>
          @if (filterable()) {
            <ion-input
              class="filter"
              fill="outline"
              [clearInput]="true"
              [placeholder]="'Filter ' + filterNoun()"
              [attr.aria-label]="'Filter ' + filterNoun()"
              [value]="filter()"
              (ionInput)="filter.set($any($event).detail.value ?? '')"
            />
          }
          <ng-content select="[listHeader]" />
          @if (sortOptions().length && !hideSort()) {
            <div
              class="sort"
              role="group"
              [attr.aria-label]="'Sort ' + filterNoun()"
            >
              @if (sortOptions().length > 1 && sortAsSelect()) {
                <ion-select label="Sort by" interface="popover" [value]="activeSort()?.id" (ionChange)="chooseSort($event.detail.value)">
                  @for (option of sortOptions(); track option.id) {
                    <ion-select-option [value]="option.id">{{ option.label }}</ion-select-option>
                  }
                </ion-select>
              } @else if (sortOptions().length > 1) {
                <ion-segment
                  class="sort-segment"
                  [value]="activeSort()?.id"
                  (ionChange)="chooseSort($event.detail.value)"
                >
                  @for (option of sortOptions(); track option.id) {
                    <ion-segment-button
                      [value]="option.id"
                      [attr.value]="option.id"
                      layout="icon-start"
                      [attr.aria-label]="'Sort by ' + option.label"
                      [title]="'Sort by ' + option.label"
                    >
                      @if (option.icon) {
                        <ion-icon [icon]="option.icon" aria-hidden="true" />
                      }
                      <ion-label>{{ option.label }}</ion-label>
                    </ion-segment-button>
                  }
                </ion-segment>
              }
              <ion-button
                class="direction"
                fill="clear"
                size="small"
                color="medium"
                data-testid="list-card-direction"
                (click)="toggleDirection()"
                [attr.aria-label]="directionLabel() + '. Reverse sort order'"
                [title]="directionLabel()"
              >
                <ion-icon
                  slot="start"
                  [icon]="directionIcon()"
                  aria-hidden="true"
                />
                {{ directionLabel() }}
              </ion-button>
            </div>
          }
          <ng-content select="[listActions]" />
        </div>
      </ion-item-divider>
      <!-- Controls, create rows and loading/error rows stay; only the rows go when the filter excludes them all. -->
      <ng-content />
      @if (noMatches()) {
        <ion-list>
          <ion-item lines="none" data-testid="list-card-no-matches">
            <ion-label color="medium"
              >No {{ filterNoun() }} match “{{ filter().trim() }}”.</ion-label
            >
            <ion-button
              slot="end"
              fill="clear"
              size="small"
              (click)="filter.set('')"
              >Clear filter</ion-button
            >
          </ion-item>
        </ion-list>
      } @else {
        <ng-content select="[listRows]" />
      }
      <ng-content select="[listFooter]" />
    </ion-card>
  `,
  styles: `
    :host {
      display: block;
    }
    ion-card {
      margin-inline: var(--datatug-card-inset, 16px);
      margin-block: 8px 16px;
    }
    .header-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 4px 12px;
      width: 100%;
      padding-block: 4px;
    }
    .title {
      flex: 0 0 auto;
      margin: 0;
    }
    .title h2 {
      margin: 0;
      font-size: 1rem;
      font-weight: 600;
    }
    .title a {
      color: var(--ion-color-primary);
      text-decoration: none;
    }
    .title a:hover,
    .title a:focus-visible {
      text-decoration: underline;
    }
    .count {
      margin-inline-start: 6px;
      vertical-align: middle;
    }
    .filter {
      flex: 1 1 14rem;
      min-width: 10rem;
      max-width: 26rem;
      min-height: 36px;
      --padding-start: 10px;
      --padding-end: 4px;
    }
    .sort {
      display: flex;
      align-items: center;
      gap: 4px;
      margin-inline-start: auto;
    }
    .sort-segment {
      display: inline-flex;
      width: auto;
      flex: 0 0 auto;
    }
    .sort-segment ion-segment-button {
      flex: 0 0 auto;
      width: auto;
      min-width: 0;
      max-width: none;
      min-height: 36px;
      --padding-start: 10px;
      --padding-end: 10px;
      font-size: 0.75rem;
      text-transform: none;
    }
    .direction {
      flex-shrink: 0;
      white-space: nowrap;
      margin: 0;
      text-transform: none;
      letter-spacing: 0;
    }
    @media (max-width: 767px) {
      .filter {
        order: 3;
        flex: 1 1 100%;
        max-width: none;
      }
      .sort-segment ion-segment-button {
        --padding-start: 6px;
        --padding-end: 6px;
      }
    }
  `,
})
export class ListCardComponent {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  readonly cardTitle = input.required<string>();
  /** The list's full page; the root (`/`, "no exact address") renders the title without a link. */
  readonly titleHref = input<string | UrlTree | undefined>(undefined);
  /** All rows before filtering; shown in the badge. Leave undefined while loading. */
  readonly count = input<number | undefined>(undefined);
  /** Rows left after filtering; the card shows "no matches" when it is 0 while `count` is not. */
  readonly matchCount = input<number | undefined>(undefined);
  readonly filterable = input(true);
  /** Plural noun for the filter placeholder and the no-matches text, e.g. "boards". */
  readonly filterNoun = input('items');
  readonly sortOptions = input<readonly ListSortOption[]>([]);
  /** Hide the sort controls (while loading, or when there is nothing to sort) without losing the options. */
  readonly hideSort = input(false);
  readonly testId = input<string | undefined>(undefined);
  /** Mirror filter, sort and direction in the `filter`, `sort` and `dir` query parameters. */
  readonly syncUrl = input(false);
  readonly sortAsSelect = input(false);

  readonly filter = model('');
  /** The id of the active {@link ListSortOption}; an unknown id means the first option. */
  readonly sort = model('');
  readonly direction = model<ListSortDirection>('asc');

  protected readonly link = computed(() => {
    const href = this.titleHref();
    return href && href.toString() !== '/' ? href : undefined;
  });
  protected readonly activeSort = computed((): ListSortOption | undefined => {
    const options = this.sortOptions();
    return options.find((o) => o.id === this.sort()) ?? options[0];
  });
  protected readonly directionLabel = computed(() => {
    const option = this.activeSort();
    if (!option) return '';
    return this.direction() === 'asc' ? option.ascLabel : option.descLabel;
  });
  protected readonly directionIcon = computed(() =>
    sortDirectionIcon(this.direction()),
  );
  protected readonly noMatches = computed(
    () =>
      !!this.filter().trim() &&
      (this.count() ?? 0) > 0 &&
      this.matchCount() === 0,
  );

  private urlRestored = false;
  private defaultSort = '';
  private defaultDirection: ListSortDirection = 'asc';

  constructor() {
    effect(() => {
      if (!this.syncUrl() || this.urlRestored) return;
      this.urlRestored = true;
      untracked(() => this.restoreFromUrl());
    });
    effect(() => {
      const params = {
        [PARAM_FILTER]: this.filter().trim() || null,
        [PARAM_SORT]: this.sort() !== this.defaultSort ? this.sort() : null,
        [PARAM_DIRECTION]: this.directionParam(),
      };
      if (!this.syncUrl() || !this.urlRestored) return;
      untracked(() => this.writeToUrl(params));
    });
  }

  /** The `dir` parameter: only when the direction differs from what the active ordering starts in. */
  private directionParam(): ListSortDirection | null {
    const option = this.sortOptions().find((o) => o.id === this.sort());
    const wanted =
      this.sort() === this.defaultSort
        ? this.defaultDirection
        : (option?.defaultDirection ?? 'asc');
    return this.direction() === wanted ? null : this.direction();
  }

  private restoreFromUrl(): void {
    this.defaultSort = this.sort();
    this.defaultDirection = this.direction();
    const params = this.route.snapshot?.queryParamMap;
    const q = params?.get(PARAM_FILTER);
    if (q) this.filter.set(q);
    // The options may not be known yet (a list still loading): an unknown id falls back to the first ordering.
    const sort = params?.get(PARAM_SORT);
    if (sort) {
      this.sort.set(sort);
      const option = this.sortOptions().find((o) => o.id === sort);
      if (option) this.direction.set(option.defaultDirection);
    }
    const dir = params?.get(PARAM_DIRECTION);
    if (dir === 'asc' || dir === 'desc') this.direction.set(dir);
  }

  private writeToUrl(params: Record<string, string | null | undefined>): void {
    const current = this.route.snapshot?.queryParamMap;
    const changed = Object.entries(params).some(
      ([name, value]) => (current?.get(name) ?? null) !== (value ?? null),
    );
    if (!changed) return;
    this.router
      .navigate([], {
        relativeTo: this.route,
        queryParams: params,
        queryParamsHandling: 'merge',
        preserveFragment: true,
        replaceUrl: true,
      })
      .catch(() => undefined);
  }

  protected chooseSort(value: unknown): void {
    const option = this.sortOptions().find((o) => o.id === value);
    if (!option || option.id === this.activeSort()?.id) return;
    this.sort.set(option.id);
    this.direction.set(option.defaultDirection);
  }

  protected toggleDirection(): void {
    this.direction.update((d) => (d === 'asc' ? 'desc' : 'asc'));
  }
}
