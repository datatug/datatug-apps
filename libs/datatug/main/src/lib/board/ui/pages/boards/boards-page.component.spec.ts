import { Router, provideRouter } from '@angular/router';
import { HostedBoardListComponent } from './hosted-board-list.component';
import { ProjectItemCreationService } from '../../../../services/project/project-item-creation.service';
import { projectPageHref } from '../../../../nav/project-page-href';
import { renderedText } from '../../../../testing/rendered-text.spec-helper';
import { DatePipe } from '@angular/common';
import { Component, forwardRef, signal, CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ErrorLogger } from '@sneat/core';
import { Observable, of, Subject, throwError } from 'rxjs';
import { map } from 'rxjs/operators';
import { AlertController } from '@ionic/angular';

import { BoardsPageComponent } from './boards-page.component';
import { DatatugNavContextService } from '../../../../services/nav/datatug-nav-context.service';
import { DatatugNavService } from '../../../../services/nav/datatug-nav.service';
import { DatatugBoardService } from '../../../core/datatug-board.service';
import { ProjectAssetsReadService } from '../../../../services/project/project-assets-read.service';
import { IProjectContext } from '../../../../nav/nav-models';
import { IFolder } from '../../../../models/definition/folder';
import { folderItemsAsList } from '../../../../models/definition/folder';
import { ErrorStateComponent } from '../../../../components/error-state/error-state.component';
import { IProjectRef } from '../../../../core/project-context';
import { QualifiedLocalReadVersionError } from '../../../../services/project/project-query-api.service';
import { provideMockErrorLogger } from '../../../../testing/error-logger.spec-helper';
import { ProjectLifecycleService } from '../../../../project/lifecycle/project-lifecycle.service';

const projectAssetsFromFolderReader = (
  watchFolder: (
    ref: IProjectRef & { id: string },
  ) => Observable<IFolder | null>,
) => ({
  boards: (ref: {
    storeId: string;
    projectId: string;
    branch?: string;
    projectApi?: 'cloud' | 'local';
  }) =>
    watchFolder({ ...ref, id: '~' }).pipe(
      map((folder: IFolder | null) =>
        folder?.boards
          ? folderItemsAsList(folder.boards).map(({ id, name }) => ({
              id,
              title: name,
            }))
          : [],
      ),
    ),
});

describe('DataboardsPage', () => {
  let component: BoardsPageComponent;
  let fixture: ComponentFixture<BoardsPageComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [BoardsPageComponent],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
      providers: [
        provideMockErrorLogger(),
        {
          provide: DatatugNavContextService,
          useValue: {
            currentProject: of(undefined),
            currentEnv: of(undefined),
            setCurrentEnvironment: vi.fn(),
          },
        },
        {
          provide: DatatugNavService,
          useValue: {
            projectPageUrl: vi.fn(),
            goBoard: vi.fn(),
            goProjPage: vi.fn(),
          },
        },
        { provide: DatatugBoardService, useValue: { createNewBoard: vi.fn() } },
        { provide: AlertController, useValue: { create: vi.fn() } },
        {
          provide: ProjectAssetsReadService,
          useValue: { boards: vi.fn(() => of([])) },
        },
      ],
    })
      .overrideComponent(BoardsPageComponent, {
        set: {
          imports: [],
          template: '',
          schemas: [CUSTOM_ELEMENTS_SCHEMA],
          providers: [],
        },
      })
      .compileComponents();

    fixture = TestBed.createComponent(BoardsPageComponent);
    component = fixture.componentInstance;
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});

