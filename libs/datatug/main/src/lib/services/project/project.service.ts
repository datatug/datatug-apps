import { contextualEnvironmentReadRef } from './contextual-environments';
import { ProjectItemVisibilityService } from '../../project/lifecycle/project-item-visibility.service';
import { annotateProjectSummaryDiscovery } from '../../project/lifecycle/project-summary-discovery';
import { ProjectEnvironmentStateService } from './project-environment-state.service';
import { ProjectQueryApiService } from './project-query-api.service';
import { SneatAuthStateService } from '@sneat/auth-core';
import { of, switchMap, startWith, combineLatest, catchError } from 'rxjs';
import { HttpClient } from '@angular/common/http';
import { Injectable, Injector, inject } from '@angular/core';
import { ISneatApiService } from '@sneat/api';
import { DatatugApiService } from '../base/datatug-api.service';
import { PrivateTokenStoreService } from '@sneat/auth-core';
import {
  GITLAB_REPO_PREFIX,
  STORE_ID_GITHUB_COM,
  STORE_TYPE_GITHUB,
} from '@sneat/core';
import { ErrorLogger, IErrorLogger } from '@sneat/core';
import {
  map,
  Observable,
  ReplaySubject,
  shareReplay,
  take,
  tap,
  throwError,
} from 'rxjs';
import {
  IProjectRef,
  isValidProjectRef,
  projectRefToString,
} from '../../core/project-context';
import { IProjectFull, IProjectSummary } from '../../models/definition/project';
import { buildAgentUrl } from '../repo/agent-url';
import {
  formatGithubProjectId,
  formatGithubProjectApiKey,
  readGithubProjectId,
} from '@datatug/project-address';
import {
  ProjectSummaryStatus,
  SharedProjectSummaryService,
} from './shared-project-summary.service';
import { DatatugStoreServiceFactory } from '../repo/datatug-store-service-factory.service';
import type { ProjectBillingIntent } from './project-query-api.service';

// `providedIn: 'root'` — this service caches project summaries per project
// ref (`projSummary`) so every consumer shares one request and one result.
// A module-listed provider gave each importing standalone component its
// own copy and its own HTTP GET (confirmed live, S126). It must also stay
// root-resolvable because root-provided `DatatugNavContextService` and
// `EnvironmentService` inject it.
@Injectable({ providedIn: 'root' })
export class ProjectService {
  private readonly injector = inject(Injector);
  private get environmentState(): ProjectEnvironmentStateService {
    return this.injector.get(ProjectEnvironmentStateService);
  }
  private readonly errorLogger = inject<IErrorLogger>(ErrorLogger);
  private readonly http = inject(HttpClient);
  private readonly privateTokenStoreService = inject(PrivateTokenStoreService);
  // Injected directly rather than resolved through `SneatApiServiceFactory`:
  // the factory's `getSneatApiService()` used to call `inject()` internally,
  // which throws NG0203 when reached from a UI event handler — exactly the
  // "create new project" path (`NewProjectFormComponent.create()`). The only
  // store type the factory resolves is `firestore`, which is the same root
  // singleton this injection returns, so this is behaviour-preserving. Same
  // pattern as `EnvironmentService` / `SchemaService`.
  private readonly sneatApiService: ISneatApiService =
    inject(DatatugApiService);
  private readonly datatugStoreServiceFactory = inject(
    DatatugStoreServiceFactory,
  );

  // Full agent responses must be scoped to the store as well as the project ID.
  // Different local agents may legitimately serve the same project ID.
  private projects: Record<string, Observable<IProjectFull>> = {};
  // One entry per project, keyed only by projectRefToString(). Only
  // watchProjectSummary() writes to it; getSummary() reads through it.
  private projSummary: Record<
    string,
    ReplaySubject<IProjectSummary | undefined>
  > = {};
  // private readonly projectsCollection: AngularFirestoreCollection;

  constructor() {
    // this.projectsCollection =
    // 	db.collection<IProjectSummary>('ext/datatug/projects');
  }

  public watchProjectSummary(
    projectRef: IProjectRef,
  ): Observable<IProjectSummary | undefined> {
    return this.watchProjectSummaryStatus(projectRef).pipe(
      map((state) => (state.status === 'ready' ? state.summary : undefined)),
    );
  }

