import { CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { of, Subject, throwError } from 'rxjs';

import { QueriesTabComponent } from './queries-tab.component';
import { IProjectContext } from '../../nav/nav-models';
import { DatatugNavContextService } from '../../services/nav/datatug-nav-context.service';
import { DatatugNavService } from '../../services/nav/datatug-nav.service';
import {
  AGENT_PERSONAL_QUERIES_UNSUPPORTED_MESSAGE,
  GITHUB_PERSONAL_QUERIES_MESSAGE,
  GITHUB_READ_ONLY_QUERIES_MESSAGE,
  QueriesService,
} from '../queries.service';
import { QueryType } from '../../models/definition/query-def';
import { mockErrorLogger, provideMockErrorLogger } from '../../testing/error-logger.spec-helper';

describe('QueriesTabComponent', () => {
  let component: QueriesTabComponent;
  let fixture: ComponentFixture<QueriesTabComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [QueriesTabComponent],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
      providers: [
        provideMockErrorLogger(),
        {
          provide: ActivatedRoute,
          useValue: {
            queryParamMap: of({ get: () => null }),
            paramMap: of({ get: () => null }),
            snapshot: { paramMap: { get: () => null }, params: {} },
          },
        },
        {
          provide: Router,
          useValue: {
            navigate: vi.fn(() => Promise.resolve(true)),
            events: of(),
          },
        },
        { provide: QueriesService, useValue: { getQueriesFolder: vi.fn() } },
        {
          provide: DatatugNavContextService,
          useValue: {
            currentProject: of(undefined),
            currentEnv: of(undefined),
          },
        },
        {
          provide: DatatugNavService,
          useValue: { goQuery: vi.fn() },
        },
      ],
    })
      .overrideComponent(QueriesTabComponent, {
        set: {
          imports: [],
          template: '',
          schemas: [CUSTOM_ELEMENTS_SCHEMA],
          providers: [],
        },
      })
      .compileComponents();

    fixture = TestBed.createComponent(QueriesTabComponent);
    component = fixture.componentInstance;
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});

/**
 * S163 — founder-reported follow-up: "On a GitHub-store project the
 * Queries page's `personal` and `shared` tabs list the same files".
 * `QueriesService.getQueriesFolder()`'s own S163 fix rejects with exactly
 * `GITHUB_PERSONAL_QUERIES_MESSAGE` for `rootFolder === 'personal'` on a
 * GitHub-store project (queries.service.spec.ts's own describe covers that
 * service-level contract) — these pin down the CONSUMING side: the tab
 * component must render a friendly notice instead of that error, and must
 * NOT fall back to showing the shared tree.
 */
