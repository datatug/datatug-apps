import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  ActivatedRoute,
  Router,
  convertToParamMap,
  provideRouter,
} from '@angular/router';
import { describe, expect, it, vi } from 'vitest';
import { ListCardComponent } from './list-card.component';
import { ListSortDirection, SORT_BY_NAME, SORT_BY_NEWEST } from './list-sort';

@Component({
  imports: [ListCardComponent],
  template: `
    <sneat-datatug-list-card
      cardTitle="Boards"
      filterNoun="boards"
      [titleHref]="href()"
      [filterable]="filterable()"
      [count]="count()"
      [matchCount]="matchCount()"
      [sortOptions]="options()"
      [hideSort]="hideSort()"
      [syncUrl]="syncUrl()"
      [(filter)]="filter"
      [(sort)]="sort"
      [(direction)]="direction"
    >
      <p class="controls">Controls</p>
      <p class="body" listRows>Body</p>
    </sneat-datatug-list-card>
  `,
})
class HostComponent {
  readonly href = signal<string | undefined>('/project/x/boards');
  readonly filterable = signal(true);
  readonly count = signal<number | undefined>(3);
  readonly matchCount = signal<number | undefined>(3);
  readonly options = signal([SORT_BY_NAME]);
  readonly syncUrl = signal(false);
  readonly hideSort = signal(false);
  readonly filter = signal('');
  readonly sort = signal(SORT_BY_NAME.id);
  readonly direction = signal<ListSortDirection>('asc');
}

async function create(
  queryParams: Record<string, string> = {},
  setup?: (host: HostComponent) => void,
) {
  await TestBed.configureTestingModule({
    imports: [HostComponent],
    providers: [
      provideRouter([]),
      {
        provide: ActivatedRoute,
        useValue: {
          snapshot: { queryParamMap: convertToParamMap(queryParams) },
        },
      },
    ],
  }).compileComponents();
  const fixture = TestBed.createComponent(HostComponent);
  setup?.(fixture.componentInstance);
  fixture.detectChanges();
  await fixture.whenStable();
  return fixture;
}