  /**
   * The project summary with its status, so a page can tell "not here yet" from "will not come". Only a shared
   * (Space) project reports `failed`; every other kind is `pending` until its summary arrives.
   */
  public watchProjectSummaryStatus(
    projectRef: IProjectRef,
  ): Observable<ProjectSummaryStatus> {
    return this.rawProjectSummaryStatus(projectRef).pipe(
      switchMap((state): Observable<ProjectSummaryStatus> => {
        if (state.status !== 'ready') return of(state);
        const summary = state.summary;
        // Metadata authority does not authorize an environment inventory.
        const metadata = { ...summary, environments: undefined };
        const environmentSummary = this.environmentState
          .watchResult(projectRef, () =>
            of(
              (summary.environments || []).map((environment) => ({
                ...environment,
                title: environment.title || environment.id,
              })),
            ),
          )
          .pipe(
            map((result): ProjectSummaryStatus => ({
              status: 'ready',
              summary:
                result.status === 'ready'
                  ? { ...metadata, environments: result.view.items }
                  : metadata,
            })),
          );
        if (
          !['github', 'github.com'].includes(projectRef.storeId) ||
          projectRef.projectApi === 'cloud'
        )
          return environmentSummary;
        const archive = this.injector
          .get(ProjectItemVisibilityService)
          .archived(projectRef)
          .pipe(
            map((archived) => ({ archived, status: 'ready' as const })),
            startWith({ archived: undefined, status: 'pending' as const }),
            catchError(() =>
              of({ archived: undefined, status: 'unavailable' as const }),
            ),
          );
        return combineLatest([environmentSummary, archive]).pipe(
          map(([result, visibility]): ProjectSummaryStatus =>
            result.status === 'ready'
              ? {
                  ...result,
                  summary: annotateProjectSummaryDiscovery(
                    result.summary,
                    visibility.archived,
                    visibility.status,
                  ),
                }
              : result,
          ),
        );
      }),
    );
  }

  private rawProjectSummaryStatus(
    projectRef: IProjectRef,
  ): Observable<ProjectSummaryStatus> {
    if (
      projectRef.projectApi !== 'cloud' &&
      projectRef.spaceID !== undefined &&
      isValidProjectRef(projectRef)
    )
      return this.injector
        .get(SharedProjectSummaryService)
        .watchStatus(projectRef);
    return this.rawProjectSummary(projectRef).pipe(
      map((summary): ProjectSummaryStatus =>
        summary ? { status: 'ready', summary } : { status: 'pending' },
      ),
      catchError((error) => {
        if (error?.status !== 403 || !contextualEnvironmentReadRef(projectRef))
          return throwError(() => error);
        const selected = { ...projectRef };
        return new Observable<ProjectSummaryStatus>((subscriber) => {
          const subscription = this.injector
            .get(ProjectQueryApiService)
            .watchContextualEnvironments(
              selected,
              () =>
                projectRef.storeId === selected.storeId &&
                projectRef.projectId === selected.projectId &&
                projectRef.spaceID === selected.spaceID &&
                projectRef.projectApi === selected.projectApi &&
                projectRef.branch === selected.branch,
              () => subscriber.next({ status: 'pending' }),
            )
            .subscribe({
              next: (view) =>
                subscriber.next({
                  status: 'contextual',
                  projectId: selected.projectId,
                  view,
                }),
              error: (failure) => subscriber.error(failure),
              complete: () => subscriber.complete(),
            });
          return () => subscription.unsubscribe();
        });
      }),
    );
  }