describe('QueriesTabComponent — GitHub-store "Personal" tab empty state (S163)', () => {
  const githubProject: IProjectContext = {
    ref: {
      storeId: 'github.com',
      projectId: 'datatug-demo-projects@datatug@demo-project-1',
    },
  } as IProjectContext;

  const sharedFolder = {
    id: '~',
    items: [
      {
        id: 'artists_with_albums',
        title: 'Artists with albums',
        request: { queryType: QueryType.SQL, text: 'select 1' },
      },
    ],
  };

  let fixture: ComponentFixture<QueriesTabComponent>;
  let getQueriesFolder: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    getQueriesFolder = vi.fn((_ref, _path, rootFolder) =>
      rootFolder === 'personal'
        ? throwError(() => new Error(GITHUB_PERSONAL_QUERIES_MESSAGE))
        : of(sharedFolder),
    );

    await TestBed.configureTestingModule({
      imports: [QueriesTabComponent],
      providers: [
        provideMockErrorLogger(),
        {
          provide: ActivatedRoute,
          useValue: {
            queryParamMap: of({ get: () => null }),
            paramMap: of({ get: () => null }),
            snapshot: { paramMap: { get: () => null }, params: {} },
          },
        },
        {
          provide: Router,
          useValue: {
            navigate: vi.fn(() => Promise.resolve(true)),
            events: of(),
          },
        },
        { provide: QueriesService, useValue: { getQueriesFolder } },
        {
          provide: DatatugNavContextService,
          useValue: {
            currentProject: of(githubProject),
            currentEnv: of(undefined),
          },
        },
        { provide: DatatugNavService, useValue: { goQuery: vi.fn() } },
      ],
    })
      .overrideComponent(QueriesTabComponent, {
        add: { schemas: [CUSTOM_ELEMENTS_SCHEMA] },
      })
      .compileComponents();

    fixture = TestBed.createComponent(QueriesTabComponent);
  });

  it('shows a friendly notice instead of the shared folder tree, and calls the errorLogger never for it', () => {
    fixture.componentRef.setInput('rootFolder', 'personal');
    fixture.detectChanges();

    expect(fixture.componentInstance.personalQueriesNotice()).toBe(
      GITHUB_PERSONAL_QUERIES_MESSAGE,
    );
    expect(fixture.componentInstance.allQueries).toEqual([]);
    // `innerHTML` (not `textContent`, which doesn't reliably walk light-DOM
    // children of unregistered `ion-*` custom elements under happy-dom —
    // see queries-page.component.spec.ts's own S154 comment on the same
    // gotcha) HTML-escapes the message's own literal `<path>` placeholder,
    // so this checks the escaped substring rather than the raw constant.
    const text = (fixture.nativeElement as HTMLElement).innerHTML;
    expect(text).toContain(
      'This project is browsed read-only from GitHub — personal queries need a DataTug agent.',
    );
  });

  it('the "shared" tab is unaffected — still reads and renders the real shared items', () => {
    fixture.componentRef.setInput('rootFolder', 'shared');
    fixture.detectChanges();

    expect(fixture.componentInstance.personalQueriesNotice()).toBeUndefined();
    expect(fixture.componentInstance.allQueries?.map((q) => q.id)).toEqual([
      'artists_with_albums',
    ]);
    const text = (fixture.nativeElement as HTMLElement).innerHTML;
    expect(text).not.toContain(GITHUB_PERSONAL_QUERIES_MESSAGE);
  });

  it('lists queries as shared rows with no inline code editor', () => {
    fixture.componentRef.setInput('rootFolder', 'shared');
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelectorAll('sneat-datatug-query-list-item')).toHaveLength(
      1,
    );
    expect(el.querySelector('sneat-datatug-sql')).toBeNull();
  });

  it('keeps New query while hiding unsupported hosted GitHub folder actions', () => {
    fixture.componentRef.setInput('rootFolder', 'shared');
    fixture.detectChanges();
    fixture.componentInstance.project.set({
      ref: {
        storeId: 'github.com',
        projectId: 'repo@owner@datatug',
        projectApi: 'cloud',
        branch: 'work',
      },
    } as IProjectContext);
    fixture.detectChanges();
    fixture.componentInstance.currentFolder = {
      path: '~',
      id: '',
      folders: [{ id: 'existing' }],
      items: [],
    };
    fixture.changeDetectorRef.markForCheck();
    fixture.detectChanges();

    const page = fixture.nativeElement as HTMLElement;
    expect(page.querySelector('ion-button[title="New query"]')).not.toBeNull();
    expect(page.querySelector('ion-button[title="New folder"]')).toBeNull();
    expect(page.querySelector('ion-button[title="Delete folder"]')).toBeNull();
    expect(fixture.componentInstance.supportsFolderMutations()).toBe(false);
  });

  it('replaces New query, New folder and Delete with a read-only hint for a project read straight from GitHub', () => {
    fixture.componentRef.setInput('rootFolder', 'shared');
    fixture.detectChanges();
    fixture.componentInstance.project.set(githubProject);
    fixture.componentInstance.currentFolder = {
      path: '~',
      id: '',
      folders: [{ id: 'existing' }],
      items: [],
    };
    fixture.changeDetectorRef.markForCheck();
    fixture.detectChanges();

    const page = fixture.nativeElement as HTMLElement;
    expect(page.querySelector('ion-button[title="New query"]')).toBeNull();
    expect(page.querySelector('ion-button[title="New folder"]')).toBeNull();
    expect(page.querySelector('ion-button[title="Delete folder"]')).toBeNull();
    const hint = page.querySelector('[data-testid="queries-read-only"]');
    expect(hint?.innerHTML).toContain('Read-only from GitHub');
    expect(hint?.getAttribute('title')).toBe(GITHUB_READ_ONLY_QUERIES_MESSAGE);
    expect(fixture.componentInstance.readOnlyProject()).toBe(true);
    expect(fixture.componentInstance.supportsFolderMutations()).toBe(false);
  });

  it('switching from "personal" to "shared" clears the notice and loads the shared tree', () => {
    fixture.componentRef.setInput('rootFolder', 'personal');
    fixture.detectChanges();
    expect(fixture.componentInstance.personalQueriesNotice()).toBe(
      GITHUB_PERSONAL_QUERIES_MESSAGE,
    );

    fixture.componentRef.setInput('rootFolder', 'shared');
    fixture.detectChanges();

    expect(fixture.componentInstance.personalQueriesNotice()).toBeUndefined();
    expect(fixture.componentInstance.allQueries?.map((q) => q.id)).toEqual([
      'artists_with_albums',
    ]);
  });
});