describe('ListCardComponent', () => {
  it('is an ion-card whose first child is the standard light divider, with a linked title and a count badge', async () => {
    const el: HTMLElement = (await create()).nativeElement;
    const card = el.querySelector('ion-card');
    expect(card?.firstElementChild?.tagName).toBe('ION-ITEM-DIVIDER');
    expect(card?.firstElementChild?.getAttribute('color')).toBe('light');
    const link = el.querySelector('h2 a');
    expect(link?.textContent?.trim()).toBe('Boards');
    expect(link?.getAttribute('href')).toBe('/project/x/boards');
    expect(
      el.querySelector('[data-testid="list-card-count"]')?.textContent,
    ).toBe('3');
    expect(el.querySelector('.body')).not.toBeNull();
  });

  it('keeps title, filter and sort in the one header row', async () => {
    const el: HTMLElement = (await create()).nativeElement;
    const row = el.querySelector('ion-item-divider .header-row');
    expect(row?.querySelector('.title')).not.toBeNull();
    expect(row?.querySelector('ion-input.filter')).not.toBeNull();
    expect(
      row?.querySelector('.sort [data-testid="list-card-direction"]'),
    ).not.toBeNull();
  });

  it('shows the title without a link when the page has no exact address', async () => {
    const fixture = await create();
    fixture.componentInstance.href.set('/');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('h2 a')).toBeNull();
    expect(fixture.nativeElement.querySelector('h2').textContent).toContain(
      'Boards',
    );
  });

  it('omits the filter when not filterable and the count while loading', async () => {
    const fixture = await create({}, (host) => {
      host.filterable.set(false);
      host.count.set(undefined);
    });
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('ion-input')).toBeNull();
    expect(el.querySelector('[data-testid="list-card-count"]')).toBeNull();
  });

  it('writes the typed filter back to the bound model (clearing too)', async () => {
    const fixture = await create();
    const input = fixture.nativeElement.querySelector('ion-input');
    input.dispatchEvent(
      new CustomEvent('ionInput', { detail: { value: 'ab' } }),
    );
    expect(fixture.componentInstance.filter()).toBe('ab');
    input.dispatchEvent(
      new CustomEvent('ionInput', { detail: { value: null } }),
    );
    expect(fixture.componentInstance.filter()).toBe('');
  });

  it('replaces the content with a no-matches state when the filter excludes every row', async () => {
    const fixture = await create();
    const host = fixture.componentInstance;
    host.filter.set('zzz');
    host.matchCount.set(0);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('.body')).toBeNull();
    // Controls, create rows and the like are not rows: they stay.
    expect(el.querySelector('.controls')).not.toBeNull();
    // Ionic's scoped-slot patch hides light-DOM text from `textContent` in jsdom.
    expect(
      el.querySelector('[data-testid="list-card-no-matches"]')?.innerHTML,
    ).toContain('No boards match “zzz”.');
    const clear = el.querySelector(
      '[data-testid="list-card-no-matches"] ion-button',
    ) as HTMLElement;
    clear.click();
    host.matchCount.set(3);
    fixture.detectChanges();
    expect(host.filter()).toBe('');
    expect(el.querySelector('.body')).not.toBeNull();
  });

  it('does not claim no matches when there are no rows at all', async () => {
    const fixture = await create();
    const host = fixture.componentInstance;
    host.filter.set('zzz');
    host.count.set(0);
    host.matchCount.set(0);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.body')).not.toBeNull();
  });

  it('toggles the direction and words it from the active ordering', async () => {
    const fixture = await create();
    const button = fixture.nativeElement.querySelector(
      '[data-testid="list-card-direction"]',
    ) as HTMLElement;
    expect(button.textContent?.trim()).toBe('A–Z');
    button.click();
    fixture.detectChanges();
    expect(fixture.componentInstance.direction()).toBe('desc');
    expect(button.textContent?.trim()).toBe('Z–A');
  });

  it('offers a segment for several orderings and starts a chosen one in its natural direction', async () => {
    const fixture = await create({}, (host) =>
      host.options.set([SORT_BY_NEWEST, SORT_BY_NAME] as never),
    );
    const host = fixture.componentInstance;
    host.sort.set(SORT_BY_NEWEST.id);
    host.direction.set('desc');
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelectorAll('ion-segment-button')).toHaveLength(2);
    expect(
      el
        .querySelector('[data-testid="list-card-direction"]')
        ?.textContent?.trim(),
    ).toBe('Newest first');
    el.querySelector('ion-segment')?.dispatchEvent(
      new CustomEvent('ionChange', { detail: { value: SORT_BY_NAME.id } }),
    );
    fixture.detectChanges();
    expect(host.sort()).toBe(SORT_BY_NAME.id);
    expect(host.direction()).toBe('asc');
    // An unknown or unchanged ordering is ignored.
    el.querySelector('ion-segment')?.dispatchEvent(
      new CustomEvent('ionChange', { detail: { value: 'nope' } }),
    );
    expect(host.sort()).toBe(SORT_BY_NAME.id);
  });

  it('can hide the sort controls while keeping the options', async () => {
    const fixture = await create();
    expect(fixture.nativeElement.querySelector('.sort')).not.toBeNull();
    fixture.componentInstance.hideSort.set(true);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.sort')).toBeNull();
  });

  it('shows no sort controls without sort options', async () => {
    const fixture = await create({}, (host) => host.options.set([]));
    expect(fixture.nativeElement.querySelector('.sort')).toBeNull();
  });

  describe('URL sync', () => {
    it('restores filter, sort and dir from the URL', async () => {
      const fixture = await create(
        { filter: 'abc', sort: 'newest', dir: 'asc' },
        (host) => {
          host.syncUrl.set(true);
          host.options.set([SORT_BY_NEWEST, SORT_BY_NAME] as never);
          host.sort.set(SORT_BY_NEWEST.id);
        },
      );
      const host = fixture.componentInstance;
      expect(host.filter()).toBe('abc');
      expect(host.sort()).toBe('newest');
      expect(host.direction()).toBe('asc');
    });

    it('leaves the URL alone when it already matches the state', async () => {
      const fixture = await create({}, (host) => host.syncUrl.set(true));
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate');
      fixture.detectChanges();
      await fixture.whenStable();
      expect(navigate).not.toHaveBeenCalled();
    });

    it('writes a changed filter and non-default direction, omitting defaults', async () => {
      const fixture = await create({}, (host) => host.syncUrl.set(true));
      const navigate = vi
        .spyOn(TestBed.inject(Router), 'navigate')
        .mockResolvedValue(true);
      const host = fixture.componentInstance;
      host.filter.set(' tidy ');
      host.direction.set('desc');
      fixture.detectChanges();
      await fixture.whenStable();
      expect(navigate).toHaveBeenCalledWith(
        [],
        expect.objectContaining({
          queryParams: { filter: 'tidy', sort: null, dir: 'desc' },
          queryParamsHandling: 'merge',
          replaceUrl: true,
        }),
      );
    });

    it('does not write the default ordering when the options arrive after the first render', async () => {
      const fixture = await create({}, (host) => {
        host.syncUrl.set(true);
        host.options.set([]);
        host.sort.set(SORT_BY_NEWEST.id);
        host.direction.set('desc');
      });
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate');
      fixture.componentInstance.options.set([
        SORT_BY_NEWEST,
        SORT_BY_NAME,
      ] as never);
      fixture.detectChanges();
      await fixture.whenStable();
      expect(navigate).not.toHaveBeenCalled();
    });

    it('keeps a sort restored from the URL even before its option is known', async () => {
      const fixture = await create({ sort: 'name' }, (host) => {
        host.syncUrl.set(true);
        host.options.set([]);
        host.sort.set(SORT_BY_NEWEST.id);
        host.direction.set('desc');
      });
      const host = fixture.componentInstance;
      expect(host.sort()).toBe('name');
      host.options.set([SORT_BY_NEWEST, SORT_BY_NAME] as never);
      fixture.detectChanges();
      expect(host.sort()).toBe('name');
    });

    it('does nothing when URL sync is off', async () => {
      const fixture = await create({ filter: 'abc' });
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate');
      fixture.componentInstance.filter.set('x');
      fixture.detectChanges();
      await fixture.whenStable();
      expect(fixture.componentInstance.filter()).toBe('x');
      expect(navigate).not.toHaveBeenCalled();
    });
  });
});
