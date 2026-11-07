import { OpenInTerminalComponent } from '../../../../components/open-in-terminal/open-in-terminal.component';
import { ProjectLifecycleService } from '../../../../project/lifecycle/project-lifecycle.service';
import { ellipsisVertical } from 'ionicons/icons';
import { ProjectItemCreationService } from '../../../../services/project/project-item-creation.service';
import { githubRefQuery } from '@datatug/project-address';
import { DatePipe } from '@angular/common';
import { ErrorStateComponent } from '../../../../components/error-state/error-state.component';
import {
  Component,
  OnDestroy,
  OnInit,
  computed,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import {
  IonBackButton,
  IonButtons,
  IonButton,
  IonCard,
  IonChip,
  IonContent,
  IonHeader,
  IonIcon,
  IonItem,
  IonItemDivider,
  IonLabel,
  IonList,
  IonMenuButton,
  IonNote,
  IonToolbar,
} from '@ionic/angular';
import { ErrorLogger, IErrorLogger } from '@sneat/core';
import { BehaviorSubject, combineLatest, of, Subject } from 'rxjs';
import {
  catchError,
  distinctUntilChanged,
  map,
  switchMap,
  takeUntil,
  tap,
} from 'rxjs/operators';
import { DatatugCoreModule } from '../../../../core/datatug-core.module';
import { SelectableChipsComponent } from '../../../../components/selectable-chips/selectable-chips.component';
import { ListCardComponent } from '../../../../components/list-card/list-card.component';
import { matchesListFilter } from '../../../../components/list-card/list-filter';
import {
  ListSortDirection,
  SORT_BY_NAME,
  SORT_BY_NEWEST,
  applyListDirection,
  compareNames,
} from '../../../../components/list-card/list-sort';
import { PageContentComponent } from '../../../../components/page-content/page-content.component';
import { HostedBoardListComponent } from './hosted-board-list.component';
import { isSharedProjectRef } from '../../../../core/project-context';
import { equalProjectRef } from '../../../../core/project-context';
import { IProjBoard } from '../../../../models/definition/project';
import { IProjectContext } from '../../../../nav/nav-models';
import { DatatugNavContextService } from '../../../../services/nav/datatug-nav-context.service';
import { ProjectAssetsReadService } from '../../../../services/project/project-assets-read.service';
import { qualifiedLocalReadVersionGuidance } from '../../../../services/project/project-query-api.service';
import { DatatugServicesNavModule } from '../../../../services/nav/datatug-services-nav.module';
import { DatatugServicesProjectModule } from '../../../../services/project/datatug-services-project.module';
import { DatatugServicesStoreModule } from '../../../../services/repo/datatug-services-store.module';
import { DatatugServicesUnsortedModule } from '../../../../services/unsorted/datatug-services-unsorted.module';
import { SneatDatatugPageTitleComponent } from '../../../../components/page-title/sneat-datatug-page-title.component';
import { BoardChoicesService } from '../../../core/board-choices.service';
import { projectPageHref, withQuery } from '../../../../nav/project-page-href';

@Component({
  selector: 'sneat-datatug-boards',
  templateUrl: './boards-page.component.html',
  styles: `
    .board-tags { display: block; padding: 4px 12px 0; }
    .board-row-tags { display: flex; flex-wrap: wrap; gap: 4px 8px; margin: 4px 0 0; }
    .board-row-tags ion-chip { margin: 0; }
  `,
  imports: [
    OpenInTerminalComponent,
    DatePipe,
    ErrorStateComponent,
    // `DatatugNavContextService` (injected below) was a plain `@Injectable()`
    // provided by `DatatugServicesNavModule` (it and its whole dependency
    // chain are `providedIn: 'root'` since nav-context-root-singletons),
    // whose own constructor needed
    // `AppContextService` (`DatatugCoreModule`), `ProjectContextService`/
    // `ProjectService` (`DatatugServicesProjectModule`) and
    // `EnvironmentService` (`DatatugServicesUnsortedModule`, itself needing
    // `StoreApiService` from `DatatugServicesStoreModule`) — none of which
    // this page declared, so navigating here from the project side menu's
    // "Boards" item threw `NG0201: No provider found for
    // DatatugNavContextService` (confirmed live, S135, 2026-09-10). Same
    // fix, same cause, as `EnvironmentsPageComponent`/`QueriesPageComponent`
    // (S120 PR #89, S121 Task 17 item B.1) — mirrors the exact module set
    // those pages already declare for the identical transitive chain.
    HostedBoardListComponent,
    DatatugCoreModule,
    DatatugServicesNavModule,
    DatatugServicesProjectModule,
    DatatugServicesStoreModule,
    DatatugServicesUnsortedModule,
    ListCardComponent,
    SelectableChipsComponent,
    PageContentComponent,
    SneatDatatugPageTitleComponent,
    IonHeader,
    IonButtons,
    IonButton,
    IonBackButton,
    IonMenuButton,
    IonToolbar,
    IonContent,
    IonCard,
    IonChip,
    IonIcon,
    IonItem,
    IonItemDivider,
    IonLabel,
    IonList,
    IonNote,
    RouterLink,
  ],
})
export class BoardsPageComponent implements OnInit, OnDestroy {
  private mutationEpoch = 0;
  protected readonly removing = signal('');
  protected readonly mutationError = signal('');
  protected readonly manageIcon = ellipsisVertical;
  private readonly lifecycle = inject(ProjectLifecycleService);
  protected canRemove(): boolean { return !!this.project()?.ref; }
  protected async removeBoard(board: IProjBoard): Promise<void> {
    const ref = this.project()?.ref;
    if (!ref || this.removing() || !this.boards()?.includes(board)) return;
    const epoch = ++this.mutationEpoch;
    const current = () => epoch === this.mutationEpoch && equalProjectRef(ref, this.project()?.ref) && !!this.boards()?.includes(board);
    this.removing.set(board.id); this.mutationError.set('');
    try {
      const result = await this.lifecycle.manage(ref, {kind: 'board', id: board.id}, board.title || board.id, {scopeCurrent: current});
      if (current() && result?.refresh) this.refresh.next(this.refresh.value + 1);
    } catch { if (current()) this.mutationError.set('Project usage could not be opened. Try again.'); }
    finally { if (epoch === this.mutationEpoch) this.removing.set(''); }
  }
  private readonly creation = inject(ProjectItemCreationService);
  newBoard(): void {
    if (!this.canCreateBoard()) return;
    if (this.hostedProject()) {
      const action = this.hostedCreation();
      if (action) void this.router.navigateByUrl(withQuery(action.href, 'environment=' + encodeURIComponent(action.environment)));
      return;
    }
    void this.creation.open(this.project()?.ref, 'board');
  }
  canCreateBoard(): boolean {
    return !!this.project()?.ref && (this.hostedProject() ? !!this.hostedCreation() : !this.unsupportedProject());
  }
  private readonly datatugNavContextService = inject(DatatugNavContextService);
  private readonly errorLogger = inject<IErrorLogger>(ErrorLogger);
  private readonly choices = inject(BoardChoicesService);
  readonly accountFavorites = computed(() => !!this.choices.favorites.actor());
  readonly favoriteState = computed(() => this.choices.favorites.state(this.project()?.ref));
  retryFavorites(): void { this.choices.favorites.load(this.project()?.ref, true); }
  private readonly router = inject(Router);
  protected readonly sortOptions = [SORT_BY_NAME, { ...SORT_BY_NEWEST, label: 'Last modified' }] as const;
  readonly modificationDates = signal<Record<string, string>>({});
  readonly modificationLoading = signal(false);
  readonly modificationError = signal<string | undefined>(undefined);
  private readonly dateReload = signal(0);
  retryDates(): void { this.dateReload.update(value => value + 1); }
  readonly filter = signal('');
  readonly selectedTags = signal<ReadonlySet<string>>(new Set());
  readonly tagItems = computed(() => [...new Set((this.boards() ?? []).flatMap((board) => board.tags ?? []))].sort(compareNames).map((tag) => ({ id: tag, label: tag })));
  readonly sort = signal<string>(SORT_BY_NAME.id);
  readonly direction = signal<ListSortDirection>('asc');
  protected readonly filteredBoards = computed(() => {
    const sort = this.sort();
    const dates = this.modificationDates();
    const filter = this.filter();
    const direction = this.direction();
    const selected = this.selectedTags();
    return (this.boards() ?? [])
      .filter((board) => (!selected.size || (board.tags ?? []).some(tag => selected.has(tag))) && matchesListFilter(filter, board.title, board.id, ...(board.tags ?? [])))
      .sort((a, b) => {
        if (sort === SORT_BY_NEWEST.id) {
          const aDate = dates[a.id], bDate = dates[b.id];
          if (!aDate && bDate) return 1;
          if (aDate && !bDate) return -1;
          if (aDate && bDate) {
            const compared = applyListDirection(Date.parse(aDate) - Date.parse(bDate), direction);
            if (compared) return compared;
          }
          return compareNames(a.title || a.id, b.title || b.id);
        }
        return applyListDirection(
          compareNames(a.title || a.id, b.title || b.id),
          direction,
        );
      });
  });
  readonly favoriteBoards = computed(() => {
    const ref = this.project()?.ref;
    return ref
      ? (this.boards() || []).filter(
          (board) => this.choices.read(ref, board.id).favorite,
        )
      : [];
  });
  boardLink(id: string) {
    const ref = this.project()?.ref;
    return ref
      ? this.router.parseUrl(projectPageHref(ref, ['board', id]))
      : undefined;
  }
  private readonly assets = inject(ProjectAssetsReadService);

  // Signals, not plain fields: this app is zoneless
  // (provideZonelessChangeDetection(), main.ts). Both are written from
  // setProject()/onFolderReceived() below, which are themselves called from
  // inside `.subscribe()` callbacks — a plain field written by a method
  // *called from* an async callback is exactly as zoneless-unsafe as one
  // written directly inside it; neither triggers change detection on its
  // own. See AGENTS.md's "Change detection & state" section and
  // pages/signed-in/project/project-page.component.ts (PR #95) for the
  // established pattern.
  readonly boards = signal<IProjBoard[] | undefined>(undefined);
  readonly loadError = signal<string | undefined>(undefined);
  /** The failure behind `loadError`, worded by the error state (a rate limit, an outage, a missing project). */
  readonly loadFailure = signal<unknown>(undefined);
  /** Specific guidance for a failure we can explain better than the generic words (a local read version mismatch). */
  readonly loadGuidance = signal<string | undefined>(undefined);
  defaultHref?: string;
  readonly project = signal<IProjectContext | undefined>(undefined);
  readonly hostedProject = computed(() => {
    const ref = this.project()?.ref;
    return !!ref && isSharedProjectRef(ref);
  });
  readonly unsupportedProject = computed(() => {
    const ref = this.project()?.ref;
    return !!ref?.spaceID;
  });

  private readonly hostedList = viewChild(HostedBoardListComponent);
  // Read the current owning child directly; never retain a capability emitted by a previous scope.
  private readonly hostedCreation = computed(() => {
    const child = this.hostedList();
    return child && equalProjectRef(this.project()?.ref, child.scope.page.ref()) && child.scope.admitted() && child.scope.canWrite() &&
      !child.scope.loading() && !child.scope.error()
      ? {href: child.newHref(), environment: child.scope.environment()} : undefined;
  });
  ionViewWillEnter(): void {
    // Ionic retains routed pages. Re-entry must read the current authorized catalog.
    this.hostedList()?.reload();
  }

  folderPath = '~';

  private readonly destroyed = new Subject<void>();
  private readonly refresh = new BehaviorSubject(0);

  constructor() {
    effect(() => { this.choices.favorites.actor(); this.choices.favorites.load(this.project()?.ref); });
    effect(onCleanup => {
      this.dateReload();
      const ref = this.project()?.ref;
      const boards = this.boards();
      if (this.sort() !== SORT_BY_NEWEST.id || !ref || !boards) return;
      this.modificationDates.set({});
      this.modificationLoading.set(true);
      this.modificationError.set(undefined);
      const subscription = this.assets.boardModificationDates(ref, boards).subscribe({
        next: dates => { this.modificationDates.set(dates); this.modificationLoading.set(false); },
        error: () => { this.modificationLoading.set(false); this.modificationError.set('Modification dates could not be loaded. Try again.'); },
      });
      onCleanup(() => subscription.unsubscribe());
    });
    combineLatest([this.datatugNavContextService.currentProject, this.refresh])
      .pipe(
        tap(([currentProject]) => {
          if (!equalProjectRef(currentProject?.ref, this.project()?.ref)) {
            ++this.mutationEpoch; this.removing.set(''); this.mutationError.set('');
            this.boards.set(undefined);
            this.selectedTags.set(new Set());
            this.loadError.set(undefined);
          }
          this.project.set(currentProject);
        }),
        map(([currentProject, refresh]) => ({
          ref: currentProject?.ref,
          refresh,
        })),
        distinctUntilChanged(
          (a, b) => a.refresh === b.refresh && equalProjectRef(a.ref, b.ref),
        ),
        switchMap(({ ref }) => {
          this.boards.set(undefined);
          this.loadError.set(undefined);
          this.loadFailure.set(undefined);
          this.loadGuidance.set(undefined);
          return ref && !isSharedProjectRef(ref)
            ? this.assets.boards(ref).pipe(
                map((boards) => ({ status: 'success' as const, boards })),
                catchError((err: unknown) => {
                  this.errorLogger.logError(err, 'Failed to load boards', {
                    show: false,
                  });
                  return of({
                    status: 'error' as const,
                    failure: err,
                    message: qualifiedLocalReadVersionGuidance(err),
                  });
                }),
              )
            : of({ status: 'success' as const, boards: [] as IProjBoard[] });
        }),
        takeUntil(this.destroyed),
      )
      .subscribe({
        next: (result) => {
          if (result.status === 'error') {
            this.boards.set(undefined);
            this.loadFailure.set(result.failure);
            this.loadGuidance.set(result.message ?? undefined);
            this.loadError.set(
              result.message ?? 'Boards could not be loaded. Please try again.',
            );
          } else {
            this.boards.set(result.boards);
          }
        },
        error: (err) =>
          this.errorLogger.logError(
            err,
            'Failed to get current project at Boards page',
          ),
      });
  }

  ngOnDestroy(): void {
    this.destroyed.next();
    this.destroyed.complete();
    this.refresh.complete();
  }

  retryLoad(): void {
    if (this.project()?.ref && !this.unsupportedProject())
      this.refresh.next(this.refresh.value + 1);
  }

  ngOnInit() {
    // A GitHub project's `?ref=` is part of its address: the parent page keeps it.
    this.defaultHref =
      location.pathname.split('/').slice(0, -1).join('/') +
      's' +
      githubRefQuery(
        new URLSearchParams(location.search).get('ref') ?? undefined,
      );
  }
}
