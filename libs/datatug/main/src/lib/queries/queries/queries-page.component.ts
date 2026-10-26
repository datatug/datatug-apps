import { Component, effect, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Params, Router } from '@angular/router';
import {
  IonBackButton,
  IonButtons,
  IonCard,
  IonCardContent,
  IonContent,
  IonHeader,
  IonIcon,
  IonItem,
  IonItemDivider,
  IonLabel,
  IonList,
  IonSegment,
  IonSegmentButton,
  IonSpinner,
  IonToolbar,
} from '@ionic/angular';
import { ErrorLogger, IErrorLogger } from '@sneat/core';
import {
  ViewDidEnter,
  ViewDidLeave,
  ViewWillEnter,
} from '@ionic/angular';
import { DatatugCoreModule } from '../../core/datatug-core.module';
import { IProjectContext } from '../../nav/nav-models';
import { projectPageHref } from '../../nav/project-page-href';
import { ProjectContextService } from '../../services/project/project-context.service';
import { DatatugServicesNavModule } from '../../services/nav/datatug-services-nav.module';
import { DatatugQueriesServicesModule } from '../datatug-queries-services.module';
import { QueriesTabComponent } from './queries-tab.component';
import { PageContentComponent } from '../../components/page-content/page-content.component';
import { ProjectQueriesPreviewComponent } from '../../pages/signed-in/project/project-queries-preview.component';
import { SneatDatatugPageTitleComponent } from '../../components/page-title/sneat-datatug-page-title.component';
import {
  ChallengeCatalogService,
  type ChallengeCatalogEntry,
} from '../../challenges/challenge-catalog.service';

const views = ['all', 'folders'] as const;
type View = (typeof views)[number];
const sources = ['shared', 'personal'] as const;
type Source = (typeof sources)[number];

