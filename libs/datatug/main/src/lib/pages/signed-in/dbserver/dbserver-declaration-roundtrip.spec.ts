import { ModalController, NavController } from '@ionic/angular';
import { ServersPageComponent } from '../servers/servers-page.component';
import { EnvironmentService } from '../../../services/unsorted/environment.service';
import { HttpClient } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { BehaviorSubject, firstValueFrom, of, Subject } from 'rxjs';
import { SneatAuthStateService } from '@sneat/auth-core';
import { AgentContextService } from '@sneat/datatug-semantic';
import { GithubProjectReaderService } from '../../../services/repo/github/github-project-reader.service';
import { ProjectQueryApiService } from '../../../services/project/project-query-api.service';
import { ProjectService } from '../../../services/project/project.service';
import { getDbServerId } from '../../../models/definition/apis/database';
import { ProjectLifecycleService } from '../../../project/lifecycle/project-lifecycle.service';
import { PROJECT_SERVER_LIFECYCLE_UNAVAILABLE } from '../../../project/lifecycle/project-server-identity';
import { DbserverPageComponent } from './dbserver-page.component';
import { DbServerService } from '../../../services/unsorted/db-server.service';
import { ProjectContextService } from '../../../services/project/project-context.service';
import { provideMockErrorLogger } from '../../../testing/error-logger.spec-helper';

describe('GitHub zero-port list to detail declaration round trip', () => {
  it('verifies actual owned and env-only list rows through route decoding while keeping archived ownership hidden and direct declarations retained', async () => {
    const ref = {
      storeId: 'github.com',
      projectId: 'repo@owner@project',
      branch: 'main',
    };
    const params = new BehaviorSubject(convertToParamMap({}));
    const account = new BehaviorSubject({
      status: 'authenticated',
      user: { uid: 'reader' },
    });
    const manage = vi
      .fn<ProjectLifecycleService['manage']>()
      .mockResolvedValue(undefined);
    await TestBed.configureTestingModule({
      providers: [
        provideMockErrorLogger(),
        {
          provide: ProjectContextService,
          useValue: { current$: of(ref), current: ref },
        },
        {
          provide: ActivatedRoute,
          useValue: {
            paramMap: params,
            queryParamMap: of(convertToParamMap({})),
          },
        },
        { provide: SneatAuthStateService, useValue: { authState: account } },
        {
          provide: AgentContextService,
          useValue: {
            contextFor: () => ({ securityContextId: signal('fixture') }),
          },
        },
        { provide: ProjectLifecycleService, useValue: { manage } },
        { provide: HttpClient, useValue: {} },
        { provide: ProjectService, useValue: { getFull: vi.fn() } },
        {
          provide: ProjectQueryApiService,
          useValue: {
            dbServersDiscoveryRefs: () =>
              of([{ kind: 'server', id: 'postgres/postgres:owned' }]),
          },
        },
        {
          provide: GithubProjectReaderService,
          useValue: {
            listEnvironmentIds: () => of(['dev']),
            getEnvironmentSummary: () =>
              of({
                id: 'dev',
                dbServers: ['owned', 'archived', 'env-only'].map((host) => ({
                  driver: 'postgres',
                  host,
                  port: 0,
                  catalogs: ['saved'],
                })),
              }),
            listDbServerDefinitionFiles: () =>
              of({
                driverCount: 1,
                definitions: ['owned', 'archived'].map((host) => ({
                  driver: 'postgres',
                  id: `postgres:${host}`,
                  path: `dbs/postgres/postgres:${host}.dbserver.json`,
                })),
              }),
            getRawJson: (_project: string, path: string) =>
              of({
                server: {
                  driver: 'postgres',
                  host: path.includes(':owned.') ? 'owned' : 'archived',
                  port: 0,
                },
                catalogs: null,
              }),
          },
        },
        DbServerService,
      ],
    });
    TestBed.overrideComponent(DbserverPageComponent, {
      set: { imports: [], template: '' },
    });
    const fixture = TestBed.createComponent(DbserverPageComponent);
    const service = TestBed.inject(DbServerService);
    const active = await firstValueFrom(service.listActiveServerInventory(ref));
    expect(active.rows.map((row) => row.dbServer.host)).toEqual([
      'owned',
      'env-only',
    ]);
    const direct = await firstValueFrom(service.getDbServers(ref));
    expect(
      direct.find((row) => row.dbServer.host === 'archived')?.lifecycleId,
    ).toBe('postgres/postgres:archived');
    for (const row of active.rows) {
      expect(row.dbServer.port).toBe(0);
      const id = getDbServerId(row.dbServer);
      expect(id).toBe(row.dbServer.host);
      params.next(
        convertToParamMap({ dbDriver: row.dbServer.driver, dbServerId: id }),
      );
      await fixture.whenStable();
      expect(fixture.componentInstance.dbServer()?.port).toBeUndefined();
      expect(fixture.componentInstance.declarationError()).toBe('');
      expect(fixture.componentInstance.canManage()).toBe(true);
      await fixture.componentInstance.manageServer();
      expect(manage.mock.lastCall?.[1]).toEqual({
        kind: 'server',
        id: row.lifecycleId ?? 'postgres/env-only//',
      });
      expect(manage.mock.lastCall?.[3]?.unavailableReason).toBe(
        row.lifecycleId ? undefined : PROJECT_SERVER_LIFECYCLE_UNAVAILABLE,
      );
    }
  });
});

