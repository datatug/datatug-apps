import { Injectable, inject } from '@angular/core';
import {
  Observable,
  forkJoin,
  from,
  mergeMap,
  of,
  throwError,
  toArray,
} from 'rxjs';
import { HttpClient } from '@angular/common/http';
import { map, switchMap } from 'rxjs/operators';
import { STORE_ID_GITHUB_COM, STORE_TYPE_GITHUB } from '@sneat/core';
import { buildAgentUrl } from '../repo/agent-url';
import { GITHUB_READ_ONLY_MESSAGE } from '../repo/store-api.service';
import { GithubProjectReaderService } from '../repo/github/github-project-reader.service';
import { IProjectRef } from '../../core/project-context';
import { GetServerDatabasesRequest } from '../../dto/requests';
import {
  IDbCatalogSummary,
  IDbServer,
  IDbServerSummary,
  IProjDbServerEnvironmentUsage,
  IProjDbServerSummary,
} from '../../models/definition/apis/database';
import { ProjectContextService } from '../project/project-context.service';
import { ProjectService } from '../project/project.service';
import { ProjectItemVisibilityService } from '../../project/lifecycle/project-item-visibility.service';
import { githubProjectAddressForRef } from '../project/project-assets-read.service';
import { isCanonicalPublicDemo } from '../../detective/public-scenario-catalog';

const isGithubStoreId = (storeId: string): boolean =>
  storeId === STORE_ID_GITHUB_COM || storeId === STORE_TYPE_GITHUB;

/**
 * `getDbServerSummary()`/`getServerDatabases()` (below) both call a live
 * DataTug agent's own HTTP endpoints (`/dbserver-summary`,
 * `/dbserver-databases`) — there is no equivalent static file in a GitHub
 * repo to read instead (datatug-core's own file layout has no per-server
 * "live database list" artifact; `getGithubDbServers()`, above, already
 * covers everything a GitHub repo *can* answer — the distinct
 * `{driver, host}` pairs declared across `environments/<id>/<id>.env.json`). A
 * GitHub-store project reaching `DbserverPageComponent` (by clicking a
 * server row on the Servers page, which this task's own
 * `getGithubDbServers()` populates) would otherwise hit `buildAgentUrl()`
 * with a GitHub store id, producing a raw failed-fetch/404 rather than an
 * explanatory message — guarded the same way `query-page.component.ts`'s own
 * `GITHUB_QUERY_RUN_MESSAGE` guards running a query.
 */
export const GITHUB_DBSERVER_DETAIL_MESSAGE =
  'This project is browsed read-only from GitHub — live database details need a DataTug agent. Clone the repo and run `datatug serve --project <path>` to see them.';

@Injectable({ providedIn: 'root' })
export class DbServerService {
  private readonly http = inject(HttpClient);
  private readonly projectContextService = inject(ProjectContextService);
  private readonly projectService = inject(ProjectService);
  private readonly githubReader = inject(GithubProjectReaderService);
  private readonly visibility = inject(ProjectItemVisibilityService);

  public getDbServerSummary(dbServer: IDbServer): Observable<IDbServerSummary> {
    const target = this.projectContextService?.current;
    if (!target) {
      return throwError(new Error('projectContextService.current is not set'));
    }
    if (isGithubStoreId(target.storeId)) {
      return throwError(() => new Error(GITHUB_DBSERVER_DETAIL_MESSAGE));
    }
    const params = {
      proj: target.projectId,
      ...dbServer,
    };
    return this.http.get<IDbServerSummary>(
      buildAgentUrl(target.storeId, '/dbserver-summary'),
      { params },
    );
  }

  public getServerDatabases(
    request: GetServerDatabasesRequest,
  ): Observable<IDbCatalogSummary[]> {
    const target = this.projectContextService.current;
    if (!target) {
      throw new Error('projectContextService.current is not defined');
    }
    if (isGithubStoreId(target.storeId)) {
      return throwError(() => new Error(GITHUB_DBSERVER_DETAIL_MESSAGE));
    }
    const params = {
      ...request.dbServer,
      proj: request.project || target.projectId,
    };
    return this.http.get<IDbCatalogSummary[]>(
      buildAgentUrl(target.storeId, '/dbserver-databases'),
      { params },
    );
  }

  public addDbServer(dbServer: IDbServer): Observable<IDbServerSummary> {
    const target = this.projectContextService.current;
    if (!target) {
      throw new Error('this.projectContextService.current is not defined');
    }
    if (isGithubStoreId(target.storeId)) {
      return throwError(() => new Error(GITHUB_READ_ONLY_MESSAGE));
    }
    const params = { proj: target.projectId, ...dbServer };
    return this.http.post<IDbServerSummary>(
      buildAgentUrl(target.storeId, '/dbserver-add'),
      undefined,
      { params },
    );
  }