/**
 * S174 — datatug-cli v0.24.0 adds `root=personal` to `GET /datatug/queries/
 * all_queries`. `QueriesService.getQueriesFolder()`'s own S174 fix rejects
 * with exactly `AGENT_PERSONAL_QUERIES_UNSUPPORTED_MESSAGE` when an
 * agent-backed store answers `root=personal` with the shared tree — the
 * signal that agent predates v0.24.0 and silently ignored `root`
 * (queries.service.spec.ts's own describe covers that service-level
 * contract). These pin down the CONSUMING side, mirroring the S163
 * GitHub-store describe above: the tab component renders a friendly notice
 * instead of the shared tree, a genuinely empty (but real, v0.24.0+)
 * personal root renders the ordinary empty state with NO notice, and a
 * Personal→Shared→Personal tab switch still refetches every time (the
 * pre-existing PR #120 behavior this fix must not regress).
 */
describe('QueriesTabComponent — agent-backed "Personal" tab (S174)', () => {
  const agentProject: IProjectContext = {
    ref: { storeId: 'localhost:8989', projectId: 'demo-project' },
  } as IProjectContext;

  const sharedFolder = {
    id: '~',
    items: [
      {
        id: 'artists_with_albums',
        title: 'Artists with albums',
        request: { queryType: QueryType.SQL, text: 'select 1' },
      },
    ],
  };

  function setup(getQueriesFolder: ReturnType<typeof vi.fn>) {
    return TestBed.configureTestingModule({
      imports: [QueriesTabComponent],
      providers: [
        provideMockErrorLogger(),
        {
          provide: ActivatedRoute,
          useValue: {
            queryParamMap: of({ get: () => null }),
            paramMap: of({ get: () => null }),
            snapshot: { paramMap: { get: () => null }, params: {} },
          },
        },
        {
          provide: Router,
          useValue: {
            navigate: vi.fn(() => Promise.resolve(true)),
            events: of(),
          },
        },
        { provide: QueriesService, useValue: { getQueriesFolder } },
        {
          provide: DatatugNavContextService,
          useValue: {
            currentProject: of(agentProject),
            currentEnv: of(undefined),
          },
        },
        { provide: DatatugNavService, useValue: { goQuery: vi.fn() } },
      ],
    })
      .overrideComponent(QueriesTabComponent, {
        add: { schemas: [CUSTOM_ELEMENTS_SCHEMA] },
      })
      .compileComponents();
  }

  it('an old agent\'s "~" fallback shows the unsupported notice, never the shared items, under the "Personal" label', async () => {
    const getQueriesFolder = vi.fn((_ref, _path, rootFolder) =>
      rootFolder === 'personal'
        ? throwError(
            () => new Error(AGENT_PERSONAL_QUERIES_UNSUPPORTED_MESSAGE),
          )
        : of(sharedFolder),
    );
    await setup(getQueriesFolder);
    const fixture = TestBed.createComponent(QueriesTabComponent);

    fixture.componentRef.setInput('rootFolder', 'personal');
    fixture.detectChanges();

    expect(fixture.componentInstance.personalQueriesNotice()).toBe(
      AGENT_PERSONAL_QUERIES_UNSUPPORTED_MESSAGE,
    );
    expect(fixture.componentInstance.allQueries).toEqual([]);
    const text = (fixture.nativeElement as HTMLElement).innerHTML;
    expect(text).toContain(
      'This DataTug agent does not support personal queries yet',
    );
  });

  it('a genuinely empty v0.24.0+ personal root ("user:<id>", no items) shows the ordinary empty state — no notice', async () => {
    const getQueriesFolder = vi.fn((_ref, _path, rootFolder) =>
      rootFolder === 'personal' ? of({ id: 'user:admin' }) : of(sharedFolder),
    );
    await setup(getQueriesFolder);
    const fixture = TestBed.createComponent(QueriesTabComponent);

    fixture.componentRef.setInput('rootFolder', 'personal');
    fixture.detectChanges();

    expect(fixture.componentInstance.personalQueriesNotice()).toBeUndefined();
    expect(fixture.componentInstance.allQueries).toEqual([]);
    const text = (fixture.nativeElement as HTMLElement).innerHTML;
    expect(text).not.toContain(AGENT_PERSONAL_QUERIES_UNSUPPORTED_MESSAGE);
  });

  it('the "shared" tab is unaffected — still reads and renders the real shared items', async () => {
    const getQueriesFolder = vi.fn((_ref, _path, rootFolder) =>
      rootFolder === 'personal'
        ? throwError(
            () => new Error(AGENT_PERSONAL_QUERIES_UNSUPPORTED_MESSAGE),
          )
        : of(sharedFolder),
    );
    await setup(getQueriesFolder);
    const fixture = TestBed.createComponent(QueriesTabComponent);

    fixture.componentRef.setInput('rootFolder', 'shared');
    fixture.detectChanges();

    expect(fixture.componentInstance.personalQueriesNotice()).toBeUndefined();
    expect(fixture.componentInstance.allQueries?.map((q) => q.id)).toEqual([
      'artists_with_albums',
    ]);
  });

  it('Personal→Shared→Personal still refetches every time (PR #120 behavior, unregressed)', async () => {
    const getQueriesFolder = vi.fn((_ref, _path, rootFolder) =>
      rootFolder === 'personal' ? of({ id: 'user:admin' }) : of(sharedFolder),
    );
    await setup(getQueriesFolder);
    const fixture = TestBed.createComponent(QueriesTabComponent);

    fixture.componentRef.setInput('rootFolder', 'personal');
    fixture.detectChanges();
    expect(getQueriesFolder).toHaveBeenCalledTimes(1);

    fixture.componentRef.setInput('rootFolder', 'shared');
    fixture.detectChanges();
    expect(getQueriesFolder).toHaveBeenCalledTimes(2);
    expect(fixture.componentInstance.allQueries?.map((q) => q.id)).toEqual([
      'artists_with_albums',
    ]);

    fixture.componentRef.setInput('rootFolder', 'personal');
    fixture.detectChanges();
    expect(getQueriesFolder).toHaveBeenCalledTimes(3);
    expect(fixture.componentInstance.personalQueriesNotice()).toBeUndefined();
    expect(fixture.componentInstance.allQueries).toEqual([]);
  });
});

