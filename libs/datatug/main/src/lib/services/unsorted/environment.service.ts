import { Injectable, Injector, inject } from '@angular/core';
import { IRecord } from '@sneat/data';
import { Observable, of, throwError } from 'rxjs';

import { DatatugApiService } from '../base/datatug-api.service';
import { STORE_ID_GITHUB_COM, STORE_TYPE_GITHUB } from '@sneat/core';
import { startWith, tap } from 'rxjs/operators';
import { IProjectRef } from '../../core/project-context';
import { CreateNamedRequest } from '../../dto/requests';
import { IOptionallyTitled } from '../../models/core';
import {
  IEnvironmentFull,
  IEnvironmentSummary,
} from '../../models/definition/environments';
import { ICatalogTables } from '../../models/definition/apis/database';
import { createProjItem } from '../base/create-object';
import { ProjectContextService } from '../project/project-context.service';
import { ProjectService } from '../project/project.service';
import { ProjectAssetsReadService } from '../project/project-assets-read.service';
import { StoreApiService } from '../repo/store-api.service';
import { GithubProjectReaderService } from '../repo/github/github-project-reader.service';

const isGithubStoreId = (storeId: string): boolean =>
  storeId === STORE_ID_GITHUB_COM || storeId === STORE_TYPE_GITHUB;

/** A project that lives on DataTug Cloud (Firestore store, a Space or the cloud project API), never behind the local agent. */
const isHostedProject = (projectRef: IProjectRef): boolean =>
  projectRef.storeId === 'firestore' ||
  projectRef.spaceID !== undefined ||
  projectRef.projectApi === 'cloud';

const getEnvCacheKey = (projectRef: IProjectRef, env: string): string => {
  return JSON.stringify([
    projectRef.storeId,
    projectRef.projectId,
    projectRef.branch,
    projectRef.spaceID,
    projectRef.projectApi,
    env,
  ]);
};

const envSummaryCache: Record<string, IEnvironmentSummary> = {};

// `providedIn: 'root'` — `DatatugNavContextService` (also root-provided)
// injects this directly, so it must be root-resolvable too, not only
// available to components that happen to import
// `DatatugServicesUnsortedModule`.
@Injectable({ providedIn: 'root' })
export class EnvironmentService {
  private readonly projectContextService = inject(ProjectContextService);
  private readonly api = inject(DatatugApiService);
  private readonly projectService = inject(ProjectService);
  private readonly storeApiService = inject(StoreApiService);
  private readonly githubReader = inject(GithubProjectReaderService);
  private readonly injector = inject(Injector);

  /** Load folder identities and their optional presentation metadata together. */
  public listEnvironments(
    project: IProjectRef,
  ): Observable<IEnvironmentFull[]> {
    return this.injector.get(ProjectAssetsReadService).environments(project);
  }

  createEnvironment = (
    request: CreateNamedRequest,
  ): Observable<IRecord<IOptionallyTitled>> =>
    createProjItem<IEnvironmentSummary>(
      this.api,
      'datatug/environment/create_environment',
      request,
    );

  putConnection(): Observable<IEnvironmentSummary> {
    return throwError(() => '');
  }

  public getEnvSummary(
    projectRef: IProjectRef,
    env: string,
    forceReload = false,
  ): Observable<IEnvironmentSummary> {
    if (!projectRef) {
      return throwError(() => '"projRef" is a required parameter');
    }
    if (!env) {
      return throwError(() => '"env" is a required parameter');
    }
    // A Space or Cloud project has no local agent behind it: its environments are read through `environments/state`
    // (the Overview's read), and the agent's `environment-summary` (connections, DB servers) does not exist for it.
    // Asking localhost would be refused and shown as a DataTug Cloud error, so no request is made.
    if (isHostedProject(projectRef)) {
      return of({ id: env, title: env });
    }
    const cacheKey = getEnvCacheKey(projectRef, env);
    const cached = envSummaryCache[cacheKey];
    if (cached && !forceReload) {
      return of(cached);
    }
    const request$: Observable<IEnvironmentSummary> = isGithubStoreId(
      projectRef.storeId,
    )
      ? (this.githubReader.getEnvironmentSummary(
          projectRef.projectId,
          env,
        ) as unknown as Observable<IEnvironmentSummary>)
      : this.storeApiService.get<IEnvironmentSummary>(
          projectRef.storeId,
          '/environment-summary',
          {
            params: {
              proj: projectRef.projectId,
              env,
            },
          },
        );
    const result = request$.pipe(
      tap((envSummary) => {
        envSummaryCache[cacheKey] = envSummary;
      }),
    );
    return cached ? result.pipe(startWith(cached)) : result;
  }

  /**
   * GET /datatug/catalog-tables (Task 17 item A.2, S121) — the catalog's
   * table/view identity list `EnvDbPageComponent` needs. Param names
   * (proj/env/catalog) match the server's own `paramAlias` widening
   * (`getCatalogTablesHandler`, datatug-cli).
   */
  public getCatalogTables(
    projectRef: IProjectRef,
    env: string,
    catalog: string,
  ): Observable<ICatalogTables> {
    if (isGithubStoreId(projectRef.storeId)) {
      return this.githubReader.getCatalogTables(
        projectRef.projectId,
        env,
        catalog,
      ) as unknown as Observable<ICatalogTables>;
    }
    return this.storeApiService.get<ICatalogTables>(
      projectRef.storeId,
      '/catalog-tables',
      {
        params: {
          proj: projectRef.projectId,
          env,
          catalog,
        },
      },
    );
  }
}
