import { HttpClient } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { BehaviorSubject, firstValueFrom, of } from 'rxjs';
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
            listDirectory: (_project: string, path: string) =>
              of(
                path === 'dbs'
                  ? [{ type: 'dir', name: 'postgres' }]
                  : ['owned', 'archived'].map((host) => ({
                      type: 'file',
                      name: `postgres:${host}.dbserver.json`,
                    })),
              ),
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
