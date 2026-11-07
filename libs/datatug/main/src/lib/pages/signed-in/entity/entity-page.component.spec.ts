import { CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { ActivatedRoute } from '@angular/router';
import { HttpClient } from '@angular/common/http';
import { IRecord } from '@sneat/data';
import { DataGridComponent } from '@sneat/datagrid';
import { BehaviorSubject, of, Subject } from 'rxjs';

import { EntityPageComponent } from './entity-page.component';
import { EntityService } from '../../../services/unsorted/entity.service';
import { IEntity } from '../../../models/definition/metapedia/entity';
import { parseProjectUrl } from '../../../nav/nav-models';
import { provideMockErrorLogger } from '../../../testing/error-logger.spec-helper';
import { ProjectCardsService } from '../../../cards/project-cards.service';
import { QueriesService } from '../../../queries/queries.service';

/** Cards and saved queries for the Related list; empty unless a test sets them. */
const related = {
  cards: [] as unknown[],
  folder: undefined as unknown,
};
function relatedProviders() {
  return [
    {
      provide: ProjectCardsService,
      useValue: { listCards: vi.fn(() => of(related.cards)) },
    },
    {
      provide: QueriesService,
      useValue: { getQueriesFolder: vi.fn(() => of(related.folder)) },
    },
  ];
}

describe('EntityPage', () => {
  let component: EntityPageComponent;
  let fixture: ComponentFixture<EntityPageComponent>;

  beforeEach(async () => {
    Object.defineProperty(window, 'history', {
      value: { ...window.history, state: { entity: undefined } },
      writable: true,
      configurable: true,
    });
    await TestBed.configureTestingModule({
      imports: [EntityPageComponent],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
      providers: [
        {
          provide: ActivatedRoute,
          useValue: {
            queryParamMap: of({ get: () => null }),
            paramMap: of({ get: () => null }),
            snapshot: { paramMap: { get: () => null } },
          },
        },
        provideMockErrorLogger(),
        ...relatedProviders(),
        {
          provide: EntityService,
          useValue: { getEntity: vi.fn(), getAllEntities: vi.fn() },
        },
        { provide: HttpClient, useValue: { get: vi.fn(), post: vi.fn() } },
      ],
    })
      .overrideComponent(EntityPageComponent, {
        set: {
          imports: [],
          template: '',
          schemas: [CUSTOM_ELEMENTS_SCHEMA],
          providers: [],
        },
      })
      .compileComponents();

    fixture = TestBed.createComponent(EntityPageComponent);
    component = fixture.componentInstance;
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});

describe('EntityPage renders the real source grid', () => {
  it('passes JSON rows and source switches into DataGridComponent', async () => {
    const route = {
      get: (key: string) =>
        key === 'storeId'
          ? 'http-localhost:8989'
          : key === 'projectId'
            ? 'demo'
            : 'Country',
    };
    const source = {
      contentType: 'json' as const,
      url: '/countries.json',
      source: 'json',
      mapping: {},
    };
    await TestBed.configureTestingModule({
      imports: [EntityPageComponent],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
      providers: [
        {
          provide: ActivatedRoute,
          useValue: {
            paramMap: of(route),
            queryParamMap: of({ get: () => null }),
          },
        },
        provideMockErrorLogger(),
        ...relatedProviders(),
        {
          provide: EntityService,
          useValue: {
            getEntity: vi.fn(() =>
              of({
                id: 'Country',
                dbo: {
                  id: 'Country',
                  fields: [],
                  options: {
                    sources: [source, { ...source, url: '/cities.json' }],
                  },
                },
              }),
            ),
          },
        },
        {
          provide: HttpClient,
          useValue: {
            get: vi.fn((url: string) =>
              of(
                url === '/cities.json'
                  ? [{ city: 'Dublin' }]
                  : [{ name: 'Ireland' }, { name: 'France' }],
              ),
            ),
          },
        },
      ],
    })
      .overrideComponent(EntityPageComponent, {
        set: {
          imports: [DataGridComponent],
          schemas: [CUSTOM_ELEMENTS_SCHEMA],
        },
      })
      .compileComponents();

    const fixture = TestBed.createComponent(EntityPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();

    const grid = fixture.debugElement.query(By.directive(DataGridComponent));
    expect(grid).not.toBeNull();
    expect(grid.componentInstance.data).toEqual([
      { name: 'Ireland' },
      { name: 'France' },
    ]);
    expect(grid.componentInstance.columns).toEqual([
      { field: 'name', title: 'name', dbType: 'NVARCHAR' },
    ]);
    expect(fixture.nativeElement.innerHTML).toContain('2 rows in source');
    expect(fixture.nativeElement.innerHTML).toContain('Rows: 2');

    fixture.componentInstance.selectSource(1);
    await fixture.whenStable();
    const switchedGrid = fixture.debugElement.query(
      By.directive(DataGridComponent),
    );
    expect(switchedGrid).not.toBe(grid);
    expect(switchedGrid.componentInstance.data).toEqual([{ city: 'Dublin' }]);
    expect(switchedGrid.componentInstance.columns).toEqual([
      { field: 'city', title: 'city', dbType: 'NVARCHAR' },
    ]);
    expect(fixture.nativeElement.innerHTML).toContain('1 row in source');
  });
});

/**
 * Regression for the same "Loading..." bug class the founder reported
 * (2026-09-10) — same fix already established in
 * pages/signed-in/project/project-page.component.ts (PR #95), now guarded
 * fleet-wide by tools/check-zoneless-fields.mjs. `entity`, `sourceIndex`,
 * `sourceData`, and `sourceCols` used to be plain fields, written from
 * inside deeply nested `.subscribe()` callbacks (route.paramMap ->
 * entityService.getEntity() -> http.get()). This app runs
 * `provideZonelessChangeDetection()` (apps/datatug-app/src/main.ts), so a
 * plain-field write from an async callback never schedules a repaint on
 * its own. The page now has explicit missing, loading, ready, and error
 * preview states, all driven by signals.
 *
 * Uses `Subject`s, not `of(...)`, so the values arrive strictly after the
 * initial render — matching real HTTP timing — and never calls
 * `fixture.detectChanges()` again afterwards, relying only on
 * `fixture.whenStable()` to prove the signal writes alone re-render the
 * page with no manual intervention.
 */
describe('EntityPage source preview states (zoneless)', () => {
  let fixture: ComponentFixture<EntityPageComponent>;
  let component: EntityPageComponent;
  let paramMap$: Subject<{ get: (key: string) => string | null }>;
  let queryParamMap$: BehaviorSubject<{ get: (key: string) => string | null }>;
  let getEntity$: Subject<IRecord<IEntity>>;
  let httpGet$: Subject<unknown[][]>;

  beforeEach(async () => {
    Object.defineProperty(window, 'history', {
      value: { ...window.history, state: { entity: undefined } },
      writable: true,
      configurable: true,
    });

    paramMap$ = new Subject();
    queryParamMap$ = new BehaviorSubject<{
      get: (key: string) => string | null;
    }>({ get: () => null });
    getEntity$ = new Subject<IRecord<IEntity>>();
    httpGet$ = new Subject<unknown[][]>();

    await TestBed.configureTestingModule({
      imports: [EntityPageComponent],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
      providers: [
        {
          provide: ActivatedRoute,
          useValue: {
            queryParamMap: queryParamMap$.asObservable(),
            paramMap: paramMap$.asObservable(),
            snapshot: { paramMap: { get: () => null } },
          },
        },
        provideMockErrorLogger(),
        ...relatedProviders(),
        {
          provide: EntityService,
          useValue: {
            getEntity: vi.fn(() => getEntity$.asObservable()),
            getAllEntities: vi.fn(),
          },
        },
        {
          provide: HttpClient,
          useValue: {
            get: vi.fn(() => httpGet$.asObservable()),
            post: vi.fn(),
          },
        },
      ],
    })
      // Without this, `EntityService` resolves through the component's own
      // `DatatugServicesStoreModule`/`DatatugServicesUnsortedModule`
      // imports (nearer in the injector chain than this TestBed-level mock)
      // instead of the mock above, constructing the REAL service and its
      // own dependency chain instead — matching the file's other `describe`
      // block, which already blanks `imports` for the same reason.
      .overrideComponent(EntityPageComponent, {
        set: {
          imports: [],
          schemas: [CUSTOM_ELEMENTS_SCHEMA],
        },
      })
      .compileComponents();

    fixture = TestBed.createComponent(EntityPageComponent);
    component = fixture.componentInstance;
  });

  it('renders the source row count once data arrives, with no explicit detectChanges()', async () => {
    fixture.detectChanges(); // initial render — nothing has arrived yet
    expect(fixture.nativeElement.innerHTML).not.toContain(
      'No preview source is configured',
    );

    const entity: IRecord<IEntity> = {
      id: 'customer',
      dbo: {
        fields: [],
        options: {
          sources: [
            {
              contentType: 'json',
              url: '/assets/customer.json',
              source: 'json',
              mapping: {},
            },
          ],
        },
      },
    };

    // All three arrive strictly after the initial render — no
    // detectChanges() call between this and the assertions below; only
    // whenStable().
    paramMap$.next({
      get: (key) =>
        key === 'storeId' ? 's1' : key === 'projectId' ? 'p1' : 'customer',
    });
    getEntity$.next(entity);
    httpGet$.next([['region', 'alpha-2', 'alpha-3', 'name']]);
    await fixture.whenStable();

    expect(fixture.nativeElement.innerHTML).toContain('1 row in source');
    expect(
      fixture.nativeElement.querySelector('sneat-datagrid'),
    ).not.toBeNull();
    expect(fixture.nativeElement.innerHTML).not.toContain(
      'Loading source preview',
    );
  });

  it('explains CSV and XML preview limits without trying to JSON-fetch either source', async () => {
    const get = TestBed.inject(HttpClient).get as unknown as ReturnType<
      typeof vi.fn
    >;
    fixture.detectChanges();
    paramMap$.next({
      get: (key) =>
        key === 'storeId' ? 'agent' : key === 'projectId' ? 'demo' : 'Country',
    });
    getEntity$.next({
      id: 'Country',
      dbo: {
        id: 'Country',
        fields: [],
        options: {
          sources: [
            {
              contentType: 'csv',
              url: '/countries.csv',
              source: 'csv',
              mapping: {},
            },
            {
              contentType: 'xml',
              url: '/countries.xml',
              source: 'xml',
              mapping: {},
            },
          ],
        },
      },
    });
    await fixture.whenStable();

    expect(component.sourceState()).toBe('unsupported');
    expect(fixture.nativeElement.innerHTML).toContain(
      'Preview is not available for CSV or XML sources.',
    );
    expect(fixture.nativeElement.innerHTML).not.toContain(
      'Could not load the source preview.',
    );
    expect(get).not.toHaveBeenCalled();

    component.selectSource(1);
    await fixture.whenStable();
    expect(component.sourceState()).toBe('unsupported');
    expect(get).not.toHaveBeenCalled();
  });

  it('shows a stable read-only name and a clear missing-preview state for a demo entity', async () => {
    fixture.detectChanges();
    paramMap$.next({
      get: (key) =>
        key === 'storeId'
          ? 'github.com'
          : key === 'projectId'
            ? 'demo'
            : 'Album',
    });
    getEntity$.next({
      id: 'Album',
      dbo: { id: 'Album', fields: [{ id: 'Title', type: 'string' }] },
    });
    await fixture.whenStable();

    const html: string = fixture.nativeElement.innerHTML;
    expect(html).toContain('No preview source is configured for this entity.');
    expect(html).toContain('Title');
    expect(html).not.toContain('Loading source preview');
    expect(fixture.nativeElement.querySelector('ion-input')).toBeNull();
    expect(fixture.nativeElement.querySelector('ion-button')).toBeNull();
  });

  it('titles the page with the entity and lists the cards and saved queries that use it', async () => {
    related.cards = [
      {
        id: 'album',
        title: 'Album',
        parameters: [{ id: 'a', meta: { entity: 'Album', field: 'ID' } }],
      },
      {
        id: 'artist',
        title: 'Artist',
        parameters: [{ id: 'b', match: [{ entity: 'Artist', field: 'ID' }] }],
      },
    ];
    related.folder = {
      items: [
        {
          id: 'music/album-tracks',
          title: 'Album tracks',
          parameters: [{ id: 'AlbumId', meta: { entity: 'album' } }],
        },
        { id: 'music/top', title: 'Top', parameters: [] },
      ],
    };
    try {
      fixture.detectChanges();
      paramMap$.next({
        get: (key) =>
          key === 'storeId'
            ? 'github.com'
            : key === 'projectId'
              ? 'demo'
              : 'Album',
      });
      getEntity$.next({
        id: 'Album',
        dbo: { id: 'Album', title: 'Album', fields: [] },
      });
      await fixture.whenStable();
      expect(component.relatedState()).toBe('ready');
      expect(component.relatedCards().map((c) => c.id)).toEqual(['album']);
      expect(component.relatedQueries().map((q) => q.id)).toEqual([
        'music/album-tracks',
      ]);
      const el: HTMLElement = fixture.nativeElement;
      expect(
        el.querySelectorAll('[data-testid="entity-related-card"]'),
      ).toHaveLength(1);
      // Saved queries render as the shared query row (its imports are stubbed out in this spec).
      expect(el.querySelectorAll('sneat-datatug-query-list-item')).toHaveLength(
        1,
      );
      expect(el.textContent).not.toContain('Name');
    } finally {
      related.cards = [];
      related.folder = undefined;
    }
  });

  it('admits the public HEAD demo route without mistaking HEAD for an explicit branch qualifier', async () => {
    const parsed = parseProjectUrl(
      '/project/github.com/datatug/datatug-demo-project/tree/HEAD/demo-project-1/-/entity/Album',
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw new Error('Public demo route must parse');
    const getEntity = TestBed.inject(EntityService)
      .getEntity as unknown as ReturnType<typeof vi.fn>;
    fixture.detectChanges();
    paramMap$.next({
      get: (key) =>
        key === 'storeId'
          ? parsed.storeId
          : key === 'projectId'
            ? parsed.projectId
            : 'Album',
    });
    getEntity$.next({ id: 'Album', dbo: { id: 'Album', fields: [] } });
    await fixture.whenStable();

    expect(getEntity).toHaveBeenCalledWith(
      { storeId: parsed.storeId, projectId: parsed.projectId },
      'Album',
    );
    expect(component.entityLoadState()).toBe('ready');
    expect(fixture.nativeElement.innerHTML).toContain(
      'No preview source is configured for this entity.',
    );
  });

  it('cancels the old preview on source and entity changes', async () => {
    const first$ = new Subject<unknown>();
    const second$ = new Subject<unknown>();
    const get = TestBed.inject(HttpClient).get as unknown as ReturnType<
      typeof vi.fn
    >;
    get
      .mockReset()
      .mockReturnValueOnce(first$.asObservable())
      .mockReturnValueOnce(second$.asObservable());

    fixture.detectChanges();
    paramMap$.next({
      get: (key) =>
        key === 'storeId' ? 'agent' : key === 'projectId' ? 'demo' : 'Country',
    });
    getEntity$.next({
      id: 'Country',
      dbo: {
        id: 'Country',
        fields: [],
        options: {
          sources: [
            { contentType: 'json', url: '/one', source: 'first', mapping: {} },
            { contentType: 'json', url: '/two', source: 'second', mapping: {} },
          ],
        },
      },
    });
    expect(component.sourceState()).toBe('loading');
    component.selectSource(1);
    expect(get).toHaveBeenCalledTimes(2);
    first$.next([{ stale: true }]);
    expect(component.sourceData()).toEqual([]);
    second$.next([{ name: 'Ireland' }, { name: 'France' }]);
    await fixture.whenStable();
    expect(component.sourceData()).toHaveLength(2);
    expect(fixture.nativeElement.innerHTML).toContain('2 rows in source');

    paramMap$.next({
      get: (key) =>
        key === 'storeId' ? 'agent' : key === 'projectId' ? 'demo' : 'Album',
    });
    getEntity$.next({ id: 'Album', dbo: { id: 'Album', fields: [] } });
    second$.next([{ stale: true }]);
    await fixture.whenStable();
    expect(component.sourceData()).toEqual([]);
    expect(component.sourceState()).toBe('missing');
    expect(fixture.nativeElement.innerHTML).toContain(
      'No preview source is configured',
    );
  });

  it('reads branch-qualified entities and clears stale source data when context changes', async () => {
    const getEntity = TestBed.inject(EntityService)
      .getEntity as unknown as ReturnType<typeof vi.fn>;
    fixture.detectChanges();
    paramMap$.next({
      get: (key) =>
        key === 'storeId'
          ? 'http-localhost:8989'
          : key === 'projectId'
            ? 'demo'
            : 'Country',
    });
    getEntity$.next({
      id: 'Country',
      dbo: {
        id: 'Country',
        fields: [],
        options: {
          sources: [
            {
              contentType: 'json',
              url: '/countries.json',
              source: 'json',
              mapping: {},
            },
          ],
        },
      },
    });
    expect(component.sourceState()).toBe('loading');
    expect(getEntity).toHaveBeenCalledTimes(1);

    queryParamMap$.next({
      get: (key) =>
        key === 'projectApi' ? 'local' : key === 'branch' ? 'work' : null,
    });
    httpGet$.next([['stale']]);
    getEntity$.next({ id: 'Country', dbo: { id: 'Country', fields: [] } });
    await fixture.whenStable();
    expect(component.entityLoadState()).toBe('ready');
    expect(component.sourceData()).toEqual([]);
    expect(getEntity).toHaveBeenCalledTimes(2);
    expect(getEntity).toHaveBeenLastCalledWith(
      {
        storeId: 'http-localhost:8989',
        projectId: 'demo',
        projectApi: 'local',
        branch: 'work',
      },
      'Country',
    );

    queryParamMap$.next({ get: () => null });
    getEntity$.next({ id: 'Country', dbo: { id: 'Country', fields: [] } });
    await fixture.whenStable();
    expect(getEntity).toHaveBeenCalledTimes(3);
    expect(component.entityLoadState()).toBe('ready');
  });

  it('distinguishes an empty source from a failed source', async () => {
    const empty$ = new Subject<unknown>();
    const failed$ = new Subject<unknown>();
    const get = TestBed.inject(HttpClient).get as unknown as ReturnType<
      typeof vi.fn
    >;
    get
      .mockReset()
      .mockReturnValueOnce(empty$.asObservable())
      .mockReturnValueOnce(failed$.asObservable());
    fixture.detectChanges();
    paramMap$.next({
      get: (key) =>
        key === 'storeId' ? 'agent' : key === 'projectId' ? 'demo' : 'Country',
    });
    getEntity$.next({
      id: 'Country',
      dbo: {
        id: 'Country',
        fields: [],
        options: {
          sources: [
            {
              contentType: 'json',
              url: '/empty',
              source: 'empty',
              mapping: {},
            },
            {
              contentType: 'json',
              url: '/failed',
              source: 'failed',
              mapping: {},
            },
          ],
        },
      },
    });
    empty$.next([]);
    await fixture.whenStable();
    expect(fixture.nativeElement.innerHTML).toContain('0 rows in source');
    expect(fixture.nativeElement.innerHTML).toContain(
      'No rows in this source.',
    );

    component.selectSource(1);
    failed$.error(new Error('network'));
    await fixture.whenStable();
    expect(fixture.nativeElement.innerHTML).toContain(
      'Could not load the source preview.',
    );
    expect(fixture.nativeElement.innerHTML).not.toContain('0 rows in source');
  });
  it('explains a readonly source while keeping its full inherited definition readable', async () => {
    fixture.detectChanges();
    paramMap$.next({get: key => key === 'storeId' ? 'http-localhost:8989' : key === 'projectId' ? 'project' : 'Country'});
    const definition: IEntity = {id: 'Country', readOnly: true, extends: {def: 'https://raw.githubusercontent.com/datatug/example/main/country.json'}, fields: [{id: 'CountryCode', type: 'string'}]};
    getEntity$.next({id: 'Country', dbo: definition});
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('[data-testid=entity-read-only]')?.textContent).toContain('cannot preserve all source fields');
    expect(component.entity()).toBe(definition);
    expect(component.entity()?.extends).toEqual(definition.extends);
  });

});
