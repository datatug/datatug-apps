import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of, Subject, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { renderedText } from '../../../testing/rendered-text.spec-helper';
import { QueriesService } from '../../../queries/queries.service';
import { ProjectLifecycleService } from '../../../project/lifecycle/project-lifecycle.service';
import {
  ProjectQueriesPreviewComponent,
  countProjectQueries,
} from './project-queries-preview.component';

const ref = {
  storeId: 'github.com',
  projectId: 'datatug-demo-project@datatug@demo-project-1',
};
const query = (id: string, createdAt = '2026-10-21T12:00:00Z') => ({
  id,
  title: id,
  createdAt,
  request: { queryType: 'SQL' },
});

async function create(getQueriesFolder: ReturnType<typeof vi.fn>, manage?: ReturnType<typeof vi.fn>) {
  await TestBed.configureTestingModule({
    imports: [ProjectQueriesPreviewComponent],
    providers: [
      provideRouter([]),
      { provide: QueriesService, useValue: { getQueriesFolder } },
      ...(manage ? [{provide: ProjectLifecycleService, useValue: {manage}}] : []),
    ],
  }).compileComponents();
  const fixture = TestBed.createComponent(ProjectQueriesPreviewComponent);
  fixture.componentRef.setInput('projectRef', ref);
  fixture.detectChanges();
  await fixture.whenStable();
  return fixture;
}
const titles = (element: HTMLElement) =>
  [...element.querySelectorAll('[data-testid^="saved-query-"]')].map((row) =>
    row.textContent?.trim(),
  );
const sort = async (
  fixture: Awaited<ReturnType<typeof create>>,
  value: string,
) => {
  fixture.nativeElement
    .querySelector('ion-segment')
    .dispatchEvent(new CustomEvent('ionChange', { detail: { value } }));
  await fixture.whenStable();
};
const reverse = async (fixture: Awaited<ReturnType<typeof create>>) => {
  fixture.nativeElement
    .querySelector('[data-testid="list-card-direction"]')
    .click();
  await fixture.whenStable();
};