@Component({
  selector: 'sneat-datatug-sql-queries',
  templateUrl: './queries-page.component.html',
  styleUrls: ['./queries-page.component.scss'],
  imports: [
    // `QueriesTabComponent` (rendered in this page's own template below)
    // injects `QueriesService` (still a plain `@Injectable()`, provided by
    // these modules) and `DatatugNavContextService` (now `providedIn: 'root'`,
    // nav-context-root-singletons, along with its own constructor dependency
    // `AppContextService`). `queries` (this page's own bare route,
    // `routes/datatug-routing-proj.ts`) had no ancestor route or module
    // supplying any of them, so `QueriesTabComponent`'s constructor threw
    // `NG0201: No provider found for QueriesService` on every navigation to
    // this route, direct or in-app — before that, its own
    // `dataTugNavContextService.currentProject` subscription
    // (`loadQueries()`) is exactly the mechanism `env-db-table.page.ts` and
    // `query-page.component.ts` already use to resolve the current project
    // from the URL (`DatatugNavContextService.processUrl()` parses
    // `location.href` directly), so it never got a chance to run — the page
    // sat on its default empty folder forever, no queries, no error
    // surfaced past the crashed child. Same fix, and same cause, as
    // `EnvDbPageComponent`, `EnvDbTablePageComponent` and
    // `QueryPageComponent`: this standalone component's own `imports` — not
    // `QueriesTabComponent`'s — is what a parent-then-child template render
    // resolves against, mirroring `ProjectPageComponent` supplying
    // `DatatugServicesUnsortedModule` for its own child
    // `DatatugFolderComponent`.
    DatatugCoreModule,
    DatatugServicesNavModule,
    DatatugQueriesServicesModule,
    IonButtons,
    IonHeader,
    IonToolbar,
    IonBackButton,
    SneatDatatugPageTitleComponent,
    IonIcon,
    IonSegmentButton,
    IonLabel,
    IonCard,
    IonCardContent,
    IonItem,
    IonItemDivider,
    IonList,
    IonSpinner,
    QueriesTabComponent,
    ProjectQueriesPreviewComponent,
    PageContentComponent,
    IonSegment,
    IonContent,
  ],
})
export class QueriesPageComponent
  implements ViewWillEnter, ViewDidEnter, ViewDidLeave
{
  private readonly errorLogger = inject<IErrorLogger>(ErrorLogger);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly projectContext = inject(ProjectContextService);
  private readonly challengeCatalog = inject(ChallengeCatalogService);
  public readonly challenges = signal<readonly ChallengeCatalogEntry[]>([]);
  public readonly challengesLoading = signal(false);
  public readonly challengesError = signal<string | undefined>(undefined);
  /** Races a slow catalog read from a previous project; only the latest may write. */
  private challengesRequest = 0;

  public isActiveView = false;

  /**
   * "All" is the flat list of every shared query; "By folder" is the folder tree of one source. A legacy
   * `?tab=personal|shared` or `?folder=` link opens the folder view.
   */
  protected readonly view = signal<View>('all');
  /** Which folder tree "By folder" browses. */
  protected readonly source = signal<Source>('shared');

  public project?: IProjectContext;

  protected readonly currentProjectRef = toSignal(
    this.projectContext.current$,
    { initialValue: undefined },
  );

  public get defaultBackHref(): string {
    return projectPageHref(this.project?.ref ?? this.currentProjectRef());
  }

  constructor() {
    effect(() => {
      const ref = this.currentProjectRef();
      void this.loadChallenges(ref);
    });
    this.route.queryParamMap.subscribe((q) => {
      const tab = q.get('tab');
      const legacySource = sources.find((source) => source === tab);
      const view = views.find((candidate) => candidate === q.get('view'));
      // A legacy `?tab=` link or a `?folder=` deep link is a folder-tree address.
      this.view.set(
        view ?? (legacySource || q.get('folder') ? 'folders' : 'all'),
      );
      this.source.set(legacySource ?? 'shared');
    });
  }

  public setView(value: unknown): void {
    const view = views.find((candidate) => candidate === value);
    if (!view || view === this.view()) return;
    this.view.set(view);
    this.setUrlParams({
      view: view === 'all' ? null : view,
      tab: null,
      folder: null,
    });
  }

  /**
   * Lists the project's published challenge revisions beside both query views.
   * A delayed read is applied only for the exact project key it began with, and
   * only if no later read has superseded it, so a previous project's loading or
   * error state can never overwrite the current one.
   */
  private async loadChallenges(
    ref: IProjectContext['ref'] | undefined,
  ): Promise<void> {
    const key = ref ? JSON.stringify(ref) : '';
    const request = ++this.challengesRequest;
    this.challengesLoading.set(true);
    this.challengesError.set(undefined);
    this.challenges.set([]);
    try {
      const result = await new Promise<{
        readonly entries: readonly ChallengeCatalogEntry[];
        readonly error?: string;
      }>((resolve) => {
        this.challengeCatalog.list(ref).subscribe({
          next: resolve,
          error: (error: unknown) =>
            resolve({
              entries: [],
              error:
                error instanceof Error
                  ? error.message
                  : 'Challenges could not be listed.',
            }),
        });
      });
      if (request !== this.challengesRequest) return;
      if (key !== this.projectKey()) return;
      this.challenges.set(result.entries);
      this.challengesError.set(result.error);
    } finally {
      if (request === this.challengesRequest) this.challengesLoading.set(false);
    }
  }

  private projectKey(): string {
    const ref = this.currentProjectRef();
    return ref ? JSON.stringify(ref) : '';
  }

  public setSource(value: unknown): void {
    const source = sources.find((candidate) => candidate === value);
    if (!source || source === this.source()) return;
    this.source.set(source);
    this.setUrlParams({ view: 'folders', tab: source, folder: null });
  }

  private setUrlParams(queryParams: Params): void {
    this.router
      .navigate([], {
        relativeTo: this.route,
        queryParams,
        queryParamsHandling: 'merge',
      })
      .catch(
        this.errorLogger.logErrorHandler(
          'failed to update url with query parameters',
        ),
      );
  }

  ionViewWillEnter(): void {
    // Query lists have no fragment-based deep links. Clear an incoming
    // fragment without routing so unrelated query parameters and Back history
    // remain untouched.
    if (window.location.hash) {
      window.history.replaceState(
        window.history.state,
        '',
        window.location.pathname + window.location.search,
      );
    }
    this.isActiveView = true;
  }

  ionViewDidEnter(): void {
    // Lifecycle hook - no action needed
  }

  ionViewDidLeave(): void {
    this.isActiveView = false;
  }

  reloadQueries(): void {
    // this.loadQueries();
  }
}