  public deleteDbServer(dbServer: IDbServer): Observable<void> {
    const target = this.projectContextService.current;
    if (!target) {
      throw new Error('this.projectContextService.current is not defined');
    }
    if (isGithubStoreId(target.storeId)) {
      return throwError(() => new Error(GITHUB_READ_ONLY_MESSAGE));
    }
    const params = { proj: target.projectId, ...dbServer };
    return this.http.delete<void>(
      buildAgentUrl(target.storeId, '/dbserver-delete'),
      { params },
    );
  }

  public getDbServers(
    projectRef: IProjectRef,
  ): Observable<IProjDbServerSummary[]> {
    if (isGithubStoreId(projectRef.storeId)) {
      return this.getGithubDbServers(githubProjectAddressForRef(projectRef));
    }
    return this.projectService.getFull(projectRef).pipe(
      map((p) => {
        const byKey = new Map<
          string,
          {
            dbServer: IDbServer;
            declaredDatabasesCount: number;
            environments: Map<string, number>;
            lifecycleId?: string;
            archived?: boolean;
          }
        >();
        const addServer = (
          dbServer: IDbServer,
          declaredDatabasesCount: number,
          lifecycleId?: string,
          archived?: boolean,
        ) => {
          const key = serverKey(dbServer);
          const existing = byKey.get(key);
          if (existing) {
            if (lifecycleId) existing.lifecycleId = lifecycleId;
            existing.archived ||= archived;
            existing.declaredDatabasesCount = Math.max(
              existing.declaredDatabasesCount,
              declaredDatabasesCount,
            );
            return existing;
          }
          const added = {
            dbServer,
            declaredDatabasesCount,
            environments: new Map<string, number>(),
            lifecycleId,
            archived,
          };
          byKey.set(key, added);
          return added;
        };

        for (const driver of p.dbDrivers ?? []) {
          for (const server of driver.servers ?? []) {
            addServer(
              {
                ...server.server,
                driver: server.server.driver || driver.id,
              },
              server.catalogs?.length ?? 0,
              nativeServerLifecycleId(driver.id, server.id),
              server.archived,
            );
          }
        }
        for (const legacy of p.dbServers ?? []) {
          addServer(
            legacy.dbServer,
            legacy.databases?.length ?? 0,
            nativeServerLifecycleId(legacy.dbServer.driver, legacy.id),
            legacy.archived,
          );
        }
        for (const environment of p.environments ?? []) {
          for (const candidate of environment.dbServers ??
            environment.dbServer ??
            []) {
            const entry = addServer(
              {
                driver: candidate.driver,
                host: candidate.host ?? '',
                ...(candidate.port === undefined
                  ? {}
                  : { port: candidate.port }),
                ...(candidate.path === undefined
                  ? {}
                  : { path: candidate.path }),
              },
              0,
            );
            entry.environments.set(
              environment.id,
              (entry.environments.get(environment.id) ?? 0) +
                (candidate.catalogs?.length ?? 0),
            );
          }
        }

        return [...byKey.values()].map((entry) => {
          const environments = [...entry.environments].map(
            ([envId, databasesCount]) => ({ envId, databasesCount }),
          );
          return {
            dbServer: entry.dbServer,
            ...(entry.lifecycleId ? { lifecycleId: entry.lifecycleId } : {}),
            ...(entry.archived ? { archived: true } : {}),
            databasesCount: environments.length
              ? environments.reduce(
                  (sum, environment) => sum + environment.databasesCount,
                  0,
                )
              : entry.declaredDatabasesCount,
            ...(environments.length ? { environments } : {}),
          };
        });
      }),
    );
  }

  /** Discovery only: direct server verification and execution retain the complete declarations above. */
  public listActiveDbServers(
    projectRef: IProjectRef,
  ): Observable<IProjDbServerSummary[]> {
    return this.getDbServers(projectRef).pipe(
      switchMap((rows) => {
        if (
          isCanonicalPublicDemo(projectRef) ||
          !rows.some((row) => row.lifecycleId)
        )
          return of(rows.filter((row) => !row.archived));
        return this.visibility
          .archived(projectRef, { required: true })
          .pipe(
            map((archived) =>
              rows.filter(
                (row) =>
                  !row.archived &&
                  (!row.lifecycleId ||
                    !archived.has(JSON.stringify(['server', row.lifecycleId]))),
              ),
            ),
          );
      }),
    );
  }

