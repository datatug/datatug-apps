import { Injectable, Injector, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { SneatAuthStateService } from '@sneat/auth-core';
import { AgentContextService } from '@sneat/datatug-semantic';
import { ProjectQueryApiService } from '../project/project-query-api.service';
import {
  Observable,
  defer,
  catchError,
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
import { agentBaseUrl, buildAgentUrl } from '../repo/agent-url';
import { GITHUB_READ_ONLY_MESSAGE } from '../repo/store-api.service';
import { GithubProjectReaderService } from '../repo/github/github-project-reader.service';
import { IProjectRef, isLocalProjectRef } from '../../core/project-context';
import { GetServerDatabasesRequest } from '../../dto/requests';
import {
  IDeclaredDbServerHeader,
  IDbCatalogSummary,
  IDbServer,
  IDbServerSummary,
  IProjDbServerEnvironmentUsage,
  IProjDbServerSummary,
} from '../../models/definition/apis/database';
import { ProjectContextService } from '../project/project-context.service';
import { ProjectService } from '../project/project.service';
import { githubProjectAddressForRef } from '../project/project-assets-read.service';
import { isCanonicalPublicDemo } from '../../detective/public-scenario-catalog';

export interface ActiveServerInventory {
  readonly rows: IProjDbServerSummary[];
  readonly headers: IDeclaredDbServerHeader[];
}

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
  private readonly injector = inject(Injector);
  private readonly account = toSignal(
    inject(SneatAuthStateService, { optional: true })?.authState ??
      of(undefined),
  );
  private readonly projectContextService = inject(ProjectContextService);
  private readonly projectService = inject(ProjectService);
  private readonly githubReader = inject(GithubProjectReaderService);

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
    if (
      !isGithubStoreId(projectRef.storeId) &&
      projectRef.storeId !== 'firestore'
    )
      return this.nativeActiveDbServers(projectRef);
    if (isCanonicalPublicDemo(projectRef))
      return this.getDbServers(projectRef).pipe(
        map((rows) => rows.filter((row) => !row.archived)),
      );
    if (projectRef.storeId === 'firestore')
      return throwError(
        () =>
          new Error(
            'Cloud server declarations are available, but connection details are not supported here yet.',
          ),
      );
    return this.listActiveServerInventory(projectRef).pipe(
      map(({ rows, headers }) => {
        if (headers.length)
          throw new Error(
            'Some saved server identities have no supported connection details. Open Servers to browse their identities.',
          );
        return rows;
      }),
    );
  }

  /** Discovery inventory keeps unsupported rich enrichment distinct from endpoint data. */
  public listActiveServerInventory(
    ref: IProjectRef,
  ): Observable<ActiveServerInventory> {
    if (!isGithubStoreId(ref.storeId) || isCanonicalPublicDemo(ref))
      return this.listActiveDbServers(ref).pipe(
        map((rows) => ({ rows, headers: [] })),
      );
    return defer(() => {
      const scope = this.discoveryScope(ref);
      return forkJoin({
        catalog: this.getGithubServerInventory(
          githubProjectAddressForRef(ref),
          true,
        ),
        active: this.injector
          .get(ProjectQueryApiService)
          .dbServersDiscoveryRefs(ref)
          .pipe(map(hostedActiveServerRefs)),
      }).pipe(
        map(({ catalog, active }) => {
          if (scope !== this.discoveryScope(ref))
            throw new Error(
              'Project access changed while reading active servers. Reload to retry.',
            );
          if ([...active].some((id) => !catalog.identities.has(id)))
            throw new Error(
              'Active servers do not match the complete project declarations. Reload to retry.',
            );
          const rows = catalog.rows.filter(
            (row) =>
              !row.archived &&
              (!row.lifecycleId || active.has(row.lifecycleId)),
          );
          const enriched = new Set(
            rows.flatMap((row) => (row.lifecycleId ? [row.lifecycleId] : [])),
          );
          return {
            rows,
            headers: [...active]
              .filter((id) => !enriched.has(id))
              .map((lifecycleId) => ({ lifecycleId })),
          };
        }),
      );
    });
  }

  /** Hosted identity headers stay separate from endpoint summaries and direct resolvers. */
  public listActiveDeclaredServerHeaders(
    ref: IProjectRef,
  ): Observable<IDeclaredDbServerHeader[]> {
    return defer(() => {
      if (ref.storeId !== 'firestore')
        throw new Error('Saved server headers require a Cloud project.');
      const scope = this.discoveryScope(ref);
      return this.injector
        .get(ProjectQueryApiService)
        .dbServersDiscoveryRefs(ref)
        .pipe(
          map(hostedActiveServerRefs),
          map((ids) => {
            if (scope !== this.discoveryScope(ref))
              throw new Error(
                'Project access changed while reading active servers. Reload to retry.',
              );
            return [...ids].map((lifecycleId) => ({ lifecycleId }));
          }),
        );
    });
  }

  private discoveryScope(ref: IProjectRef): string {
    const actor = this.account();
    const agent = isLocalProjectRef(ref)
      ? this.injector.get(AgentContextService, null)
      : null;
    return JSON.stringify([
      ref,
      actor?.status,
      actor?.user?.uid,
      agent?.contextFor(agentBaseUrl(ref.storeId)).securityContextId(),
    ]);
  }

  private nativeActiveDbServers(
    ref: IProjectRef,
  ): Observable<IProjDbServerSummary[]> {
    return defer(() => {
      const scope = this.discoveryScope(ref);
      const active = this.injector
        .get(ProjectQueryApiService)
        .dbServersDiscovery(ref)
        .pipe(
          map(nativeDiscoveryRows),
          catchError((failure: { status?: number }) =>
            [404, 501].includes(failure?.status ?? 0)
              ? throwError(
                  () =>
                    new Error(
                      'Active server discovery is unavailable on this server. Update DataTug CLI, then retry.',
                    ),
                )
              : throwError(() => failure),
          ),
        );
      // Qualified legacy project_full is explicitly unsupported. The ordinary
      // declarations supply catalog counts, never invented environment usage.
      const qualified =
        ref.branch !== undefined || ref.projectApi !== undefined;
      return forkJoin({
        active,
        complete: qualified ? of(undefined) : this.getDbServers(ref),
      }).pipe(
        map(({ active, complete }) => {
          if (scope !== this.discoveryScope(ref))
            throw new Error(
              'Project access changed while reading active servers. Reload to retry.',
            );
          if (!complete) return active;
          const identities = new Set(
            complete.flatMap((row) =>
              row.lifecycleId ? [row.lifecycleId] : [],
            ),
          );
          if (active.some((row) => !identities.has(row.lifecycleId)))
            throw new Error(
              'Active servers do not match the complete project declarations. Reload to retry.',
            );
          const visible = new Set(active.map((row) => row.lifecycleId));
          return complete.filter(
            (row) =>
              !row.archived &&
              (!row.lifecycleId || visible.has(row.lifecycleId)),
          );
        }),
      );
    });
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
    return this.getGithubServerInventory(projectId, false).pipe(
      map((result) => result.rows),
    );
  }

  private getGithubServerInventory(
    projectId: string,
    allowIdentityOnly: boolean,
  ): Observable<{
    rows: IProjDbServerSummary[];
    identities: ReadonlySet<string>;
  }> {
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
      native: this.githubNativeDbServers(projectId, allowIdentityOnly),
    }).pipe(
      map(({ environments, native }) => {
        if (!native.complete && environments.length)
          throw new Error(
            'The native server ownership catalog exceeds its rich read limit. Environment references cannot be classified safely.',
          );
        const rows = new Map(
          environments.map((row) => [serverKey(row.dbServer), row]),
        );
        for (const row of native.rows) {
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
        return { rows: [...rows.values()], identities: native.identities };
      }),
    );
  }

  private githubNativeDbServers(
    project: string,
    allowIdentityOnly: boolean,
  ): Observable<{
    rows: IProjDbServerSummary[];
    identities: ReadonlySet<string>;
    complete: boolean;
  }> {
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
                    switchMap((files) =>
                      from(
                        files.filter(
                          (file) =>
                            (file.type === 'file' &&
                              file.name.endsWith('.dbserver.json')) ||
                            file.type === 'dir',
                        ),
                      ).pipe(
                        // All metadata comes from the complete cached tree. A plain
                        // notes directory is not a server and consumes no body budget.
                        mergeMap((file) => {
                          const candidate = {
                            driver: driver.name,
                            id:
                              file.type === 'dir'
                                ? file.name
                                : file.name.slice(0, -'.dbserver.json'.length),
                            path: `dbs/${driver.name}/${file.name}${file.type === 'dir' ? '/.datatug-dbserver.json' : ''}`,
                          };
                          return file.type === 'file'
                            ? of(candidate)
                            : this.githubReader
                                .listDirectory(
                                  project,
                                  `dbs/${driver.name}/${file.name}`,
                                  { requireComplete: true },
                                )
                                .pipe(
                                  map((children) =>
                                    children.some(
                                      (child) =>
                                        child.type === 'file' &&
                                        child.name === '.datatug-dbserver.json',
                                    )
                                      ? candidate
                                      : undefined,
                                  ),
                                );
                        }, 1),
                        toArray(),
                        map((candidates) =>
                          candidates.filter(
                            (
                              candidate,
                            ): candidate is NonNullable<typeof candidate> =>
                              candidate !== undefined,
                          ),
                        ),
                      ),
                    ),
                  ),
              4,
            ),
            toArray(),
          );
        }),
        switchMap((groups) => {
          const files = groups.flat();
          const identities = new Set<string>();
          for (const file of files) {
            const id = nativeServerLifecycleId(file.driver, file.id);
            if (!id || identities.has(id))
              throw new Error(
                'A native server identity is invalid or duplicated.',
              );
            identities.add(id);
          }
          if (files.length > 4096)
            throw new Error(
              'The native server identity catalog exceeds its read limit.',
            );
          if (files.length > 256) {
            if (allowIdentityOnly)
              return of({ rows: [], identities, complete: false });
            throw new Error(
              'The native server catalog exceeds its read limit.',
            );
          }
          return from(files).pipe(
            mergeMap(
              (file) =>
                this.githubReader.getRawJson<unknown>(project, file.path).pipe(
                  map((raw) => {
                    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
                      throw new Error(
                        'A native server definition is unavailable.',
                      );
                    const definition = raw as Record<string, unknown>;
                    const canonical = definition['server'] !== undefined;
                    if (
                      canonical &&
                      (!definition['server'] ||
                        typeof definition['server'] !== 'object' ||
                        Array.isArray(definition['server']) ||
                        ('id' in definition && definition['id'] !== file.id) ||
                        (definition['server'] as Record<string, unknown>)[
                          'driver'
                        ] !== file.driver)
                    )
                      throw new Error('A native server definition is invalid.');
                    if (canonical)
                      return nativeDiscoveryRows([
                        { ...definition, id: file.id, archived: false },
                      ])[0];
                    const value = (canonical ? definition['server'] : raw) as {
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
                        (typeof value.host !== 'string' ||
                          value.host.length > 2048 ||
                          Array.from(value.host).some(
                            (char) =>
                              char.charCodeAt(0) < 32 ||
                              char.charCodeAt(0) === 127,
                          ))) ||
                      (value.port !== undefined &&
                        (!Number.isInteger(value.port) ||
                          Number(value.port) < 0 ||
                          Number(value.port) > 65535)) ||
                      (value.path !== undefined &&
                        (typeof value.path !== 'string' ||
                          value.path.length > 4096 ||
                          Array.from(value.path).some(
                            (char) =>
                              char.charCodeAt(0) < 32 ||
                              char.charCodeAt(0) === 127,
                          )))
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
                      databasesCount: Array.isArray(definition['catalogs'])
                        ? definition['catalogs'].length
                        : 0,
                    };
                  }),
                ),
              4,
            ),
            toArray(),
            map((rows) => ({ rows, identities, complete: true })),
          );
        }),
      );
  }
}

