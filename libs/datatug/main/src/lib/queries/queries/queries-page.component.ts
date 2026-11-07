import { OpenInTerminalComponent } from '../../components/open-in-terminal/open-in-terminal.component';
import { Component, inject, Injector, signal, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { combineLatest, of } from 'rxjs';
import { ActivatedRoute, Params, Router } from '@angular/router';
import {
  IonBackButton,
  IonButtons,
  IonButton,
  IonCard,
  IonContent,
  IonHeader,
  IonIcon,
  IonItemDivider,
  IonLabel,
  IonSegment,
  IonSegmentButton,
  IonToolbar,
} from '@ionic/angular';
import { ErrorLogger, IErrorLogger } from '@sneat/core';
import { ViewDidEnter, ViewDidLeave, ViewWillEnter } from '@ionic/angular';
import { equalProjectRef } from '../../core/project-context';
import { DatatugCoreModule } from '../../core/datatug-core.module';
import { IProjectContext } from '../../nav/nav-models';
import { projectPageHref } from '../../nav/project-page-href';
import { ProjectContextService } from '../../services/project/project-context.service';
import { DatatugServicesNavModule } from '../../services/nav/datatug-services-nav.module';
import { DatatugQueriesServicesModule } from '../datatug-queries-services.module';
import { QueriesUiService } from '../queries-ui.service';
import { QueriesTabComponent } from './queries-tab.component';
import { PageContentComponent } from '../../components/page-content/page-content.component';
import { ProjectQueriesPreviewComponent } from '../../pages/signed-in/project/project-queries-preview.component';
import { SneatDatatugPageTitleComponent } from '../../components/page-title/sneat-datatug-page-title.component';

const views = ['all', 'folders'] as const;
type View = (typeof views)[number];
const sources = ['shared', 'personal'] as const;
type Source = (typeof sources)[number];

@Component({
  selector: 'sneat-datatug-sql-queries',
  templateUrl: './queries-page.component.html',
  styleUrls: ['./queries-page.component.scss'],
  imports: [
    OpenInTerminalComponent,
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
    IonButton,
    IonHeader,
    IonToolbar,
    IonBackButton,
    SneatDatatugPageTitleComponent,
    IonIcon,
    IonSegmentButton,
    IonLabel,
    IonCard,
    IonItemDivider,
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
  private readonly injector = inject(Injector);
  public isActiveView = false;
  private hasEntered = false;
  private readonly preview = viewChild(ProjectQueriesPreviewComponent);
  private readonly folderTab = viewChild(QueriesTabComponent);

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
    combineLatest([
      this.route.queryParamMap,
      this.route.fragment ?? of(null),
    ]).subscribe(([q, fragment]) => {
      const tab = q.get('tab');
      const legacySource = sources.find((source) => source === tab);
      const fragmentView = fragment?.startsWith('view=')
        ? fragment.slice(5)
        : undefined;
      const view =
        views.find((candidate) => candidate === fragmentView) ??
        views.find((candidate) => candidate === q.get('view'));
      // A legacy `?tab=` link or a `?folder=` deep link is a folder-tree address.
      this.view.set(
        view ?? (legacySource || q.get('folder') ? 'folders' : 'all'),
      );
      this.source.set(legacySource ?? 'shared');
    });
  }

  protected newQuery(): void {
    const ref = this.currentProjectRef();
    if (ref) {
      this.injector
        .get(QueriesUiService)
        .openNewQuery(ref)
        .catch(this.errorLogger.logErrorHandler('failed to open new query'));
    }
  }

  public setView(value: unknown): void {
    const view = views.find((candidate) => candidate === value);
    if (!view || view === this.view()) return;
    this.view.set(view);
    this.setUrlParams(
      { view: null, tab: null, folder: null },
      view === 'folders' ? 'view=folders' : undefined,
    );
  }

  public setSource(value: unknown): void {
    const source = sources.find((candidate) => candidate === value);
    if (!source || source === this.source()) return;
    this.source.set(source);
    this.setUrlParams(
      { view: null, tab: source, folder: null },
      'view=folders',
    );
  }

  private setUrlParams(queryParams: Params, fragment?: string): void {
    this.router
      .navigate([], {
        relativeTo: this.route,
        queryParams,
        queryParamsHandling: 'merge',
        fragment,
      })
      .catch(
        this.errorLogger.logErrorHandler(
          'failed to update url with query parameters',
        ),
      );
  }

  ionViewWillEnter(): void {
    if (this.hasEntered && !this.isActiveView) this.reloadQueries();
    this.hasEntered = true;
    this.isActiveView = true;
  }

  ionViewDidEnter(): void {
    // Lifecycle hook - no action needed
  }

  ionViewDidLeave(): void {
    this.isActiveView = false;
  }

  reloadQueries(): void {
    const ref = this.currentProjectRef();
    if (!ref) return;
    this.preview()?.reload(ref);
    const folder = this.folderTab();
    if (folder && equalProjectRef(ref, folder.project()?.ref))
      folder.retryLoad();
  }
}