  /**
   * Aggregates the distinct `{driver, host}` db servers this project's
   * environments declare (unioned across every `environments/<id>/<id>.env.json`)
   * Native dbs definitions retain their owning IDs; environment-only endpoints
   * are references, so they do not acquire lifecycle authority from aggregation.
   */
  private getGithubDbServers(
    projectId: string,
  ): Observable<IProjDbServerSummary[]> {
    const environments = this.githubReader.listEnvironmentIds(projectId).pipe(
      switchMap((envIds) =>
        envIds.length
          ? forkJoin(
              envIds.map((envId) =>
                this.githubReader.getEnvironmentSummary(projectId, envId),
              ),
            )
          : of([]),
      ),
      map((summaries) => {
        const byKey = new Map<
          string,
          { dbServer: IDbServer; environments: IProjDbServerEnvironmentUsage[] }
        >();
        for (const summary of summaries) {
          for (const s of summary.dbServers || []) {
            const key = serverKey(s);
            const environments = byKey.get(key)?.environments ?? [];
            environments.push({
              envId: summary.id,
              databasesCount: s.catalogs?.length || 0,
            });
            byKey.set(key, {
              dbServer: {
                driver: s.driver,
                host: s.host,
                ...(s.port === undefined ? {} : { port: s.port }),
                ...(s.path === undefined ? {} : { path: s.path }),
              },
              environments,
            });
          }
        }
        return [...byKey.values()].map(
          ({ dbServer, environments }): IProjDbServerSummary => ({
            dbServer,
            databasesCount: environments.reduce(
              (sum, e) => sum + e.databasesCount,
              0,
            ),
            environments,
          }),
        );
      }),
    );
    return forkJoin({
      environments,
      native: this.githubNativeDbServers(projectId),
    }).pipe(
      map(({ environments, native }) => {
        const rows = new Map(
          environments.map((row) => [serverKey(row.dbServer), row]),
        );
        for (const row of native) {
          const key = serverKey(row.dbServer),
            existing = rows.get(key);
          rows.set(
            key,
            existing
              ? {
                  ...existing,
                  lifecycleId: row.lifecycleId,
                  databasesCount: Math.max(
                    existing.databasesCount,
                    row.databasesCount,
                  ),
                }
              : row,
          );
        }
        return [...rows.values()];
      }),
    );
  }

  private githubNativeDbServers(
    project: string,
  ): Observable<IProjDbServerSummary[]> {
    return this.githubReader
      .listDirectory(project, 'dbs', { requireComplete: true })
      .pipe(
        switchMap((entries) => {
          const drivers = entries.filter((entry) => entry.type === 'dir');
          if (drivers.length > 32)
            throw new Error(
              'The native server catalog exceeds its read limit.',
            );
          return from(drivers).pipe(
            mergeMap(
              (driver) =>
                this.githubReader
                  .listDirectory(project, `dbs/${driver.name}`, {
                    requireComplete: true,
                  })
                  .pipe(
                    map((files) =>
                      files
                        .filter(
                          (file) =>
                            file.type === 'file' &&
                            file.name.endsWith('.dbserver.json'),
                        )
                        .map((file) => ({
                          driver: driver.name,
                          id: file.name.slice(0, -'.dbserver.json'.length),
                          path: `dbs/${driver.name}/${file.name}`,
                        })),
                    ),
                  ),
              4,
            ),
            toArray(),
          );
        }),
        switchMap((groups) => {
          const files = groups.flat();
          if (files.length > 256)
            throw new Error(
              'The native server catalog exceeds its read limit.',
            );
          return from(files).pipe(
            mergeMap(
              (file) =>
                this.githubReader.getRawJson<unknown>(project, file.path).pipe(
                  map((raw) => {
                    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
                      throw new Error(
                        'A native server definition is unavailable.',
                      );
                    const value = raw as {
                      driver?: unknown;
                      host?: unknown;
                      port?: unknown;
                      path?: unknown;
                      catalogs?: unknown;
                    };
                    const lifecycleId = nativeServerLifecycleId(
                      file.driver,
                      file.id,
                    );
                    if (
                      !lifecycleId ||
                      value.driver !== file.driver ||
                      (value.host !== undefined &&
                        typeof value.host !== 'string') ||
                      (value.port !== undefined &&
                        (!Number.isInteger(value.port) ||
                          Number(value.port) < 0 ||
                          Number(value.port) > 65535)) ||
                      (value.path !== undefined &&
                        typeof value.path !== 'string')
                    )
                      throw new Error('A native server definition is invalid.');
                    const dbServer: IDbServer = {
                      driver: file.driver,
                      host: (value.host as string | undefined) ?? '',
                      ...(value.port === undefined
                        ? {}
                        : { port: value.port as number }),
                      ...(value.path === undefined
                        ? {}
                        : { path: value.path as string }),
                    };
                    return {
                      dbServer,
                      lifecycleId,
                      databasesCount: Array.isArray(value.catalogs)
                        ? value.catalogs.length
                        : 0,
                    };
                  }),
                ),
              4,
            ),
            toArray(),
          );
        }),
      );
  }
}

const serverKey = (server: IDbServer): string =>
  [server.driver, server.host ?? '', server.port ?? '', server.path ?? ''].join(
    ':',
  );

const nativeServerLifecycleId = (
  driver: string,
  id: string | undefined,
): string | undefined =>
  id &&
  `${driver}/${id}`.length <= 512 &&
  [driver, id].every(
    (part) =>
      !!part &&
      part !== '.' &&
      part !== '..' &&
      part.length <= 256 &&
      part.trim() === part &&
      !/[/\\]/.test(part) &&
      !Array.from(part).some(
        (char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127,
      ),
  )
    ? `${driver}/${id}`
    : undefined;