/**
 * Regression for the exact bug reported by the founder (2026-09-10, "it
 * looks like this page has zoneless bug - it does not show data until I
 * click dropdown") — BoardsPageComponent is the sibling page to the one the
 * founder actually hit, same bug class, same fix already established in
 * pages/signed-in/project/project-page.component.ts (PR #95) and now
 * guarded fleet-wide by tools/check-zoneless-fields.mjs.
 *
 * `project` and `boards` used to be plain fields. Neither is written
 * directly inside a `.subscribe()` callback — `setProject()` and
 * `onFolderReceived()` are private methods CALLED from inside
 * `.subscribe()` callbacks (the constructor's `currentProject.subscribe()`,
 * and the nested `watchFolder().subscribe()` inside `setProject()`) — but a
 * plain field written by a method called from an async callback is exactly
 * as zoneless-unsafe as one written directly inside it: nothing tells
 * Angular's zoneless scheduler that component state changed either way.
 * This app runs `provideZonelessChangeDetection()`
 * (apps/datatug-app/src/main.ts).
 *
 * Uses `Subject`s, not `of(...)`, so the values arrive strictly after the
 * initial render — matching real nav-context/HTTP timing — and never calls
 * `fixture.detectChanges()` again afterwards, relying only on
 * `fixture.whenStable()` to prove the signal writes alone re-render the
 * card list with no manual intervention (no dropdown click, unlike the
 * reported bug).
 */
