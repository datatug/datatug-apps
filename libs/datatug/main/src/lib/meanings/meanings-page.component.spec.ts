import { CopyToCloudButtonComponent } from '../project/new-project/copy-to-cloud-button.component';
import { NewProjectService } from '../project/new-project/new-project.service';
import { signal } from '@angular/core';
import { AgentContextService } from '@sneat/datatug-semantic';
import { SneatAuthStateService } from '@sneat/auth-core';
import { By } from '@angular/platform-browser';
import type { IProjectRef } from '../core/project-context';
import { TestBed } from '@angular/core/testing';
import {
  ActivatedRoute,
  convertToParamMap,
  provideRouter,
  Router,
  RouterLink,
} from '@angular/router';
import { BehaviorSubject, of, Subject, throwError, tap } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MeaningsPageComponent } from './meanings-page.component';
import { ProjectMeaningsService } from './project-meanings.service';
import { DatatugNavContextService } from '../services/nav/datatug-nav-context.service';
import type { ProjectMeaningsCatalog } from './project-meanings-contract';

const ref = { storeId: 'firestore', spaceID: 's1', projectId: 'p1' };
const catalog: ProjectMeaningsCatalog = {
  version: 1,
  scope: { storage: 'firestore', spaceID: 's1', project: 'p1' },
  revision: 'r1',
  writable: true,
  referencesComplete: true,
  entities: [
    {
      documentId: 'project',
      conceptId: 'customer',
      name: 'Customer',
      description: 'A buyer',
      origin: 'project',
      resources: [],
      fields: [
        {
          documentId: 'project',
          conceptId: 'customer-id',
          name: 'Customer ID',
          description: 'Buyer identifier',
          resources: [],
        },
      ],
    },
  ],
};
describe('Meanings page route, mutation and zoneless lifecycle', () => {
  let params: BehaviorSubject<ReturnType<typeof convertToParamMap>>,
    data: BehaviorSubject<{ meaningMode: string }>,
    project: BehaviorSubject<{ ref: IProjectRef }>;
  const service = {
    catalog: vi.fn(),
    discovery: vi.fn(),
    entityFiles: vi.fn(),
    change: vi.fn(),
    refForCatalog: vi.fn(),
  };
  let latestCatalog = catalog;
  const security = signal('agent-a');
  let account: BehaviorSubject<{ status: string; user?: { uid: string } }>;
  beforeEach(async () => {
    params = new BehaviorSubject(convertToParamMap({}));
    data = new BehaviorSubject({ meaningMode: 'list' });
    project = new BehaviorSubject<{ ref: IProjectRef }>({ ref });
    vi.resetAllMocks();
    security.set('agent-a');
    account = new BehaviorSubject<{ status: string; user?: { uid: string } }>({
      status: 'authenticated',
      user: { uid: 'reader' },
    });
    service.catalog.mockReturnValue(of(catalog));
    service.change.mockReturnValue(of(catalog));
    service.refForCatalog.mockImplementation((value) => value);
    service.entityFiles.mockReturnValue(of([]));
    latestCatalog = catalog;
    service.discovery.mockImplementation(() => of(latestCatalog));
    await TestBed.configureTestingModule({
      imports: [MeaningsPageComponent],
      providers: [
        provideRouter([]),
        { provide: SneatAuthStateService, useValue: { authState: account } },
        {
          provide: AgentContextService,
          useValue: { contextFor: () => ({ securityContextId: security }) },
        },
        {
          provide: ActivatedRoute,
          useValue: {
            queryParamMap: params,
            data,
            snapshot: { queryParamMap: params.value, data: data.value },
          },
        },
        {
          provide: DatatugNavContextService,
          useValue: { currentProject: project },
        },
        { provide: ProjectMeaningsService, useValue: service },
      ],
    }).compileComponents();
  });
  async function render() {
    const read = service.catalog.getMockImplementation();
    if (!read) throw new Error('Expected a catalog mock implementation.');
    service.catalog.mockImplementation((...args: unknown[]) =>
      read(...args).pipe(
        tap((value: ProjectMeaningsCatalog) => (latestCatalog = value)),
      ),
    );
    const fixture = TestBed.createComponent(MeaningsPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  }
  function expectRenderedDescription(
    host: HTMLElement,
    expected: string,
  ): void {
    // Ionic projects these children: the host's aggregate textContent can omit
    // them in happy-dom. Assert the actual attached description paragraph.
    const paragraph = host.querySelector(
      'ion-card ion-item[lines="full"] ion-label > p:not(.identity)',
    );
    expect(paragraph).not.toBeNull();
    expect(host.contains(paragraph)).toBe(true);
    expect(paragraph?.textContent?.trim()).toBe(expected);
  }
  it('hides an archived meaning row and its matched entity file fallback while retaining direct entity metadata', async () => {
    service.discovery.mockReturnValue(of({ ...catalog, entities: [] }));
    service.entityFiles.mockReturnValue(
      of([{ id: 'customer', dbo: { title: 'Customer' } }]),
    );
    project.next({ ref: { storeId: 'local', projectId: 'p1' } });
    const fixture = await render();
    expect(fixture.componentInstance.rows()).toEqual([]);
    expect(fixture.componentInstance.catalog()?.entities).toEqual(
      catalog.entities,
    );
    data.next({ meaningMode: 'entity' });
    params.next(
      convertToParamMap({ document: 'project', concept: 'customer' }),
    );
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.componentInstance.entity()).toEqual(catalog.entities[0]);
    expectRenderedDescription(fixture.nativeElement, 'A buyer');
  });
  it('never lists an archived unmatched retained definition but preserves retained detail links and reference metadata', async () => {
    project.next({ ref: { storeId: 'localhost:8989', projectId: 'p1' } });
    service.entityFiles.mockReturnValue(
      of([
        {
          id: 'archived-unmatched',
          dbo: {
            title: 'Archived legacy entity',
            fields: [{ id: 'retained-field' }],
          },
        },
        { id: 'customer', dbo: { title: 'Customer', fields: [] } },
      ]),
    );
    const fixture = await render();
    expect(fixture.componentInstance.rows().map((row) => row.id)).toEqual([
      'customer',
    ]);
    expect(
      fixture.componentInstance.entityFiles()?.map((file) => file.id),
    ).toContain('archived-unmatched');
    expect(fixture.componentInstance.discoveryReasons().join(' ')).toContain(
      'active status could not be verified',
    );
    data.next({ meaningMode: 'entity' });
    params.next(
      convertToParamMap({ document: 'project', concept: 'customer' }),
    );
    await fixture.whenStable();
    expect(fixture.componentInstance.selectedEntityFileHref()).toMatch(
      /\/entity\/customer$/,
    );
    expect(fixture.componentInstance.catalog()?.entities[0].fields).toEqual(
      catalog.entities[0].fields,
    );
  });
  it('hides archived fields in active parent discovery while a cold field URL keeps its exact metadata', async () => {
    service.discovery.mockReturnValue(
      of({ ...catalog, entities: [{ ...catalog.entities[0], fields: [] }] }),
    );
    data.next({ meaningMode: 'field' });
    params.next(
      convertToParamMap({
        document: 'project',
        concept: 'customer',
        field: 'customer-id',
      }),
    );
    const fixture = await render();
    expect(fixture.componentInstance.rows()[0].properties).toEqual([]);
    expect(fixture.componentInstance.activeEntityFields()).toEqual([]);
    expect(fixture.componentInstance.field()).toEqual(
      catalog.entities[0].fields[0],
    );
    expectRenderedDescription(fixture.nativeElement, 'Buyer identifier');
    data.next({ meaningMode: 'entity' });
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).not.toContain('Customer ID');
  });
  it('refreshes archive visibility on re-entry and restores the unchanged semantic catalog to the list', async () => {
    service.discovery.mockReturnValueOnce(of({ ...catalog, entities: [] }));
    const fixture = await render();
    const page = fixture.componentInstance;
    expect(page.rows()).toEqual([]);
    page.ionViewWillEnter();
    page.ionViewWillLeave();
    page.ionViewWillEnter();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(page.rows().map((row) => row.id)).toEqual(['customer']);
    expect(page.catalog()?.entities).toEqual(catalog.entities);
    expect(service.discovery).toHaveBeenCalledTimes(2);
  });
  it('keeps a cold field detail readable on ordinary discovery 503 while the active list shows a retry error', async () => {
    service.discovery.mockReturnValue(throwError(() => ({ status: 503 })));
    data.next({ meaningMode: 'field' });
    params.next(
      convertToParamMap({
        document: 'project',
        concept: 'customer',
        field: 'customer-id',
      }),
    );
    const fixture = await render();
    const page = fixture.componentInstance;
    expect(page.field()).toEqual(catalog.entities[0].fields[0]);
    expectRenderedDescription(fixture.nativeElement, 'Buyer identifier');
    expect(page.rows()).toEqual([]);
    expect(page.catalog()?.entities).toEqual(catalog.entities);
    data.next({ meaningMode: 'list' });
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(
      fixture.nativeElement.querySelector(
        '[data-testid="meanings-visibility-error"]',
      ),
    ).not.toBeNull();
    expect(
      fixture.nativeElement.querySelector('[data-testid="meanings-list-card"]'),
    ).toBeNull();
    expect(fixture.nativeElement.textContent).not.toContain(
      'No meanings are declared',
    );
  });
  it('explains an older provider without substituting all meanings as active, and retries the ordinary read', async () => {
    service.discovery.mockReturnValueOnce(throwError(() => ({ status: 404 })));
    const fixture = await render(),
      page = fixture.componentInstance;
    expect(page.rows()).toEqual([]);
    expect(page.archiveVisibilityError()).toContain('Update DataTug CLI');
    expect(page.catalog()?.entities).toEqual(catalog.entities);
    page.retry();
    await fixture.whenStable();
    expect(page.rows().map((row) => row.id)).toEqual(['customer']);
  });
  it('drops a late discovery response after selecting a different project and retains only the new complete scope', async () => {
    const late = new Subject<ProjectMeaningsCatalog>();
    service.discovery.mockReturnValueOnce(late);
    const fixture = await render(),
      page = fixture.componentInstance;
    const other = {
      ...catalog,
      scope: { ...catalog.scope, project: 'other' },
      entities: [{ ...catalog.entities[0], conceptId: 'other-customer' }],
    };
    service.catalog.mockReturnValue(of(other));
    service.discovery.mockReturnValue(of(other));
    project.next({ ref: { ...ref, projectId: 'other' } });
    await fixture.whenStable();
    late.next({ ...catalog, entities: [] });
    expect(page.catalog()).toEqual(other);
    expect(page.rows().map((row) => row.id)).toEqual(['other-customer']);
  });
  it('does not publish old ordinary eligibility after an agent security context change', async () => {
    project.next({
      ref: {
        storeId: 'http-localhost:8989',
        projectId: 'p1',
        branch: 'selected',
        projectApi: 'local',
      },
    });
    const delayed = new Subject<ProjectMeaningsCatalog>();
    service.discovery.mockReturnValueOnce(delayed);
    const fixture = await render(),
      page = fixture.componentInstance;
    security.set('agent-b');
    await fixture.whenStable();
    delayed.next({ ...catalog, entities: [] });
    expect(page.rows().map((row) => row.id)).toEqual(['customer']);
    expect(service.discovery).toHaveBeenCalledTimes(2);
  });
  it('composes the real Cloud copy entry only for the canonical read-only demo and keeps GitHub fork secondary', async () => {
    const navigate = vi.fn();
    TestBed.overrideComponent(CopyToCloudButtonComponent, {
      set: {
        providers: [
          {
            provide: NewProjectService,
            useValue: { navigateToNewProjectPage: navigate },
          },
        ],
      },
    });
    service.catalog.mockReturnValue(of({ ...catalog, writable: false }));
    project.next({
      ref: {
        storeId: 'github.com',
        projectId: 'datatug-demo-project@datatug@demo-project-1',
      },
    });
    const fixture = await render();
    const child = fixture.debugElement.query(
      By.directive(CopyToCloudButtonComponent),
    );
    expect(child).not.toBeNull();
    expect(child.componentInstance).toBeInstanceOf(CopyToCloudButtonComponent);
    expect(child.injector.get(NewProjectService).navigateToNewProjectPage).toBe(
      navigate,
    );
    expect(
      child.nativeElement.querySelector('[data-testid="project-copy-cloud"]')
        .textContent,
    ).toContain('Make my own cloud copy');
    const fork = Array.from(
      fixture.nativeElement.querySelectorAll(
        'ion-button',
      ) as NodeListOf<HTMLElement>,
    ).find((button) => button.textContent?.includes('Fork project on GitHub'));
    expect(fork?.getAttribute('fill')).toBe('clear');
    expect(navigate).not.toHaveBeenCalled();
    project.next({
      ref: { storeId: 'github.com', projectId: 'other@owner@project' },
    });
    await fixture.whenStable();
    expect(
      fixture.debugElement.query(By.directive(CopyToCloudButtonComponent)),
    ).toBeNull();
  });
  it('distinguishes admitted same-name rows with their own escaped source labels without extra reads', async () => {
    project.next({
      ref: {
        storeId: 'github.com',
        projectId: 'datatug-demo-project@datatug@demo-project-1',
      },
    });
    const entities = [
      {
        ...catalog.entities[0],
        documentId: 'repo-one',
        source: {
          kind: 'custom' as const,
          repository: 'https://github.com/example/one',
          revision: 'a'.repeat(40),
        },
      },
      {
        ...catalog.entities[0],
        documentId: 'repo-two',
        source: {
          kind: 'core' as const,
          repository: 'https://github.com/example/two',
          revision: 'b'.repeat(40),
        },
      },
      {
        ...catalog.entities[0],
        documentId: 'query-source',
        origin: 'external' as const,
        resources: [
          {
            kind: 'query' as const,
            id: 'reports/customer',
            title: 'Saved <b>query</b>',
          },
        ],
      },
      { ...catalog.entities[0], documentId: 'project-source' },
    ];
    service.catalog.mockReturnValue(of({ ...catalog, entities }));
    const fixture = await render();
    const rows = fixture.debugElement.queryAll(
      By.css('[data-testid="meaning-row"]'),
    );
    expect(rows).toHaveLength(4);
    const labels = rows.map((row) =>
      (row.nativeElement as HTMLElement)
        .querySelector('[data-testid="meaning-row-source"]')
        ?.textContent?.trim(),
    );
    expect(labels).toEqual([
      'Custom meaning · example/one @ aaaaaaa',
      'Core meaning · example/two @ bbbbbbb',
      'Defined in Saved <b>query</b>',
      'Project definition',
    ]);
    for (const [index, row] of rows.entries()) {
      expect(
        (row.nativeElement as HTMLElement).querySelector('strong')?.textContent,
      ).toBe('Customer');
      expect(
        (row.nativeElement as HTMLElement).querySelector('.identity')
          ?.textContent,
      ).toContain('Customer ID');
      expect(
        (row.nativeElement as HTMLElement).querySelector(
          '[data-testid="meaning-row-source"] b',
        ),
      ).toBeNull();
      const href = fixture.componentInstance.rowHref(
        fixture.componentInstance.rows()[index],
      );
      expect(href).toContain(`document=${entities[index].documentId}`);
      expect(href).toContain('concept=customer');
      expect(row.injector.get(RouterLink).urlTree).toBeTruthy();
    }
    expect(service.catalog).toHaveBeenCalledTimes(1);
  });
  it('keeps cross-repository field links and source provenance distinct on a cold URL with consistent gutters', async () => {
    const source = {
      repository: 'https://github.com/example/graph',
      revision: 'a'.repeat(40),
      path: 'main.meaning.yaml',
      kind: 'custom' as const,
    };
    const entity = {
      ...catalog.entities[0],
      documentId: 'meaning:parent',
      origin: 'external' as const,
      source,
      fields: [
        {
          ...catalog.entities[0].fields[0],
          documentId: 'meaning:child',
          source: { ...source, repository: 'https://github.com/example/child' },
          description: 'Exact imported field',
        },
      ],
    };
    service.catalog.mockReturnValue(
      of({ ...catalog, discoveryComplete: false, entities: [entity] }),
    );
    data.next({ meaningMode: 'field' });
    params.next(
      convertToParamMap({
        document: entity.documentId,
        concept: entity.conceptId,
        field: 'customer-id',
        fieldDocument: 'meaning:child',
      }),
    );
    const fixture = await render(),
      page = fixture.componentInstance;
    expect(page.field()?.description).toBe('Exact imported field');
    expect(fixture.nativeElement.innerHTML).toContain('Exact imported field');
    expect(
      fixture.nativeElement.querySelector(
        'ion-content > sneat-datatug-page-content',
      ),
    ).not.toBeNull();
    expect(page.sourceLabel(entity, false)).toContain('example/graph');
    expect(page.sourceLabel(entity)).toContain('example/child');
    expect(page.href('field', entity, entity.fields[0])).toContain(
      'fieldDocument=meaning%3Achild',
    );
    expect(page.sourceHref()).toBe(
      'https://github.com/example/child/blob/' +
        source.revision +
        '/main.meaning.yaml',
    );
    expect(fixture.nativeElement.textContent).not.toContain('Delete field');
  });
  it('allows verified leaf deletion despite incomplete optional repository discovery', async () => {
    service.catalog.mockReturnValue(
      of({
        ...catalog,
        lifecycleComplete: true,
        discoveryComplete: false,
        entities: [{ ...catalog.entities[0], fields: [] }],
      }),
    );
    data.next({ meaningMode: 'entity' });
    params.next(
      convertToParamMap({ document: 'project', concept: 'customer' }),
    );
    const fixture = await render();
    expect(fixture.componentInstance.canDelete()).toBe(true);
  });
  it('disables deletion when retained history coverage is absent or incomplete', async () => {
    const leaf = {
      ...catalog,
      entities: [{ ...catalog.entities[0], fields: [] }],
    };
    service.catalog.mockReturnValue(of(leaf));
    data.next({ meaningMode: 'entity' });
    params.next(
      convertToParamMap({ document: 'project', concept: 'customer' }),
    );
    const fixture = await render();
    expect(fixture.componentInstance.canDelete()).toBe(false);
    fixture.componentInstance.catalog.set({
      ...leaf,
      lifecycleComplete: false,
    });
    expect(fixture.componentInstance.canDelete()).toBe(false);
    fixture.componentInstance.catalog.set({ ...leaf, lifecycleComplete: true });
    expect(fixture.componentInstance.canDelete()).toBe(true);
    fixture.componentInstance.catalog.set({
      ...catalog,
      lifecycleComplete: true,
    });
    expect(fixture.componentInstance.canDelete()).toBe(false);
  });
  it('renders entity fields after an asynchronous load with no manual change detection', async () => {
    const response = new Subject<ProjectMeaningsCatalog>();
    service.catalog.mockReturnValue(response);
    const fixture = await render();
    expect(fixture.nativeElement.textContent).toContain('Loading meanings');
    response.next({
      ...catalog,
      entities: [
        {
          ...catalog.entities[0],
          fields: [
            ...catalog.entities[0].fields,
            {
              documentId: 'meaning:external',
              conceptId: 'customer-name',
              name: 'Customer name',
              description:
                'Name from the explicitly linked external definition',
              resources: [],
            },
          ],
        },
      ],
    });
    await fixture.whenStable();
    const item = fixture.nativeElement.querySelector(
      '[data-testid="meaning-row"]',
    );
    expect(item.querySelector('strong').textContent).toBe('Customer');
    expect(item.querySelector('p.identity').textContent.trim()).toBe(
      'Customer ID, Customer name',
    );
    const url = new URL(
      fixture.debugElement
        .queryAll(By.css('[data-testid="meaning-row"]'))[0]
        .injector.get(RouterLink)
        .urlTree?.toString() ?? '',
      'https://datatug.app',
    );
    expect(url.pathname).toMatch(/\/meanings\/entity$/);
    expect(url.searchParams.get('concept')).toBe('customer');
    expect(url.searchParams.get('document')).toBe('project');
  });
  describe('merged list of meanings and project entity files', () => {
    const file = (id: string, title: string, fields: string[]) => ({
      id,
      dbo: {
        id,
        title,
        fields: fields.map((field) => ({ id: field, type: 'string' as const })),
      },
    });
    const agentRef = { storeId: 'localhost:8989', projectId: 'p1' };
    beforeEach(() => project.next({ ref: agentRef }));
    const names = (fixture: { nativeElement: HTMLElement }) =>
      Array.from(
        fixture.nativeElement.querySelectorAll('[data-testid="meaning-row"]'),
      ).map((row) => row.querySelector('strong')?.textContent);
    it('enriches active concepts with matching definitions and suppresses unverified unmatched files', async () => {
      service.entityFiles.mockReturnValue(
        of([
          file('Customer', 'Customer', ['CustomerId', 'Phone']),
          file('Invoice', 'Invoice', ['InvoiceId', 'Total']),
        ]),
      );
      const fixture = await render();
      expect(names(fixture)).toEqual(['Customer']);
      const rows = fixture.componentInstance.rows();
      expect(rows.map((row) => row.source)).toEqual(['both']);
      // Meaning fields and entity-file columns are merged without duplicates.
      expect(rows[0].properties).toEqual(['Customer ID', 'Phone']);
      expect(fixture.componentInstance.rowHref(rows[0])).toMatch(
        /\/meanings\/entity\?document=project&concept=customer$/,
      );
    });
    it('links a meaning entity to its matching project entity definition', async () => {
      service.entityFiles.mockReturnValue(
        of([file('Customer', 'Customer', ['CustomerId'])]),
      );
      data.next({ meaningMode: 'entity' });
      params.next(
        convertToParamMap({ document: 'project', concept: 'customer' }),
      );
      const fixture = await render();
      expect(fixture.componentInstance.selectedEntityFileHref()).toMatch(
        /\/entity\/Customer$/,
      );
      expect(
        fixture.nativeElement.querySelector('[data-testid="entity-file-link"]'),
      ).not.toBeNull();
    });
    it.each(['catalog first', 'entity files first'])(
      'keeps loading until both sources arrive, never showing empty first (%s)',
      async (order) => {
        const catalog$ = new Subject<ProjectMeaningsCatalog>();
        const files$ = new Subject<ReturnType<typeof file>[]>();
        service.catalog.mockReturnValue(catalog$);
        service.entityFiles.mockReturnValue(files$);
        const fixture = await render();
        const text = () => fixture.nativeElement.innerHTML as string;
        const arrive = async (first: boolean) => {
          if (first) catalog$.next({ ...catalog, entities: [] });
          else files$.next([file('Invoice', 'Invoice', ['Total'])]);
          await fixture.whenStable();
        };
        expect(text()).toContain('Loading meanings');
        await arrive(order === 'catalog first');
        expect(text()).toContain('Loading meanings');
        expect(text()).not.toContain('No meanings are declared');
        await arrive(order !== 'catalog first');
        expect(text()).not.toContain('Loading meanings');
        expect(names(fixture)).toEqual([]);
      },
    );
    it('does not turn retained unmatched files into active rows when no meanings are declared', async () => {
      service.catalog.mockReturnValue(of({ ...catalog, entities: [] }));
      service.entityFiles.mockReturnValue(
        of([file('Invoice', 'Invoice', ['InvoiceId', 'Total'])]),
      );
      const fixture = await render();
      expect(names(fixture)).toEqual([]);
      fixture.componentInstance.filter.set('total');
      expect(fixture.componentInstance.filteredRows()).toHaveLength(0);
      fixture.componentInstance.filter.set('nothing');
      expect(fixture.componentInstance.filteredRows()).toHaveLength(0);
    });
    it('names the first six properties then +N', async () => {
      service.entityFiles.mockReturnValue(
        of([file('Wide', 'Wide', ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'])]),
      );
      service.catalog.mockReturnValue(
        of({
          ...catalog,
          entities: [
            {
              ...catalog.entities[0],
              conceptId: 'wide',
              name: 'Wide',
              fields: [],
            },
          ],
        }),
      );
      const fixture = await render();
      const [wide] = fixture.componentInstance
        .rows()
        .filter((row) => row.title === 'Wide');
      expect(fixture.componentInstance.propertiesLabel(wide)).toBe(
        'a, b, c, d, e, f, +2',
      );
    });
    it('sorts A-Z and reverses', async () => {
      service.entityFiles.mockReturnValue(
        of([file('Alpha', 'Alpha', []), file('Zulu', 'Zulu', [])]),
      );
      service.catalog.mockReturnValue(
        of({
          ...catalog,
          entities: ['Alpha', 'Customer', 'Zulu'].map((name) => ({
            ...catalog.entities[0],
            conceptId: name.toLowerCase(),
            name,
          })),
        }),
      );
      const fixture = await render();
      expect(names(fixture)).toEqual(['Alpha', 'Customer', 'Zulu']);
      fixture.componentInstance.direction.set('desc');
      fixture.detectChanges();
      expect(names(fixture)).toEqual(['Zulu', 'Customer', 'Alpha']);
    });
    it('folds every discovery reason into one warning notice, not an error', async () => {
      service.catalog.mockReturnValue(
        of({
          ...catalog,
          discoveryComplete: false,
          notices: [
            'The non-root meaning graph has no exact pinned registry record.',
          ],
        }),
      );
      const fixture = await render();
      const notices = fixture.nativeElement.querySelectorAll(
        'sneat-datatug-notice-card[data-testid], sneat-datatug-notice-card',
      );
      const warning = fixture.nativeElement.querySelector(
        '[data-testid="meanings-discovery-notice"]',
      );
      const text = warning.innerHTML.replace(/<[^>]+>/g, ' ');
      expect(warning.getAttribute('data-tone')).toBe('warning');
      expect(text).toContain('Meaning discovery is incomplete');
      expect(text).toContain('no exact pinned registry record');
      expect(
        fixture.nativeElement.querySelectorAll(
          '[data-testid="meanings-discovery-notice"]',
        ),
      ).toHaveLength(1);
      expect(notices.length).toBeGreaterThan(0);
      expect(fixture.nativeElement.querySelector('[role="alert"]')).toBeNull();
      expect(names(fixture)).toEqual(['Customer']);
    });
    it('reports a failed entity-file read as a reason and keeps the meanings', async () => {
      service.entityFiles.mockReturnValue(throwError(() => new Error('nope')));
      const fixture = await render();
      expect(names(fixture)).toEqual(['Customer']);
      expect(
        fixture.nativeElement.querySelector(
          '[data-testid="meanings-discovery-notice"]',
        ).innerHTML,
      ).toContain('entity files could not be loaded');
    });
    it('keeps a real catalog failure as an error state with Reload without exposing unverified entity files', async () => {
      service.catalog.mockReturnValue(throwError(() => new Error('down')));
      service.entityFiles.mockReturnValue(
        of([file('Invoice', 'Invoice', ['Total'])]),
      );
      const fixture = await render();
      const error = fixture.nativeElement.querySelector(
        'sneat-datatug-error-state',
      );
      expect(error.textContent).toContain('Meanings could not be loaded');
      expect(names(fixture)).toEqual([]);
      service.catalog.mockReturnValue(of(catalog));
      fixture.componentInstance.retry();
      await fixture.whenStable();
      fixture.detectChanges();
      expect(
        fixture.nativeElement.querySelector('sneat-datatug-error-state'),
      ).toBeNull();
    });
    it('offers New entity where the catalog is writable', async () => {
      const fixture = await render();
      expect(fixture.componentInstance.newEntityHref()).toMatch(
        /\/meanings\/new-entity$/,
      );
      service.catalog.mockReturnValue(of({ ...catalog, writable: false }));
      project.next({ ref: { storeId: 'github.com', projectId: 'r@o@d' } });
      const readOnly = await render();
      expect(readOnly.componentInstance.newEntityHref()).toBeUndefined();
      expect(
        readOnly.nativeElement.querySelector(
          '[data-testid="meanings-read-only"]',
        ),
      ).not.toBeNull();
    });
    it('keeps New entity for a local-agent project with a read-only catalog, linking the entity-file page', async () => {
      service.catalog.mockReturnValue(of({ ...catalog, writable: false }));
      project.next({ ref: { storeId: 'localhost:8989', projectId: 'p1' } });
      const fixture = await render();
      expect(fixture.componentInstance.newEntityHref()).toMatch(
        /\/project\/p1\/new-entity$/,
      );
    });
  });
  it('loads a cold field URL and returns to its entity; folder query links retain their ID', async () => {
    data.next({ meaningMode: 'field' });
    params.next(
      convertToParamMap({
        document: 'project',
        concept: 'customer',
        field: 'customer-id',
      }),
    );
    const fixture = await render(),
      page = fixture.componentInstance;
    expect(fixture.nativeElement.innerHTML).toContain('Buyer identifier');
    expect(page.backHref()).toContain(
      '/meanings/entity?document=project&concept=customer',
    );
    const url = new URL(
      page.resourceHref({
        kind: 'query',
        id: 'sales/customers',
        title: 'Customers',
      }),
      'https://datatug.app',
    );
    expect(url.pathname).toContain('/query/sales%2Fcustomers');
    expect(url.searchParams.get('id')).toBe('sales/customers');
  });
  it.each([
    {
      storeId: 'localhost:8989',
      projectId: 'p1',
      projectApi: 'local' as const,
      branch: 'work',
    },
    {
      storeId: 'github.com',
      projectId: 'repo@owner@datatug',
      projectApi: 'cloud' as const,
      branch: 'work',
    },
  ])(
    'preserves explicit transport and branch in meaning/query/back links for %j',
    async (selected) => {
      project.next({ ref: selected });
      const fixture = await render(),
        page = fixture.componentInstance;
      for (const href of [
        page.href('entity', catalog.entities[0]),
        page.resourceHref({
          kind: 'query',
          id: 'sales/buyers',
          title: 'Buyers',
        }),
        page.resourceHref({ kind: 'board', id: 'sales-board', title: 'Sales' }),
        page.resourceHref({
          kind: 'database',
          id: 'orders',
          environment: 'dev',
          title: 'Orders',
        }),
        page.backHref(),
      ]) {
        const url = new URL(href, 'https://datatug.app');
        expect(url.searchParams.get('projectApi')).toBe(selected.projectApi);
        expect(url.searchParams.get('branch')).toBe('work');
      }
      const links = fixture.debugElement
        .queryAll(By.directive(RouterLink))
        .map((element) => element.injector.get(RouterLink).urlTree);
      expect(links.length).toBeGreaterThan(0);
      expect(
        links.every(
          (tree) =>
            tree?.queryParams['projectApi'] === selected.projectApi &&
            tree?.queryParams['branch'] === 'work',
        ),
      ).toBe(true);
    },
  );
  it('creates once while pending and navigates to returned detail with replacement history', async () => {
    data.next({ meaningMode: 'new-entity' });
    const fixture = await render(),
      page = fixture.componentInstance;
    const response = new Subject<ProjectMeaningsCatalog>();
    service.change.mockReturnValue(response);
    const navigate = vi
      .spyOn(TestBed.inject(Router), 'navigateByUrl')
      .mockResolvedValue(true);
    page.form.setValue({
      conceptId: 'customer',
      name: 'Customer',
      description: 'A buyer',
    });
    const saving = page.save();
    await page.save();
    expect(service.change).toHaveBeenCalledOnce();
    expect(page.pending()).toBe(true);
    response.next(catalog);
    response.complete();
    await saving;
    expect(navigate).toHaveBeenCalledWith(
      expect.stringContaining(
        '/meanings/entity?document=project&concept=customer',
      ),
      { replaceUrl: true },
    );
  });
  it('shows a specific message under each field only after it was touched or a save was tried', async () => {
    data.next({ meaningMode: 'new-entity' });
    const fixture = await render(),
      page = fixture.componentInstance;
    expect(page.fieldError('conceptId')).toBeUndefined();
    expect(page.fieldError('name')).toBeUndefined();
    page.form.controls.conceptId.setValue('Bad ID');
    expect(page.fieldError('conceptId')).toBeUndefined();
    page.form.controls.conceptId.markAsTouched();
    expect(page.fieldError('conceptId')).toContain('lowercase letters');
    page.form.controls.conceptId.setValue('');
    expect(page.fieldError('conceptId')).toBe('Enter an ID.');
    expect(page.fieldError('name')).toBeUndefined();
    page.form.controls.name.setValue('x'.repeat(513));
    page.form.controls.name.markAsTouched();
    expect(page.fieldError('name')).toBe(
      'The name can be at most 512 characters.',
    );
    await page.save();
    expect(page.fieldError('description')).toBe('Enter a description.');
    expect(service.change).not.toHaveBeenCalled();
    fixture.detectChanges();
    expect(
      fixture.nativeElement.querySelectorAll('ion-label[role="alert"]').length,
    ).toBe(3);
  });
  it('disables Create while the form is invalid, and reads the entity files again on Reload', async () => {
    project.next({ ref: { storeId: 'localhost:8989', projectId: 'p1' } });
    data.next({ meaningMode: 'new-entity' });
    const fixture = await render(),
      page = fixture.componentInstance;
    const create = () =>
      fixture.nativeElement.querySelector(
        'ion-button[type="submit"]',
      ) as HTMLElement & { disabled: boolean };
    expect(create().disabled).toBe(true);
    page.form.setValue({
      conceptId: 'customer',
      name: 'Customer',
      description: 'A buyer',
    });
    fixture.detectChanges();
    expect(create().disabled).toBe(false);
    expect(service.entityFiles).toHaveBeenLastCalledWith(expect.anything());
    const readsBeforeReload = service.entityFiles.mock.calls.length;
    page.retry();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(service.entityFiles).toHaveBeenCalledTimes(readsBeforeReload + 1);
    expect(service.entityFiles).toHaveBeenLastCalledWith(expect.anything());
  });
  it('retains form on provider failure and prevents referenced child or incomplete deletion', async () => {
    data.next({ meaningMode: 'new-entity' });
    const fixture = await render(),
      page = fixture.componentInstance;
    page.form.setValue({
      conceptId: 'new-customer',
      name: 'New customer',
      description: 'A buyer',
    });
    service.change.mockReturnValue(
      throwError(() => new Error('stale revision')),
    );
    await page.save();
    expect(page.form.getRawValue().name).toBe('New customer');
    expect(page.error()).toContain('could not be saved');
    data.next({ meaningMode: 'entity' });
    params.next(
      convertToParamMap({ document: 'project', concept: 'customer' }),
    );
    await fixture.whenStable();
    page.catalog.set({
      ...catalog,
      entities: [
        {
          ...catalog.entities[0],
          fields: [
            {
              ...catalog.entities[0].fields[0],
              resources: [{ kind: 'query', id: 'q1', title: 'Referenced' }],
            },
          ],
        },
      ],
    });
    page.confirmDelete.set(true);
    await page.deleteSelected();
    expect(service.change).toHaveBeenCalledTimes(1);
    page.catalog.set({ ...catalog, referencesComplete: false });
    expect(page.canDelete()).toBe(false);
    page.catalog.set({ ...catalog, writable: false });
    expect(page.canDelete()).toBe(false);
  });
  it.each(['project', 'route'])(
    'does not navigate on a late mutation after a %s switch before effects flush',
    async (change) => {
      data.next({ meaningMode: 'new-entity' });
      const fixture = await render(),
        page = fixture.componentInstance;
      const response = new Subject<ProjectMeaningsCatalog>();
      service.change.mockReturnValue(response);
      const navigate = vi
        .spyOn(TestBed.inject(Router), 'navigateByUrl')
        .mockResolvedValue(true);
      page.form.setValue({
        conceptId: 'customer',
        name: 'Customer',
        description: 'A buyer',
      });
      const saving = page.save();
      if (change === 'project')
        project.next({ ref: { ...ref, projectId: 'other' } });
      else
        params.next(
          convertToParamMap({ document: 'other', concept: 'customer' }),
        );
      response.next(catalog);
      response.complete();
      await saving;
      expect(navigate).not.toHaveBeenCalled();
    },
  );
  it('cancels a stale catalog read when project changes and shows the current empty state', async () => {
    const old = new Subject<ProjectMeaningsCatalog>();
    service.catalog.mockImplementation((selected: IProjectRef) =>
      selected.projectId === 'other'
        ? of({
            ...catalog,
            scope: { ...catalog.scope, project: 'other' },
            entities: [],
          })
        : old,
    );
    const fixture = await render();
    project.next({ ref: { ...ref, projectId: 'other' } });
    await fixture.whenStable();
    expect(old.observed).toBe(false);
    old.next(catalog);
    await fixture.whenStable();
    expect(fixture.componentInstance.catalog()?.entities).toEqual([]);
    expect(fixture.componentInstance.listLoading()).toBe(false);
    expect(fixture.componentInstance.archiveVisibilityError()).toBe('');
    const emptyLabel = fixture.nativeElement.querySelector(
      '[data-testid="meanings-list-card"] ion-list ion-item ion-label',
    );
    expect(emptyLabel).not.toBeNull();
    expect(emptyLabel.textContent).toContain('No meanings');
    expect(fixture.nativeElement.textContent).not.toContain('Buyer identifier');
  });
});