  private rawProjectSummary(
    projectRef: IProjectRef,
  ): Observable<IProjectSummary | undefined> {
    if (!isValidProjectRef(projectRef)) {
      return throwError(
        () => 'Can not watch project by empty target parameter',
      );
    }
    if (projectRef.projectApi === 'cloud') {
      return this.injector
        .get(SneatAuthStateService)
        .authState.pipe(
          switchMap((auth) =>
            auth.status === 'authenticated' && auth.user?.uid
              ? this.injector
                  .get(ProjectQueryApiService)
                  .summary(projectRef)
                  .pipe(startWith(undefined))
              : of(undefined),
          ),
        );
    }
    if (projectRef.spaceID !== undefined)
      return this.injector.get(SharedProjectSummaryService).watch(projectRef);
    if (projectRef.storeId === 'agent') {
      throw new Error('TEMP DEBUG: storeId === agent, expected firestore');
    }
    const id = projectRefToString(projectRef);
    if (!id) {
      throw new Error('project id is undefined');
    }
    let subj = this.projSummary[id];
    if (subj) {
      console.log(
        'ProjectService.watchProjectSummary() => reusing existing subject',
      );
    } else {
      console.log(
        'ProjectService.watchProjectSummary() => creating new subject for',
        id,
      );
      this.projSummary[id] = subj = new ReplaySubject(1);
      const summary$ =
        projectRef.storeId === 'firestore'
          ? this.datatugStoreServiceFactory
              .getDatatugStoreService(projectRef.storeId)
              .getProjectSummary(projectRef.projectId)
              .pipe(
                tap((summary) =>
                  console.log(
                    `ProjectService.watchProject(${id}) => summary:`,
                    summary,
                  ),
                ),
              )
          : this.getProjectSummaryRequest(projectRef);
      summary$.subscribe(subj);
    }
    return subj.asObservable();
  }

  public getFull(projectRef: IProjectRef): Observable<IProjectFull> {
    if (!projectRef) {
      throw new Error('target is a required parameter for getFull()');
    }
    if (
      projectRef.spaceID !== undefined ||
      projectRef.projectApi !== undefined ||
      projectRef.branch !== undefined
    )
      return throwError(
        () =>
          new Error(
            'Project full reads are unavailable for this connection or branch',
          ),
      );
    const cacheKey = JSON.stringify([
      projectRef.storeId,
      projectRef.projectId,
      projectRef.branch,
      projectRef.projectApi,
    ]);
    let $project = this.projects[cacheKey];
    if ($project) {
      return $project;
    }
    $project = this.http
      .get<IProjectFull>(
        buildAgentUrl(projectRef.storeId, '/projects/project_full'),
        {
          params: { id: projectRef.projectId },
        },
      )
      .pipe(
        switchMap((full) =>
          this.environmentState
            .watch(projectRef, () => of(full.environments || []))
            .pipe(
              map((view) => ({
                ...full,
                environments: view.items.map((environment) => ({
                  ...full.environments?.find(
                    (old) => old.id === environment.id,
                  ),
                  ...environment,
                })),
              })),
            ),
        ),
        shareReplay({ bufferSize: 1, refCount: true }),
      );
    this.projects[cacheKey] = $project;
    return $project;
  }

  /** One-shot read of the same cached summary watchProjectSummary() serves. */
  public getSummary(
    projectRef: IProjectRef,
    forceReload = false,
  ): Observable<IProjectSummary | undefined> {
    if (forceReload) {
      if (!isValidProjectRef(projectRef))
        return throwError(
          () => new Error('Open a valid project before loading its summary.'),
        );
      if (projectRef.spaceID !== undefined || projectRef.projectApi === 'cloud')
        return this.injector.get(ProjectQueryApiService).summary(projectRef);
      if (projectRef.storeId === 'firestore')
        return this.datatugStoreServiceFactory
          .getDatatugStoreService(projectRef.storeId)
          .getProjectSummary(projectRef.projectId);
      return this.getProjectSummaryRequest(projectRef);
    }
    return this.watchProjectSummary(projectRef).pipe(take(1));
  }