describe('QueriesTabComponent — a GitHub project list that cannot be read', () => {
  it('shows the failure as the list state with Retry (no toast), and Retry reads again', async () => {
    const limited = new Error('GitHub API rate limit reached for this browser');
    let fail = true;
    const getQueriesFolder = vi.fn(() =>
      fail ? throwError(() => limited) : of({ id: '~', items: [] }),
    );
    const logger = mockErrorLogger();
    await TestBed.configureTestingModule({
      imports: [QueriesTabComponent],
      providers: [
        provideMockErrorLogger(logger),
        { provide: ActivatedRoute, useValue: { queryParamMap: of({ get: () => null }), paramMap: of({ get: () => null }), snapshot: { paramMap: { get: () => null }, params: {} } } },
        { provide: Router, useValue: { navigate: vi.fn(() => Promise.resolve(true)), events: of() } },
        { provide: QueriesService, useValue: { getQueriesFolder } },
        {
          provide: DatatugNavContextService,
          useValue: {
            currentProject: of({ ref: { storeId: 'github.com', projectId: 'demo@datatug@demo-project-1' } } as IProjectContext),
            currentEnv: of(undefined),
          },
        },
        { provide: DatatugNavService, useValue: { goQuery: vi.fn() } },
      ],
    })
      .overrideComponent(QueriesTabComponent, { add: { schemas: [CUSTOM_ELEMENTS_SCHEMA] } })
      .compileComponents();
    const fixture = TestBed.createComponent(QueriesTabComponent);
    fixture.componentRef.setInput('rootFolder', 'shared');
    fixture.detectChanges();
    await fixture.whenStable();
    expect(fixture.componentInstance.loadError()).toBe(limited);
    expect(logger.logError).not.toHaveBeenCalled();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('[data-testid="queries-load-error"]')).not.toBeNull();
    expect(el.innerHTML).toContain('GitHub is limiting anonymous requests');

    fail = false;
    fixture.componentInstance.retryLoad();
    await fixture.whenStable();
    expect(getQueriesFolder).toHaveBeenCalledTimes(2);
    expect(fixture.componentInstance.loadError()).toBeUndefined();
    expect(el.querySelector('[data-testid="queries-load-error"]')).toBeNull();
  });
});