describe('BoardsPage renders boards once the project/folder arrive asynchronously (zoneless)', () => {
  let fixture: ComponentFixture<BoardsPageComponent>;
  let currentProject$: Subject<IProjectContext | undefined>;
  let watchFolder$: Subject<IFolder | null>;

  beforeEach(async () => {
    currentProject$ = new Subject<IProjectContext | undefined>();
    watchFolder$ = new Subject<IFolder | null>();

    await TestBed.configureTestingModule({
      imports: [BoardsPageComponent],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
      providers: [
        provideMockErrorLogger(),
        {
          provide: DatatugNavContextService,
          useValue: {
            currentProject: currentProject$.asObservable(),
            currentEnv: of(undefined),
            setCurrentEnvironment: vi.fn(),
          },
        },
        {
          provide: DatatugNavService,
          useValue: {
            projectPageUrl: vi.fn(),
            goBoard: vi.fn(),
            goProjPage: vi.fn(),
          },
        },
        { provide: DatatugBoardService, useValue: { createNewBoard: vi.fn() } },
        { provide: AlertController, useValue: { create: vi.fn() } },
        {
          provide: ProjectAssetsReadService,
          useValue: { ...projectAssetsFromFolderReader(
            vi.fn(() => watchFolder$.asObservable()),
          ), boardModificationDates: vi.fn(() => of({ older: '2026-10-01T00:00:00Z', newer: '2026-10-20T00:00:00Z' })) },
        },
      ],
    })
      // Keep the real template; render sneat-datatug-list-card as an unknown
      // (opaque) custom element via CUSTOM_ELEMENTS_SCHEMA so its
      // [isLoading]/[items] bindings land as plain DOM properties we can
      // read directly, instead of instantiating the real
      // SneatCardListComponent (whose own @Input() values aren't reflected
      // as host-element properties) — same idiom PR #95 uses for
      // DatatugFolderComponent's own child components.
      .overrideComponent(BoardsPageComponent, {
        set: { imports: [DatePipe], schemas: [CUSTOM_ELEMENTS_SCHEMA], providers: [] },
      })
      .compileComponents();

    fixture = TestBed.createComponent(BoardsPageComponent);
  });

  function boardsCard(): HTMLElement & {
    count?: number;
    matchCount?: number;
  } {
    return fixture.nativeElement.querySelector(
      'sneat-datatug-list-card',
    ) as HTMLElement & { count?: number; matchCount?: number };
  }

  /** The text of each row of the boards list card. */
  function rows(): string[] {
    return Array.from(
      boardsCard().querySelectorAll<HTMLElement>('ion-item'),
    ).map((item) => renderedText(item).trim());
  }

  it('flips the card list out of its loading state once the project/folder arrive, with no explicit detectChanges()', async () => {
    fixture.detectChanges(); // initial render — nothing has arrived yet
    expect(boardsCard().count).toBeUndefined();
    expect(rows()).toEqual(['Loading boards…']);

    const project: IProjectContext = {
      ref: { projectId: 'p1', storeId: 'firestore' },
    };

    // Both arrive strictly after the initial render — no detectChanges()
    // call between this and the assertions below; only whenStable().
    currentProject$.next(project);
    watchFolder$.next({ id: '~', boards: { b1: { name: 'Board One' } } });
    await fixture.whenStable();

    expect(boardsCard().count).toBe(1);
    expect(rows()).toEqual(['Board One']);
    // A store may accept create_board yet has no board reader. Do not offer
    // a creation action that strands the user on the next step.
    expect(fixture.nativeElement.querySelector('ion-header ion-buttons[slot="end"] ion-button')?.textContent).toContain('New board');
  });

  it('always offers the filter and sorts A-Z by default, in either direction', async () => {
    fixture.detectChanges();
    currentProject$.next({ ref: { projectId: 'p1', storeId: 'firestore' } });
    watchFolder$.next({
      id: '~',
      boards: { b2: { name: 'Zulu' }, b1: { name: 'alpha' } },
    });
    await fixture.whenStable();
    expect(rows()).toEqual(['alpha', 'Zulu']);
    const card = boardsCard() as HTMLElement & {
      filterable?: boolean;
      syncUrl?: boolean;
    };
    // Two boards only: the filter is still there (it used to appear above 7).
    expect(card.filterable).toBe(true);
    expect(card.syncUrl).toBe(true);

    const page = fixture.componentInstance;
    page.filter.set('zu');
    await fixture.whenStable();
    expect(rows()).toEqual(['Zulu']);
    expect(boardsCard().count).toBe(2);
    expect(boardsCard().matchCount).toBe(1);

    page.filter.set('');
    page.direction.set('desc');
    await fixture.whenStable();
    expect(rows()).toEqual(['Zulu', 'alpha']);
  });

  it('reloads visible boards when the project changes to a qualified ref', async () => {
    fixture.detectChanges();
    currentProject$.next({
      ref: { projectId: 'demo', storeId: 'github.com' },
    });
    watchFolder$.next({ id: '~', boards: { b1: { name: 'Demo board' } } });
    await fixture.whenStable();
    expect(rows()).toEqual(['Demo board']);

    currentProject$.next({
      ref: {
        projectId: 'demo',
        storeId: 'github.com',
        projectApi: 'cloud',
        branch: 'feature',
      },
    });
    await fixture.whenStable();
    expect(boardsCard().count).toBeUndefined();
    expect(rows()).toEqual(['Loading boards…']);
    expect(fixture.nativeElement.textContent).not.toContain(
      'Boards are unavailable',
    );
  });
  it('combines tag and text filters with modification ordering, keeping undated boards last', async () => {
    fixture.detectChanges();
    currentProject$.next({ ref: { storeId: 'github.com', projectId: 'demo' } });
    const page = fixture.componentInstance;
    page.boards.set([
      { id: 'older', title: 'Old sales', tags: ['sales'] },
      { id: 'newer', title: 'Recent sales', tags: ['sales', 'operations'] },
      { id: 'undated', title: 'Undated sales', tags: ['sales'] },
      { id: 'other', title: 'Other', tags: ['operations'] },
    ]);
    page.selectedTags.set(new Set(['sales']));
    page.filter.set('sales'); page.sort.set('newest'); page.direction.set('desc');
    await fixture.whenStable();
    expect(page['filteredBoards']().map(board => board.id)).toEqual(['newer', 'older', 'undated']);
    page.direction.set('asc');
    await fixture.whenStable();
    expect(page['filteredBoards']().map(board => board.id)).toEqual(['older', 'newer', 'undated']);
    expect(page.tagItems().map(tag => tag.id)).toEqual(['operations', 'sales']);
  });
});