// Endpoint ownership uses a tuple, with Go's omitted/zero port equivalence.
const serverKey = (server: IDbServer): string =>
  JSON.stringify([
    server.driver,
    server.host ?? '',
    server.port === 0 ? '' : (server.port ?? ''),
    server.path ?? '',
  ]);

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

/** Exact ordinary all_dbservers DTO. Identity remains the owning driver/file ID. */
type NativeDiscoveryRow = IProjDbServerSummary & {
  readonly lifecycleId: string;
};
function nativeDiscoveryRows(value: unknown): NativeDiscoveryRow[] {
  const invalid = (): never => {
    throw new Error('The active server response is invalid or unsupported.');
  };
  if (!Array.isArray(value) || value.length > 4096) return invalid();
  const seen = new Set<string>();
  return value.map((raw) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return invalid();
    const item = raw as Record<string, unknown>;
    const server = item['server'];
    if (!server || typeof server !== 'object' || Array.isArray(server))
      return invalid();
    // Go nil DbCatalogs slices serialize as null; stored definitions may omit them.
    const catalogs = item['catalogs'] ?? [];
    const fields = server as Record<string, unknown>;
    const driver = fields['driver'],
      host = fields['host'] ?? '',
      port = fields['port'] ?? 0,
      path = fields['path'];
    if (
      typeof driver !== 'string' ||
      typeof host !== 'string' ||
      host.length > 2048 ||
      !Number.isInteger(port) ||
      Number(port) < 0 ||
      Number(port) > 65535 ||
      (path !== undefined &&
        (typeof path !== 'string' || path.length > 4096)) ||
      !Array.isArray(catalogs) ||
      catalogs.length > 4096 ||
      item['archived'] === true
    )
      return invalid();
    const control = (value: string) =>
      Array.from(value).some(
        (char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127,
      );
    if (control(host) || (typeof path === 'string' && control(path)))
      return invalid();
    const catalogIds = new Set<string>();
    for (const catalog of catalogs) {
      if (
        !catalog ||
        typeof catalog !== 'object' ||
        Array.isArray(catalog) ||
        typeof catalog.id !== 'string' ||
        !catalog.id ||
        catalog.id.length > 512 ||
        control(catalog.id) ||
        catalogIds.has(catalog.id)
      )
        return invalid();
      catalogIds.add(catalog.id);
    }
    const id = `${driver}:${host}${Number(port) > 0 ? ':' + port : ''}`;
    if (item['id'] !== id) return invalid();
    const lifecycleId = nativeServerLifecycleId(driver, id);
    if (!lifecycleId || seen.has(lifecycleId)) return invalid();
    seen.add(lifecycleId);
    return {
      lifecycleId,
      dbServer: {
        driver,
        host,
        ...(Number(port) > 0 ? { port: Number(port) } : {}),
        ...(path === undefined ? {} : { path: path as string }),
      },
      databasesCount: catalogs.length,
    };
  });
}

/** Strict hosted identity projection. An invalid member refuses the entire read. */
// The hosted producer admits at most 4096 selected source files before projecting
// identities. This does not widen the separate rich-definition fetch budgets.
const HOSTED_SERVER_DISCOVERY_MAX_REFS = 4096;

function hostedActiveServerRefs(value: unknown): ReadonlySet<string> {
  if (!Array.isArray(value) || value.length > HOSTED_SERVER_DISCOVERY_MAX_REFS)
    throw new Error('The active server identity projection is invalid.');
  const ids = new Set<string>();
  for (const item of value) {
    if (
      !item ||
      typeof item !== 'object' ||
      Array.isArray(item) ||
      Object.keys(item).some((key) => key !== 'kind' && key !== 'id') ||
      item.kind !== 'server' ||
      typeof item.id !== 'string'
    )
      throw new Error('The active server identity projection is invalid.');
    const parts = item.id.split('/');
    if (
      parts.length !== 2 ||
      nativeServerLifecycleId(parts[0], parts[1]) !== item.id ||
      ids.has(item.id)
    )
      throw new Error('The active server identity projection is invalid.');
    ids.add(item.id);
  }
  return ids;
}