describe('project query overview', () => {
  it('rejects old rendered rows after the project changes and fences management before writes', async () => {
    const manage = vi.fn().mockResolvedValue(undefined);
    const fixture = await create(vi.fn(() => of({id: '~', items: [query('customers')]})), manage);
    const page = fixture.componentInstance as unknown as {allQueries(): unknown[]; removeQuery(row: unknown): Promise<void>};
    const old = page.allQueries()[0];
    await page.removeQuery(old);
    const guard = manage.mock.calls[0][3].scopeCurrent;
    expect(guard()).toBe(true); manage.mockClear();
    fixture.componentRef.setInput('projectRef', {...ref, projectId: 'other'});
    expect(guard()).toBe(false);
    await page.removeQuery(old);
    expect(manage).not.toHaveBeenCalled();
  });
  it('defaults to creation date descending, supports both directions and both sorting tabs', async () => {
    const fixture = await create(
      vi.fn(() =>
        of({
          id: '~',
          items: [
            query('Alpha', '2026-01-01T00:00:00Z'),
            query('Zulu', '2026-03-01T00:00:00Z'),
            query('Bravo', '2026-02-01T00:00:00Z'),
          ],
        }),
      ),
    );
    expect(titles(fixture.nativeElement)).toEqual(['Zulu', 'Bravo', 'Alpha']);
    expect(fixture.nativeElement.textContent).not.toContain('Project queries');
    expect(fixture.nativeElement.textContent).not.toContain(
      'Reusable requests',
    );
    await reverse(fixture);
    expect(titles(fixture.nativeElement)).toEqual(['Alpha', 'Bravo', 'Zulu']);
    await sort(fixture, 'name');
    expect(titles(fixture.nativeElement)).toEqual(['Alpha', 'Bravo', 'Zulu']);
    await reverse(fixture);
    expect(titles(fixture.nativeElement)).toEqual(['Zulu', 'Bravo', 'Alpha']);
    expect(
      fixture.nativeElement.querySelectorAll('ion-segment-button ion-icon'),
    ).toHaveLength(2);
  });

  it('starts each sort field in its natural direction: names A→Z, dates newest first', async () => {
    const fixture = await create(
      vi.fn(() =>
        of({
          id: '~',
          items: [
            query('Alpha', '2026-01-01T00:00:00Z'),
            query('Zulu', '2026-03-01T00:00:00Z'),
            query('Bravo', '2026-02-01T00:00:00Z'),
          ],
        }),
      ),
    );
    // Default: Newest first. Switching to names must not carry the descending direction over (Z→A).
    await sort(fixture, 'name');
    expect(titles(fixture.nativeElement)).toEqual(['Alpha', 'Bravo', 'Zulu']);
    await reverse(fixture);
    expect(titles(fixture.nativeElement)).toEqual(['Zulu', 'Bravo', 'Alpha']);
    // Back to dates: newest first again, not oldest.
    await sort(fixture, 'newest');
    expect(titles(fixture.nativeElement)).toEqual(['Zulu', 'Bravo', 'Alpha']);
    const direction = fixture.nativeElement.querySelector(
      '[data-testid="list-card-direction"]',
    ) as HTMLElement;
    expect(direction.getAttribute('aria-label')).toBe(
      'Newest first. Reverse sort order',
    );
    const labels = [
      ...fixture.nativeElement.querySelectorAll('ion-segment-button ion-label'),
    ].map((label: Element) => label.textContent?.trim());
    expect(labels).toEqual(['Date', 'Name']);
  });

  it('sorts all recursive queries before taking the first 100 and retains exact paths', async () => {
    const items = Array.from({ length: 105 }, (_, i) =>
      query(
        `Query ${String(i).padStart(3, '0')}`,
        new Date(Date.UTC(2026, 0, i + 1)).toISOString(),
      ),
    );
    const folder = { id: '~', folders: [{ id: 'nested', items }] };
    const fixture = await create(vi.fn(() => of(folder)));
    expect(countProjectQueries(folder as never)).toBe(105);
    expect(titles(fixture.nativeElement)).toHaveLength(100);
    expect(titles(fixture.nativeElement)[0]).toBe('Query 104');
    expect(titles(fixture.nativeElement)[99]).toBe('Query 005');
    expect(fixture.nativeElement.textContent).toContain(
      'Showing 100 of 105 queries.',
    );
    expect(
      fixture.nativeElement
        .querySelector('a.query-row-main')
        .getAttribute('href'),
    ).toContain('nested%2FQuery%20104');
    await reverse(fixture);
    expect(titles(fixture.nativeElement)[0]).toBe('Query 000');
  });

  it('shows all 59 records without an inner total or heading', async () => {
    const fixture = await create(
      vi.fn(() =>
        of({
          id: '~',
          items: Array.from({ length: 59 }, (_, i) => query(`q-${i}`)),
        }),
      ),
    );
    expect(titles(fixture.nativeElement)).toHaveLength(59);
    expect(fixture.nativeElement.querySelector('ion-card-title')).toBeNull();
    expect(fixture.nativeElement.textContent).not.toContain('View all 59');
  });

  it.each([
    undefined,
    'invalid',
    '2026',
    '1',
    '2026-02-31T12:00:00Z',
    '0001-01-01T00:00:00Z',
  ])(
    'keeps a query without valid creation metadata (%s): undated, listed last, no date shown',
    async (createdAt) => {
      const fixture = await create(
        vi.fn(() =>
          of({
            id: '~',
            items: [
              { ...query('Undated A'), createdAt },
              query('Dated Z', '2026-01-01T00:00:00Z'),
              query('Dated Y', '2026-02-01T00:00:00Z'),
              { ...query('Undated B'), createdAt },
            ],
          }),
        ),
      );
      // Newest first puts the undated ones last, A-Z; the oldest-first direction keeps them last too.
      expect(titles(fixture.nativeElement)).toEqual([
        'Dated Y',
        'Dated Z',
        'Undated A',
        'Undated B',
      ]);
      await reverse(fixture);
      expect(titles(fixture.nativeElement)).toEqual([
        'Dated Z',
        'Dated Y',
        'Undated A',
        'Undated B',
      ]);
      expect(fixture.nativeElement.querySelector('[role="alert"]')).toBeNull();
    },
  );

  it('reuses the parent query source without issuing a second folder request', async () => {
    const get = vi.fn(() => of({ id: '~', items: [] }));
    const fixture = await create(get);
    get.mockClear();
    fixture.componentRef.setInput(
      'querySource',
      of({ id: '~', items: [query('Shared source')] }),
    );
    fixture.componentRef.setInput('projectRef', {
      ...ref,
      projectId: 'another',
    });
    await fixture.whenStable();
    expect(get).not.toHaveBeenCalled();
    expect(titles(fixture.nativeElement)).toEqual(['Shared source']);
  });

  it('handles empty, error and stale responses without leaking old project rows', async () => {
    const pending = new Subject<unknown>();
    const get = vi
      .fn()
      .mockReturnValueOnce(pending)
      .mockReturnValueOnce(of({ id: '~', items: [] }))
      .mockReturnValueOnce(throwError(() => new Error('offline')));
    const fixture = await create(get);
    fixture.componentRef.setInput('projectRef', {
      ...ref,
      projectId: 'second',
    });
    fixture.detectChanges();
    await fixture.whenStable();
    pending.next({ id: '~', items: [query('stale')] });
    await fixture.whenStable();
    expect(fixture.nativeElement.innerHTML).toContain('No shared queries');
    expect(titles(fixture.nativeElement)).toHaveLength(0);
    fixture.componentRef.setInput('projectRef', { ...ref, projectId: 'third' });
    fixture.detectChanges();
    await fixture.whenStable();
    expect(
      fixture.nativeElement.querySelector('[role="status"]'),
    ).not.toBeNull();
  });

  it('heads the card with a Queries link to the full Queries page and filters rows client-side', async () => {
    const fixture = await create(
      vi.fn(() =>
        of({
          id: '~',
          items: [query('Chinook customers'), query('Northwind orders')],
          folders: [{ id: 'sub', items: [query('Chinook invoices')] }],
        }),
      ),
    );
    const el: HTMLElement = fixture.nativeElement;
    const link = el.querySelector('ion-item-divider h2 a');
    expect(link?.textContent?.trim()).toBe('Queries');
    expect(link?.getAttribute('href')).toBe(
      '/project/github.com/datatug/datatug-demo-project/demo-project-1/-/queries',
    );
    el.querySelector('ion-input')?.dispatchEvent(
      new CustomEvent('ionInput', { detail: { value: 'chinook' } }),
    );
    await fixture.whenStable();
    expect(titles(el).sort()).toEqual([
      'Chinook customers',
      'Chinook invoices',
    ]);
    el.querySelector('ion-input')?.dispatchEvent(
      new CustomEvent('ionInput', { detail: { value: 'nothing-like-this' } }),
    );
    await fixture.whenStable();
    expect(titles(el)).toHaveLength(0);
    expect(renderedText(el)).toContain('No queries match “nothing-like-this”.');
  });

  it('shows the total in the title badge', async () => {
    const fixture = await create(
      vi.fn(() => of({ id: '~', items: [query('A'), query('B'), query('C')] })),
    );
    expect(
      fixture.nativeElement.querySelector('[data-testid="list-card-count"]')
        ?.textContent,
    ).toBe('3');
  });

  it('breaks creation-date ties A-Z and keeps newest first', async () => {
    const fixture = await create(
      vi.fn(() =>
        of({
          id: '~',
          items: [
            query('Zed', '2026-02-01T00:00:00Z'),
            query('Able', '2026-02-01T00:00:00Z'),
            query('Newest', '2026-05-01T00:00:00Z'),
          ],
        }),
      ),
    );
    expect(titles(fixture.nativeElement)).toEqual(['Newest', 'Able', 'Zed']);
  });

  describe('as the Queries page list', () => {
    const many = Array.from({ length: 60 }, (_, i) =>
      query(
        `Query ${String(i).padStart(2, '0')}`,
        new Date(Date.UTC(2026, 0, i + 1)).toISOString(),
      ),
    );

    async function pageList(items: unknown[]) {
      const fixture = await create(vi.fn(() => of({ id: '~', items })));
      fixture.componentRef.setInput('limit', 50);
      fixture.componentRef.setInput('showAllButton', true);
      fixture.componentRef.setInput('linkToPage', false);
      fixture.componentRef.setInput('typeChips', true);
      fixture.detectChanges();
      await fixture.whenStable();
      return fixture;
    }

    it('lists the newest 50 with a Show all button that reveals the rest, and no title link', async () => {
      const fixture = await pageList(many);
      const el: HTMLElement = fixture.nativeElement;
      expect(titles(el)).toHaveLength(50);
      expect(titles(el)[0]).toBe('Query 59');
      expect(el.querySelector('ion-item-divider h2 a')).toBeNull();
      expect(el.textContent).toContain('Showing 50 of 60 queries.');
      expect(el.querySelector('.query-limit a')).toBeNull();
      (
        el.querySelector('[data-testid="queries-show-all"]') as HTMLElement
      ).click();
      fixture.detectChanges();
      await fixture.whenStable();
      expect(titles(el)).toHaveLength(60);
      expect(el.querySelector('[data-testid="queries-show-all"]')).toBeNull();
    });

    it('offers each query type as a chip and narrows the list to the chosen types', async () => {
      const fixture = await pageList([
        query('Sql one'),
        { ...query('Http one'), request: { queryType: 'HTTP' } },
        query('Sql two'),
      ]);
      const el: HTMLElement = fixture.nativeElement;
      const chips = () =>
        [
          ...el.querySelectorAll('sneat-datatug-selectable-chips ion-chip'),
        ] as HTMLElement[];
      expect(chips().map((c) => c.textContent?.trim())).toEqual([
        'HTTP',
        'SQL',
      ]);
      chips()[0].click();
      fixture.detectChanges();
      await fixture.whenStable();
      expect(titles(el)).toEqual(['Http one']);
      chips()[1].click();
      fixture.detectChanges();
      await fixture.whenStable();
      expect(titles(el)).toHaveLength(3);
    });

    it('merges personal queries into the flat list, marks them and does not repeat shared ids', async () => {
      const get = vi.fn((_ref, _path, root) =>
        of(
          root === 'personal'
            ? {
                id: 'user:me',
                items: [
                  query('Mine', '2026-06-01T00:00:00Z'),
                  query('Shared one'),
                ],
              }
            : { id: '~', items: [query('Shared one')] },
        ),
      );
      const fixture = await create(get);
      fixture.componentRef.setInput('includePersonal', true);
      fixture.detectChanges();
      await fixture.whenStable();
      const el: HTMLElement = fixture.nativeElement;
      expect(titles(el)).toEqual(['Shared one', 'Mine']);
      expect(el.querySelectorAll('ion-badge').length).toBeGreaterThan(0);
      expect(renderedText(el)).toContain('Personal');
    });

    it('keeps the personal rows when the list is retried for the same project', async () => {
      const get = vi.fn((_ref, _path, root) =>
        of(
          root === 'personal'
            ? { id: 'user:me', items: [query('Mine')] }
            : { id: '~', items: [query('Shared one')] },
        ),
      );
      const fixture = await create(get);
      fixture.componentRef.setInput('includePersonal', true);
      fixture.detectChanges();
      await fixture.whenStable();
      expect(titles(fixture.nativeElement)).toContain('Mine');
      (fixture.componentInstance as unknown as { retry(): void }).retry();
      fixture.detectChanges();
      await fixture.whenStable();
      expect(titles(fixture.nativeElement).sort()).toEqual([
        'Mine',
        'Shared one',
      ]);
    });

    it('lists only shared queries when personal ones cannot be read', async () => {
      const get = vi.fn((_ref, _path, root) =>
        root === 'personal'
          ? throwError(() => new Error('no agent'))
          : of({ id: '~', items: [query('Shared one')] }),
      );
      const fixture = await create(get);
      fixture.componentRef.setInput('includePersonal', true);
      fixture.detectChanges();
      await fixture.whenStable();
      expect(titles(fixture.nativeElement)).toEqual(['Shared one']);
    });

    it('keeps the typed filter when the list is retried for the same project', async () => {
      const fixture = await create(
        vi.fn(() => of({ id: '~', items: [query('Alpha'), query('Beta')] })),
      );
      fixture.componentInstance.filter.set('alp');
      fixture.componentRef.setInput('projectRef', { ...ref });
      fixture.detectChanges();
      await fixture.whenStable();
      expect(fixture.componentInstance.filter()).toBe('alp');
      fixture.componentRef.setInput('projectRef', {
        ...ref,
        projectId: 'other',
      });
      fixture.detectChanges();
      expect(fixture.componentInstance.filter()).toBe('');
    });

    it('shows no type chips when every query has the same type', async () => {
      const fixture = await pageList([query('A'), query('B')]);
      expect(
        fixture.nativeElement.querySelector('sneat-datatug-selectable-chips'),
      ).toBeNull();
    });
  });
});