describe('BoardsPage project switching', () => {
  it('reloads boards when the store changes for the same project ID and ignores stale folder results', async () => {
    const manage = vi.fn().mockResolvedValue(undefined);
    const projects = new Subject<IProjectContext>();
    const firstFolder = new Subject<IFolder | null>();
    const secondFolder = new Subject<IFolder | null>();
    const thirdFolder = new Subject<IFolder | null>();
    const watchFolder = vi
      .fn()
      .mockReturnValueOnce(firstFolder.asObservable())
      .mockReturnValueOnce(secondFolder.asObservable())
      .mockReturnValueOnce(thirdFolder.asObservable());

    await TestBed.configureTestingModule({
      imports: [BoardsPageComponent],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
      providers: [
        {provide: ProjectLifecycleService, useValue: {manage}},
        { provide: ErrorLogger, useValue: { logError: vi.fn() } },
        {
          provide: DatatugNavContextService,
          useValue: { currentProject: projects.asObservable() },
        },
        {
          provide: DatatugNavService,
          useValue: { projectPageUrl: vi.fn(), goBoard: vi.fn() },
        },
        { provide: DatatugBoardService, useValue: { createNewBoard: vi.fn() } },
        { provide: AlertController, useValue: { create: vi.fn() } },
        {
          provide: ProjectAssetsReadService,
          useValue: projectAssetsFromFolderReader(watchFolder),
        },
      ],
    })
      .overrideComponent(BoardsPageComponent, {
        set: {
          imports: [],
          template: '',
          schemas: [CUSTOM_ELEMENTS_SCHEMA],
          providers: [],
        },
      })
      .compileComponents();

    const fixture = TestBed.createComponent(BoardsPageComponent);
    const page = fixture.componentInstance;
    projects.next({ ref: { storeId: 'github.com', projectId: 'shared-id' } });
    firstFolder.next({ id: '~', boards: { first: { name: 'First board' } } });
    expect(page.boards()).toEqual([{ id: 'first', title: 'First board' }]);
    const oldBoard = page.boards()?.[0];
    if (!oldBoard) throw new Error('Expected the loaded board fixture');
    const management = page as unknown as {removeBoard(board: typeof oldBoard): Promise<void>};
    await management.removeBoard(oldBoard);
    const guard = manage.mock.calls[0][3].scopeCurrent;
    expect(guard()).toBe(true);
    manage.mockClear();

    projects.next({
      ref: {
        storeId: 'http-localhost:8989',
        projectId: 'shared-id',
      },
    });
    expect(page.boards()).toBeUndefined();
    expect(guard()).toBe(false);
    await management.removeBoard(oldBoard);
    expect(manage).not.toHaveBeenCalled();
    firstFolder.next({ id: '~', boards: { stale: { name: 'Stale board' } } });
    expect(page.boards()).toBeUndefined();
    secondFolder.next({
      id: '~',
      boards: { second: { name: 'Second board' } },
    });

    expect(page.boards()).toEqual([{ id: 'second', title: 'Second board' }]);
    expect(watchFolder).toHaveBeenNthCalledWith(2, {
      storeId: 'http-localhost:8989',
      projectId: 'shared-id',
      id: '~',
    });

    projects.next({
      ref: {
        storeId: 'github.com',
        projectId: 'shared-id',
        projectApi: 'cloud',
        branch: 'feature',
      },
    });
    expect(page.boards()).toBeUndefined();
    expect(page.unsupportedProject()).toBe(false);
    secondFolder.next({ id: '~', boards: { stale: { name: 'Stale branch' } } });
    expect(page.boards()).toBeUndefined();
    thirdFolder.next({ id: '~', boards: { third: { name: 'Feature board' } } });
    expect(page.boards()).toEqual([{ id: 'third', title: 'Feature board' }]);
    expect(watchFolder).toHaveBeenCalledTimes(3);
    fixture.destroy();
  });
});