  private getProjectSummaryRequest(
    projectRef: IProjectRef,
  ): Observable<IProjectSummary | undefined> {
    if (!projectRef) {
      return throwError(() => 'target is a required parameter');
    }
    const { storeId, projectId } = projectRef;
    if (!storeId) {
      return throwError(() => 'target.storeId is a required parameter');
    }
    if (
      projectRef.branch &&
      projectRef.spaceID === undefined &&
      projectRef.projectApi !== 'cloud' &&
      !['github.com', 'github', 'firestore'].includes(storeId) &&
      !storeId.startsWith(GITLAB_REPO_PREFIX)
    ) {
      return this.injector.get(ProjectQueryApiService).summary(projectRef);
    }
    if (
      storeId === STORE_ID_GITHUB_COM ||
      storeId === STORE_TYPE_GITHUB ||
      storeId.startsWith(GITLAB_REPO_PREFIX)
    ) {
      let projectId = projectRef.projectId;
      if (projectRef.branch) {
        const address = readGithubProjectId(projectId);
        if (!address.ok)
          return throwError(
            () => new Error('Invalid GitHub project reference'),
          );
        if (address.id.ref && address.id.ref !== projectRef.branch)
          return throwError(
            () => new Error('Project branch conflicts with its GitHub address'),
          );
        projectId = formatGithubProjectId({
          ...address.id,
          ref: projectRef.branch,
        });
      }
      const storeService =
        this.datatugStoreServiceFactory.getDatatugStoreService(storeId);
      return storeService.getProjectSummary(projectId);
    }
    return this.http.get<IProjectSummary>(
      buildAgentUrl(storeId, '/projects/project_summary'),
      {
        params: {
          id: projectId,
          ...(projectRef.branch ? { branch: projectRef.branch } : {}),
        },
      },
    );
  }

  public createNewProject(
    storeId: string,
    projData: ICreateProjectData,
  ): Observable<string> {
    if (storeId !== 'firestore') {
      return throwError(() => new Error('unknown store type: ' + storeId));
    }
    // The path is relative to the API base URL, which already ends in `/v0/`
    // (`DefaultSneatAppApiBaseUrl`). A leading slash here produced
    // `https://api.sneat.cloud/v0//datatug/...` — a double slash that 404s.
    // The store also travels as `?store=` (not in the body), exactly like the
    // datatug CLI agent's create_project endpoint.
    return this.sneatApiService
      .post<ICreateProjectData, { id: string }>(
        'datatug/projects/create_project?store=firestore',
        {
          ...projData,
          billingIntent: projData.billingIntent ?? 'personal_pro',
        },
      )
      .pipe(map((response) => response.id));
  }

  /**
   * Permanently deletes an empty personal DataTug cloud project. The API refuses a project that holds queries or
   * environments with 409 `project_not_empty`; archive that one instead.
   */
  public deleteCloudProject(projectId: string): Observable<void> {
    return this.sneatApiService
      .post<{ project: string }, unknown>(
        'datatug/projects/delete_project?store=firestore',
        { project: projectId },
      )
      .pipe(map(() => undefined));
  }

  /** Archives (sets aside in lists, keeps everything) or restores a personal DataTug cloud project. */
  public setCloudProjectArchived(
    projectId: string,
    archived: boolean,
  ): Observable<void> {
    return this.sneatApiService
      .post<{ project: string; archived: boolean }, unknown>(
        'datatug/projects/archive_project?store=firestore',
        { project: projectId, archived },
      )
      .pipe(map(() => undefined));
  }

  /** Archives (hides from every member's lists, keeps everything and everyone) or restores a Space project. Owner only. */
  public setSpaceProjectArchived(
    spaceID: string,
    projectID: string,
    archived: boolean,
  ): Observable<void> {
    return this.sneatApiService
      .post<{ spaceID: string; project: string; archived: boolean }, unknown>(
        'datatug/projects/archive_project?store=firestore',
        { spaceID, project: projectID, archived },
      )
      .pipe(map(() => undefined));
  }

  /** Hides/restores the actor's DataTug project-list entry; never archives its GitHub repository. */
  public setGithubProjectArchived(
    ref: IProjectRef,
    archived: boolean,
  ): Observable<void> {
    const address = readGithubProjectId(ref.projectId);
    if (!['github', 'github.com'].includes(ref.storeId) || !address.ok)
      return throwError(() => new Error('Choose a registered GitHub project.'));
    const project = formatGithubProjectApiKey({
      repo: address.id.repo,
      org: address.id.org,
      folder: address.id.folder,
    });
    return this.sneatApiService
      .post<{ project: string; archived: boolean }, unknown>(
        'datatug/projects/archive_project?store=github.com',
        { project, archived },
      )
      .pipe(map(() => undefined));
  }
}

export interface ICreateProjectData {
  title: string;
  userIDs: string[];
  billingIntent?: ProjectBillingIntent;
  spaceID?: string;
}

export interface ICreateProjectItemRequest {
  title: string;
  folder: '~' | string;
}