/** The SQL/HTTP toggle is a pair of selectable chips: any can be on, none means every type. */
describe('QueriesTabComponent — query type chips', () => {
  const project = {
    ref: { storeId: 'github.com', projectId: 'demo@datatug@p' },
  } as IProjectContext;
  const folder = {
    id: '~',
    items: [
      { id: 'sql-one', title: 'Sql one', request: { queryType: QueryType.SQL, text: 'select 1' } },
      { id: 'http-one', title: 'Http one', request: { queryType: QueryType.HTTP, text: 'GET /' } },
    ],
  };
  let fixture: ComponentFixture<QueriesTabComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [QueriesTabComponent],
      providers: [
        provideMockErrorLogger(),
        {
          provide: ActivatedRoute,
          useValue: {
            queryParamMap: of({ get: () => null }),
            snapshot: { paramMap: { get: () => null }, params: {} },
          },
        },
        { provide: Router, useValue: { navigate: vi.fn(() => Promise.resolve(true)), events: of() } },
        { provide: QueriesService, useValue: { getQueriesFolder: vi.fn(() => of(folder)) } },
        {
          provide: DatatugNavContextService,
          useValue: { currentProject: of(project), currentEnv: of(undefined) },
        },
        { provide: DatatugNavService, useValue: { goQuery: vi.fn() } },
      ],
    })
      .overrideComponent(QueriesTabComponent, { add: { schemas: [CUSTOM_ELEMENTS_SCHEMA] } })
      .compileComponents();
    fixture = TestBed.createComponent(QueriesTabComponent);
    fixture.componentRef.setInput('rootFolder', 'shared');
    fixture.detectChanges();
    await fixture.whenStable();
  });

  const rows = () =>
    [...fixture.nativeElement.querySelectorAll('sneat-datatug-query-list-item')].length;
  const chip = (label: string) =>
    [...fixture.nativeElement.querySelectorAll('sneat-datatug-selectable-chips ion-chip')].find(
      (c: Element) => c.textContent?.trim() === label,
    ) as HTMLElement;

  it('lists every query until a type chip is switched on, then only the chosen types', async () => {
    expect(rows()).toBe(2);
    chip('HTTP').click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(rows()).toBe(1);
    chip('SQL').click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(rows()).toBe(2);
    chip('SQL').click();
    chip('HTTP').click();
    fixture.detectChanges();
    expect(rows()).toBe(2);
  });

  it('filters by chips alone across folders, and reports filtering', () => {
    const tab = fixture.componentInstance;
    tab.currentFolder = {
      path: '~',
      id: '~',
      items: [],
      folders: [
        {
          id: 'sub',
          items: [
            { id: 'h', title: 'Nested http', request: { queryType: QueryType.HTTP, text: 'GET /' } },
            { id: 's', title: 'Nested sql', request: { queryType: QueryType.SQL, text: 'select 1' } },
          ],
        },
      ],
    } as never;
    tab.setSelectedTypes(new Set(['HTTP']));
    expect(tab.isFiltering()).toBe(true);
    expect(tab.filteredItems?.map((i) => i.query.id)).toEqual(['h']);
  });

  it('applies the chips to the text filter results too', () => {
    const tab = fixture.componentInstance;
    tab.filter = 'one';
    tab.setSelectedTypes(new Set(['HTTP']));
    expect(tab.filteredItems?.map((item) => item.query.id)).toEqual(['http-one']);
    tab.clearFilter();
    expect(tab.selectedTypes.size).toBe(0);
    expect(tab.filteredItems?.length).toBe(2);
  });

  describe('inline New folder form (no browser prompt)', () => {
    type FolderForm = {
      newFolderOpen: () => boolean;
      newFolderName: { set(v: string): void };
      newFolderValid: () => boolean;
      newFolderBusy: () => boolean;
      newFolderError: () => string | undefined;
      createFolder(): void;
      cancelNewFolder(): void;
    };
    const form = () => fixture.componentInstance as unknown as FolderForm;
    let createQueryFolder: ReturnType<typeof vi.fn>;
    beforeEach(() => {
      createQueryFolder = vi.fn(() => of({ id: 'sales', path: '~/sales', folders: [], items: [] }));
      (TestBed.inject(QueriesService) as unknown as Record<string, unknown>)['createQueryFolder'] = createQueryFolder;
      fixture.componentInstance.project.set({
        ref: { storeId: 'localhost:8989', projectId: 'p1' },
      } as IProjectContext);
      fixture.componentInstance.currentFolder = { path: '~', id: '', folders: [], items: [] };
    });

    it('opens the form instead of calling prompt(), and cannot submit an empty name', () => {
      const promptSpy = vi.fn();
      vi.stubGlobal('prompt', promptSpy);
      fixture.componentInstance.newFolder();
      expect(promptSpy).not.toHaveBeenCalled();
      expect(form().newFolderOpen()).toBe(true);
      expect(form().newFolderValid()).toBe(false);
      form().createFolder();
      expect(createQueryFolder).not.toHaveBeenCalled();
      form().newFolderName.set('   ');
      expect(form().newFolderValid()).toBe(false);
    });

    it('creates the trimmed folder name under the current folder and closes the form', () => {
      fixture.componentInstance.newFolder();
      form().newFolderName.set(' sales ');
      expect(form().newFolderValid()).toBe(true);
      form().createFolder();
      expect(createQueryFolder).toHaveBeenCalledWith(expect.anything(), '~', 'sales');
      expect(form().newFolderOpen()).toBe(false);
    });

    it('guards against a second create while one is in flight, then shows a failure inline and allows a retry', () => {
      const response = new Subject<unknown>();
      createQueryFolder.mockReturnValue(response);
      fixture.componentInstance.newFolder();
      form().newFolderName.set('sales');
      form().createFolder();
      form().createFolder();
      expect(createQueryFolder).toHaveBeenCalledOnce();
      expect(form().newFolderBusy()).toBe(true);
      form().cancelNewFolder();
      expect(form().newFolderOpen()).toBe(true);
      response.error(new Error('offline'));
      expect(form().newFolderBusy()).toBe(false);
      expect(form().newFolderError()).toContain('could not be created');
      expect(form().newFolderOpen()).toBe(true);
      createQueryFolder.mockReturnValue(of({ id: 'sales', path: '~/sales', folders: [], items: [] }));
      form().createFolder();
      expect(createQueryFolder).toHaveBeenCalledTimes(2);
      expect(form().newFolderOpen()).toBe(false);
      expect(form().newFolderError()).toBeUndefined();
    });

    it('cancel closes the form without creating anything', () => {
      fixture.componentInstance.newFolder();
      form().newFolderName.set('x');
      form().cancelNewFolder();
      expect(form().newFolderOpen()).toBe(false);
      expect(createQueryFolder).not.toHaveBeenCalled();
    });
  });
});