describe('BoardsPage read errors', () => {
  it('shows a retry instead of an empty list, then renders a genuinely empty folder', async () => {
    const project$ = new Subject<IProjectContext>();
    const failedFolder = new Subject<IFolder | null>();
    const retryFolder = new Subject<IFolder | null>();
    const logError = vi.fn();
    const watchFolder = vi
      .fn()
      .mockReturnValueOnce(failedFolder.asObservable())
      .mockReturnValueOnce(retryFolder.asObservable());

    await TestBed.configureTestingModule({
      imports: [BoardsPageComponent],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
      providers: [
        { provide: ErrorLogger, useValue: { logError } },
        {
          provide: DatatugNavContextService,
          useValue: { currentProject: project$.asObservable() },
        },
        {
          provide: DatatugNavService,
          useValue: { projectPageUrl: vi.fn(), goBoard: vi.fn() },
        },
        {
          provide: ProjectAssetsReadService,
          useValue: projectAssetsFromFolderReader(watchFolder),
        },
      ],
    })
      .overrideComponent(BoardsPageComponent, {
        set: {
          imports: [ErrorStateComponent],
          schemas: [CUSTOM_ELEMENTS_SCHEMA],
          providers: [],
        },
      })
      .compileComponents();

    const fixture = TestBed.createComponent(BoardsPageComponent);
    fixture.detectChanges();
    project$.next({ ref: { storeId: 'github.com', projectId: 'demo' } });
    failedFolder.error(new Error('read failed'));
    await fixture.whenStable();

    expect(logError).toHaveBeenCalledOnce();
    expect(logError.mock.calls[0][2]).toEqual({ show: false });
    expect(
      fixture.nativeElement.querySelector('[role="alert"]').textContent,
    ).toContain('Something went wrong');
    expect(
      fixture.nativeElement.querySelector('sneat-datatug-list-card'),
    ).toBeNull();

    (fixture.nativeElement.querySelector('sneat-datatug-error-state ion-button') as HTMLElement).click();
    await fixture.whenStable();
    expect(watchFolder).toHaveBeenCalledTimes(2);
    const list = fixture.nativeElement.querySelector(
      'sneat-datatug-list-card',
    ) as (HTMLElement & { count?: number }) | null;
    expect(list?.count).toBeUndefined();
    expect(renderedText(list as HTMLElement)).toContain('Loading boards…');
    expect(fixture.nativeElement.querySelector('[role="alert"]')).toBeNull();

    retryFolder.next({ id: '~', boards: {} });
    await fixture.whenStable();
    expect(list?.count).toBe(0);
    expect(renderedText(list as HTMLElement)).toContain('No boards yet.');
    expect(fixture.nativeElement.querySelector('[role="alert"]')).toBeNull();
  });

  it('renders the CLI update guidance for a qualified board-list read', async () => {
    const project$ = new Subject<IProjectContext>();
    await TestBed.configureTestingModule({
      imports: [BoardsPageComponent],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
      providers: [
        { provide: ErrorLogger, useValue: { logError: vi.fn() } },
        {
          provide: DatatugNavContextService,
          useValue: { currentProject: project$.asObservable() },
        },
        {
          provide: DatatugNavService,
          useValue: { projectPageUrl: vi.fn(), goBoard: vi.fn() },
        },
        {
          provide: ProjectAssetsReadService,
          useValue: {
            boards: vi.fn(() =>
              throwError(() => new QualifiedLocalReadVersionError()),
            ),
          },
        },
      ],
    })
      .overrideComponent(BoardsPageComponent, {
        set: {
          imports: [ErrorStateComponent],
          schemas: [CUSTOM_ELEMENTS_SCHEMA],
          providers: [],
        },
      })
      .compileComponents();

    const fixture = TestBed.createComponent(BoardsPageComponent);
    fixture.detectChanges();
    project$.next({
      ref: { storeId: 'localhost:8989', projectId: 'demo', branch: 'feature' },
    });
    await fixture.whenStable();

    expect(
      fixture.nativeElement.querySelector('[role="alert"]').textContent,
    ).toMatch(/update DataTug CLI to v0\.97\.0 or later.*restart its agent/i);
  });
});