describe('legacy owning declaration list navigation to detail', () => {
  it('preserves the actual selected owner through list target and fresh opposite-completion full read before Manage', async () => {
    const ref = {
      storeId: 'github.com',
      projectId: 'repo@owner@project',
      branch: 'main',
    };
    const query = new BehaviorSubject(convertToParamMap({}));
    const params = new BehaviorSubject(convertToParamMap({}));
    const endpoint = { driver: 'postgres', host: 'shared.example', port: 5432 };
    const manage = vi
      .fn<ProjectLifecycleService['manage']>()
      .mockResolvedValue(undefined);
    const navigateForward = vi.fn((_url, options) => {
      params.next(
        convertToParamMap({
          dbDriver: 'postgres',
          dbServerId: getDbServerId(endpoint),
        }),
      );
      query.next(
        convertToParamMap(
          Object.fromEntries(
            Object.entries(options.queryParams).filter(
              ([, value]) => value !== null,
            ),
          ),
        ),
      );
      return Promise.resolve(true);
    });
    let pending: Record<string, Subject<unknown>> | undefined;
    const body = (id: string) => ({ id, ...endpoint, catalogs: [] });
    TestBed.configureTestingModule({
      providers: [
        provideMockErrorLogger(),
        {
          provide: ProjectContextService,
          useValue: { current$: of(ref), current: ref },
        },
        {
          provide: ActivatedRoute,
          useValue: { paramMap: params, queryParamMap: query },
        },
        {
          provide: SneatAuthStateService,
          useValue: {
            authState: of({ status: 'authenticated', user: { uid: 'reader' } }),
          },
        },
        { provide: ProjectLifecycleService, useValue: { manage } },
        { provide: NavController, useValue: { navigateForward } },
        { provide: ModalController, useValue: { create: vi.fn() } },
        {
          provide: EnvironmentService,
          useValue: {
            listEnvironments: () =>
              of([
                {
                  id: 'prod',
                  dbServers: [{ ...endpoint, catalogs: ['saved'] }],
                },
              ]),
          },
        },
        { provide: HttpClient, useValue: {} },
        {
          provide: ProjectService,
          useValue: {
            getFull: () => of({ environments: [] }),
            watchProjectSummary: () => of({ databases: [] }),
          },
        },
        {
          provide: ProjectQueryApiService,
          useValue: {
            connectionCatalog: () => of({ connections: [] }),
            dbServersDiscoveryRefs: () =>
              of(
                ['alpha', 'beta'].map((id) => ({
                  kind: 'server',
                  id: `postgres/${id}`,
                })),
              ),
          },
        },
        {
          provide: GithubProjectReaderService,
          useValue: {
            listDirectory: () => of([]),
            listEnvironmentIds: () => of(['prod']),
            getEnvironmentSummary: () =>
              of({
                id: 'prod',
                dbServers: [{ ...endpoint, catalogs: ['saved'] }],
              }),
            listDbServerDefinitionFiles: () =>
              of({
                driverCount: 1,
                definitions: ['alpha', 'beta'].map((id) => ({
                  driver: 'postgres',
                  id,
                  path: `dbs/postgres/${id}.dbserver.json`,
                })),
              }),
            getRawJson: (_project: string, path: string) => {
              const id = path.includes('/alpha.') ? 'alpha' : 'beta';
              return pending ? pending[id] : of(body(id));
            },
          },
        },
        DbServerService,
      ],
    });
    TestBed.overrideComponent(ServersPageComponent, {
      set: { imports: [], template: '' },
    });
    TestBed.overrideComponent(DbserverPageComponent, {
      set: { imports: [], template: '' },
    });
    const list = TestBed.createComponent(ServersPageComponent);
    const detail = TestBed.createComponent(DbserverPageComponent);
    await list.whenStable();
    const groups = (
      list.componentInstance as unknown as {
        databaseGroups: () => {
          instances: {
            target: {
              kind: 'server';
              server: typeof endpoint;
              declaredServerId: string;
            };
          }[];
        }[];
      }
    ).databaseGroups();
    const targets = groups
      .flatMap((group) => group.instances)
      .map((item) => item.target)
      .filter((target) => target?.kind === 'server');
    expect(targets.map((target) => target.declaredServerId).sort()).toEqual([
      'postgres/alpha',
      'postgres/beta',
    ]);
    for (const selected of ['postgres/alpha', 'postgres/beta']) {
      pending = { alpha: new Subject(), beta: new Subject() };
      const target = targets.find((item) => item.declaredServerId === selected);
      if (!target)
        throw new Error('The selected owning list target is missing');
      (
        list.componentInstance as unknown as {
          openDatabaseTarget: (target: unknown) => void;
        }
      ).openDatabaseTarget(target);
      expect(navigateForward.mock.lastCall?.[1]?.queryParams).toEqual({
        serverPath: null,
        declaredServerId: selected,
      });
      expect(detail.componentInstance.canManage()).toBe(false);
      // Full read includes the archived/other owner too; order must not select it.
      for (const id of selected.endsWith('alpha')
        ? ['alpha', 'beta']
        : ['beta', 'alpha']) {
        pending[id].next(body(id));
        pending[id].complete();
      }
      await detail.whenStable();
      expect(detail.componentInstance.declarationError()).toBe('');
      await detail.componentInstance.manageServer();
      expect(manage.mock.lastCall?.[1]).toEqual({
        kind: 'server',
        id: selected,
      });
    }
  });
});