const hostedHeaderRef: IProjectRef = {storeId: 'firestore', spaceID: 'space', projectId: 'boards'};
function headerScope() {
  return {page: {ref: signal<IProjectRef | undefined>(hostedHeaderRef)}, admitted: signal(true), canWrite: signal(true),
    loading: signal(false), error: signal(''), environment: signal('production')};
}
let currentHeaderScope: ReturnType<typeof headerScope>;
@Component({selector: 'sneat-datatug-hosted-board-list', template: '',
  providers: [{provide: HostedBoardListComponent, useExisting: forwardRef(() => HostedBoardHeaderStub)}]})
class HostedBoardHeaderStub {
  readonly scope = currentHeaderScope;
  reload = vi.fn();
  newHref() { return projectPageHref(this.scope.page.ref(), ['boards', 'new']); }
}
describe('Boards creation stays in one page header with current owning admission', () => {
  async function setup() {
    currentHeaderScope = headerScope();
    const current = new Subject<IProjectContext | undefined>(), open = vi.fn(async () => undefined);
    TestBed.configureTestingModule({imports: [BoardsPageComponent], providers: [provideRouter([]), provideMockErrorLogger(),
      {provide: DatatugNavContextService, useValue: {currentProject: current, currentEnv: of(undefined)}},
      {provide: ProjectAssetsReadService, useValue: {boards: () => of([])}},
      {provide: ProjectItemCreationService, useValue: {open}},
    ]});
    TestBed.overrideComponent(BoardsPageComponent, {set: {imports: [HostedBoardHeaderStub], schemas: [CUSTOM_ELEMENTS_SCHEMA]}});
    const fixture = TestBed.createComponent(BoardsPageComponent);
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    fixture.detectChanges(); current.next({ref: hostedHeaderRef} as IProjectContext); await fixture.whenStable();
    return {fixture, c: fixture.componentInstance, scope: currentHeaderScope, navigate, open, current};
  }
  it('places the sole hosted creation action in the page header and opens the exact project/environment', async () => {
    const h = await setup();
    const buttons = h.fixture.nativeElement.querySelectorAll('ion-button.datatug-primary-action');
    expect(buttons).toHaveLength(1); expect(buttons[0].closest('ion-header')).toBeTruthy();
    expect(h.c.canCreateBoard()).toBe(true); buttons[0].click();
    expect(h.navigate).toHaveBeenCalledWith('/space/space/store/firestore/project/boards/boards/new?environment=production');
    expect(h.open).not.toHaveBeenCalled();
  });
  it.each(['admission', 'capability', 'loading', 'error', 'project', 'space', 'branch'] as const)('refuses the hosted header synchronously after %s changes', async change => {
    const h = await setup();
    if (change === 'admission') h.scope.admitted.set(false);
    if (change === 'capability') h.scope.canWrite.set(false);
    if (change === 'loading') h.scope.loading.set(true);
    if (change === 'error') h.scope.error.set('not verified');
    if (change === 'project') h.scope.page.ref.set({...hostedHeaderRef, projectId: 'other'});
    if (change === 'space') h.scope.page.ref.set({...hostedHeaderRef, spaceID: 'other'});
    if (change === 'branch') h.scope.page.ref.set({...hostedHeaderRef, branch: 'other'});
    expect(h.c.canCreateBoard()).toBe(false); h.c.newBoard();
    expect(h.navigate).not.toHaveBeenCalled(); expect(h.open).not.toHaveBeenCalled();
  });
  it('keeps the authorized native creation service path in the same header', async () => {
    const h = await setup(), ref = {storeId: 'http-localhost:8989', projectId: 'mine'};
    h.current.next({ref} as IProjectContext); await h.fixture.whenStable();
    expect(h.fixture.nativeElement.querySelectorAll('ion-header ion-button.datatug-primary-action')).toHaveLength(1);
    h.c.newBoard(); expect(h.open).toHaveBeenCalledWith(ref, 'board'); expect(h.navigate).not.toHaveBeenCalled();
  });
});
