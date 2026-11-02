import { SneatAuthStateService } from '@sneat/auth-core';
import { DEMO_PROJECT_REF } from '@datatug/project-address';
import { TestBed } from '@angular/core/testing';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import {
  firstValueFrom,
  BehaviorSubject,
  from,
  of,
  Subject,
  throwError,
  Observable,
} from 'rxjs';
import { signal } from '@angular/core';
import { AgentContextService } from '@sneat/datatug-semantic';
import { ProjectQueryApiService } from '../project/project-query-api.service';

import { DbServerService } from './db-server.service';
import { ProjectItemVisibilityService } from '../../project/lifecycle/project-item-visibility.service';
import { ProjectContextService } from '../project/project-context.service';
import { ProjectService } from '../project/project.service';
import { GithubProjectReaderService } from '../repo/github/github-project-reader.service';

describe('DbServerService', () => {
  let service: DbServerService;
  let auth: Subject<{ status: string; user?: { uid: string } }>;
  const getFull = vi.fn();
  const discovery = vi.fn();
  const discoveryRefs = vi.fn();
  const archive = vi.fn();
  const security = signal('agent-a');
  const contextFor = vi.fn();
  const listEnvironmentIds = vi.fn();
  const getEnvironmentSummary = vi.fn();
  const listDirectory = vi.fn();
  const getRawJson = vi.fn();
  const definitionFiles = vi.fn();
  type Entry = { type: string; name: string };
  // Adapt the existing directory-shaped fixtures to the new metadata port.
  // Real tree scanning/completeness is exercised by the reader's own fixtures.
  const mockDirectories = (
    read: (
      project: string,
      path: string,
      options?: { requireComplete?: boolean },
    ) => unknown,
  ) =>
    definitionFiles.mockImplementation((project: string) =>
      from(
        (async () => {
          const drivers = (
            await firstValueFrom(
              read(project, 'dbs', { requireComplete: true }) as Observable<
                Entry[]
              >,
            )
          ).filter((entry) => entry.type === 'dir');
          const definitions: { driver: string; id: string; path: string }[] =
            [];
          for (const driver of drivers) {
            const files = await firstValueFrom(
              read(project, `dbs/${driver.name}`, {
                requireComplete: true,
              }) as Observable<Entry[]>,
            );
            for (const file of files) {
              if (file.type === 'dir')
                definitions.push({
                  driver: driver.name,
                  id: file.name,
                  path: `dbs/${driver.name}/${file.name}/.datatug-dbserver.json`,
                });
              else if (
                file.type === 'file' &&
                file.name.endsWith('.dbserver.json')
              )
                definitions.push({
                  driver: driver.name,
                  id: file.name.slice(0, -'.dbserver.json'.length),
                  path: `dbs/${driver.name}/${file.name}`,
                });
            }
          }
          return { driverCount: drivers.length, definitions };
        })(),
      ),
    );

  beforeEach(() => {
    auth = new BehaviorSubject<{
      status: string;
      user?: { uid: string };
      loadingPhase?: string;
    }>({
      status: 'authenticating',
      loadingPhase: 'checking-session',
    });
    listDirectory.mockReset().mockReturnValue(of([]));
    definitionFiles
      .mockReset()
      .mockReturnValue(of({ driverCount: 0, definitions: [] }));
    discovery.mockReset().mockReturnValue(of([]));
    discoveryRefs.mockReset().mockReturnValue(of([]));
    security.set('agent-a');
    contextFor.mockReset().mockReturnValue({ securityContextId: security });
    archive
      .mockReset()
      .mockReturnValue(
        of(
          new Set([JSON.stringify(['server', 'postgres/postgres:db.example'])]),
        ),
      );
    TestBed.configureTestingModule({
      providers: [
        DbServerService,
        { provide: SneatAuthStateService, useValue: { authState: auth } },
        {
          provide: ProjectItemVisibilityService,
          useValue: { archived: archive },
        },
        {
          provide: ProjectQueryApiService,
          useValue: {
            dbServersDiscovery: discovery,
            dbServersDiscoveryRefs: discoveryRefs,
          },
        },
        {
          provide: AgentContextService,
          useValue: { contextFor },
        },
        {
          provide: HttpClient,
          useValue: { get: vi.fn(), post: vi.fn(), delete: vi.fn() },
        },
        {
          provide: ProjectContextService,
          useValue: { current: undefined, setCurrent: vi.fn() },
        },
        { provide: ProjectService, useValue: { getFull } },
        {
          provide: GithubProjectReaderService,
          useValue: {
            listEnvironmentIds,
            getEnvironmentSummary,
            listDirectory,
            listDbServerDefinitionFiles: definitionFiles,
            getRawJson,
          },
        },
      ],
    });
    service = TestBed.inject(DbServerService);
  });

  it.each([
    { reverseTree: false, reverseCompletion: false, bothActive: false },
    { reverseTree: true, reverseCompletion: false, bothActive: false },
    { reverseTree: false, reverseCompletion: true, bothActive: false },
    { reverseTree: true, reverseCompletion: true, bothActive: false },
    { reverseTree: false, reverseCompletion: false, bothActive: true },
    { reverseTree: true, reverseCompletion: true, bothActive: true },
  ])(
    'retains each legacy owner and environment usage independently of tree/body ordering: %s',
    async ({ reverseTree, reverseCompletion, bothActive }) => {
      const ref = {
        storeId: 'github.com',
        projectId: 'repo@owner@project',
        branch: 'main',
      };
      const endpoint = {
        driver: 'postgres',
        host: 'shared.example',
        port: 5432,
      };
      const ids = reverseTree ? ['beta', 'alpha'] : ['alpha', 'beta'];
      const body = (id: string) => ({ id, ...endpoint, catalogs: [] });
      definitionFiles.mockReturnValue(
        of({
          driverCount: 1,
          definitions: ids.map((id) => ({
            driver: 'postgres',
            id,
            path: `dbs/postgres/${id}.dbserver.json`,
          })),
        }),
      );
      listEnvironmentIds.mockReturnValue(of(['prod']));
      getEnvironmentSummary.mockReturnValue(
        of({
          id: 'prod',
          dbServers: [
            { ...endpoint, catalogs: ['saved'] },
            { driver: 'postgres', host: 'unrelated', catalogs: [] },
          ],
        }),
      );
      discoveryRefs.mockReturnValue(
        of(
          (bothActive ? ['alpha', 'beta'] : ['alpha']).map((id) => ({
            kind: 'server',
            id: `postgres/${id}`,
          })),
        ),
      );
      const pending = {
        alpha: new Subject<unknown>(),
        beta: new Subject<unknown>(),
      };
      getRawJson.mockImplementation(
        (_project, path: string) =>
          pending[path.includes('/alpha.') ? 'alpha' : 'beta'],
      );
      const read = firstValueFrom(service.listActiveServerInventory(ref));
      for (const id of (reverseCompletion
        ? ['beta', 'alpha']
        : ['alpha', 'beta']) as ('alpha' | 'beta')[]) {
        pending[id].next(body(id));
        pending[id].complete();
      }
      const inventory = await read;
      expect(inventory.headers).toEqual([]);
      const owners = inventory.rows.filter((row) => row.lifecycleId);
      expect(owners.map((row) => row.lifecycleId).sort()).toEqual(
        bothActive ? ['postgres/alpha', 'postgres/beta'] : ['postgres/alpha'],
      );
      for (const row of owners) {
        expect(row.dbServer).toEqual(endpoint);
        expect(row.environments).toEqual([
          { envId: 'prod', databasesCount: 1 },
        ]);
      }
      expect(
        inventory.rows
          .filter((row) => !row.lifecycleId)
          .map((row) => row.dbServer.host),
      ).toEqual(['unrelated']);
      getRawJson.mockImplementation((_project, path: string) =>
        of(body(path.includes('/alpha.') ? 'alpha' : 'beta')),
      );
      const full = await firstValueFrom(service.getDbServers(ref));
      expect(
        full
          .filter((row) => row.lifecycleId)
          .map((row) => row.lifecycleId)
          .sort(),
      ).toEqual(['postgres/alpha', 'postgres/beta']);
      expect(archive).not.toHaveBeenCalled();
    },
  );
  it('should be created', () => {
    expect(service).toBeTruthy();
  });
  it('hides an archived native server from normal discovery while direct verification retains the definition and environment references', async () => {
    const server = { driver: 'postgres', host: 'db.example' };
    getFull.mockReturnValue(
      of({
        dbDrivers: [
          {
            id: 'postgres',
            servers: [
              {
                id: 'postgres:db.example',
                server,
                catalogs: [{ id: 'orders' }],
              },
            ],
          },
        ],
        environments: [
          { id: 'prod', dbServers: [{ ...server, catalogs: ['orders'] }] },
        ],
      }),
    );
    const ref = { storeId: 'http://agent', projectId: 'demo' };
    expect(await firstValueFrom(service.listActiveDbServers(ref))).toEqual([]);
    const direct = await firstValueFrom(service.getDbServers(ref));
    expect(direct[0].lifecycleId).toBe('postgres/postgres:db.example');
    expect(direct[0].dbServer).toEqual(server);
    expect(direct[0].environments).toEqual([
      { envId: 'prod', databasesCount: 1 },
    ]);
  });
  it('uses fresh ordinary native discovery for governed readers without consulting the denied management catalog', async () => {
    const ref = { storeId: 'http://agent', projectId: 'mine' };
    const server = { driver: 'mysql', host: 'active', port: 3306 };
    const dto = {
      id: 'mysql:active:3306',
      server,
      catalogs: [{ id: 'orders' }],
    };
    getFull.mockReturnValue(
      of({
        dbDrivers: [
          {
            id: 'mysql',
            servers: [
              dto,
              {
                id: 'mysql:hidden',
                server: { driver: 'mysql', host: 'hidden' },
                catalogs: [],
              },
            ],
          },
        ],
        environments: [
          { id: 'prod', dbServers: [{ ...server, catalogs: ['orders'] }] },
        ],
      }),
    );
    discovery.mockReturnValue(of([dto]));
    archive.mockReturnValue(throwError(() => ({ status: 403 })));
    const rows = await firstValueFrom(service.listActiveDbServers(ref));
    expect(rows.map((row) => row.lifecycleId)).toEqual([
      'mysql/mysql:active:3306',
    ]);
    expect(rows[0].environments).toEqual([
      { envId: 'prod', databasesCount: 1 },
    ]);
    expect(
      (await firstValueFrom(service.getDbServers(ref))).map(
        (row) => row.lifecycleId,
      ),
    ).toEqual(['mysql/mysql:active:3306', 'mysql/mysql:hidden']);
    expect(discovery).toHaveBeenCalledWith(ref);
    expect(archive).not.toHaveBeenCalled();
  });
  it.each([null, undefined])(
    'accepts native ordinary wire catalogs %s as a semantically empty Go slice without weakening identity validation',
    async (catalogs) => {
      const ref = {
        storeId: 'http://agent',
        projectId: 'mine',
        branch: 'main',
        projectApi: 'local' as const,
      };
      const dto = {
        id: 'postgres:wire',
        server: { driver: 'postgres', host: 'wire', port: 0 },
        ...(catalogs === undefined ? {} : { catalogs }),
      };
      discovery.mockReturnValue(of([dto]));
      expect(await firstValueFrom(service.listActiveDbServers(ref))).toEqual([
        {
          lifecycleId: 'postgres/postgres:wire',
          dbServer: { driver: 'postgres', host: 'wire' },
          databasesCount: 0,
        },
      ]);
      for (const invalid of [
        {},
        'bad',
        [null],
        [{ id: 'same' }, { id: 'same' }],
      ]) {
        discovery.mockReturnValue(of([{ ...dto, catalogs: invalid }]));
        await expect(
          firstValueFrom(service.listActiveDbServers(ref)),
        ).rejects.toThrow('invalid');
      }
      discovery.mockReturnValue(
        of([{ ...dto, id: 'foreign', catalogs: null }]),
      );
      await expect(
        firstValueFrom(service.listActiveDbServers(ref)),
      ).rejects.toThrow('invalid');
    },
  );
  it('retains the selected branch for ordinary qualified declarations without inventing environment contributions or reading unqualified full state', async () => {
    const ref = {
      storeId: 'http://agent',
      projectId: 'mine',
      branch: 'selected',
      projectApi: 'local' as const,
    };
    discovery.mockReturnValue(
      of([
        {
          id: 'mysql:active:3306',
          server: { driver: 'mysql', host: 'active', port: 3306 },
          catalogs: [{ id: 'orders' }],
        },
      ]),
    );
    getFull.mockClear();
    expect(await firstValueFrom(service.listActiveDbServers(ref))).toEqual([
      {
        lifecycleId: 'mysql/mysql:active:3306',
        dbServer: { driver: 'mysql', host: 'active', port: 3306 },
        databasesCount: 1,
      },
    ]);
    expect(getFull).not.toHaveBeenCalled();
    expect(archive).not.toHaveBeenCalled();
    expect(discovery).toHaveBeenCalledWith(ref);
  });
  it.each([
    { value: null },
    {
      value: [
        {
          id: 'foreign',
          server: { driver: 'mysql', host: 'active' },
          catalogs: [],
        },
      ],
    },
    { value: [1] },
    {
      value: [
        {
          id: 'mysql:active',
          server: { driver: 'mysql', host: 'active' },
          catalogs: [null],
        },
      ],
    },
    {
      value: [
        {
          id: 'mysql:active',
          server: { driver: 'mysql', host: 'active' },
          catalogs: [],
        },
        {
          id: 'mysql:active',
          server: { driver: 'mysql', host: 'active' },
          catalogs: [],
        },
      ],
    },
  ])(
    'rejects an invalid normal server response rather than showing unverified active rows: %s',
    async ({ value }) => {
      discovery.mockReturnValue(of(value));
      await expect(
        firstValueFrom(
          service.listActiveDbServers({
            storeId: 'http://agent',
            projectId: 'mine',
            branch: 'selected',
          }),
        ),
      ).rejects.toThrow('invalid');
      expect(archive).not.toHaveBeenCalled();
    },
  );
  it('rejects an active identity absent from the complete unqualified snapshot instead of presenting foreign definitions', async () => {
    getFull.mockReturnValue(of({ dbDrivers: [] }));
    discovery.mockReturnValue(
      of([
        {
          id: 'mysql:foreign',
          server: { driver: 'mysql', host: 'foreign' },
          catalogs: [],
        },
      ]),
    );
    await expect(
      firstValueFrom(
        service.listActiveDbServers({
          storeId: 'http://agent',
          projectId: 'mine',
        }),
      ),
    ).rejects.toThrow('complete project');
    expect(archive).not.toHaveBeenCalled();
  });
  it.each([undefined, 'same-user'])(
    'accepts a delayed local read when auth settles without changing principal %s',
    async (uid) => {
      if (uid) auth.next({ status: 'authenticating', user: { uid } });
      const delayed = new Subject<unknown>();
      discovery.mockReturnValue(delayed);
      const pending = firstValueFrom(
        service.listActiveDbServers({
          storeId: 'http://agent',
          projectId: 'mine',
          branch: 'selected',
        }),
      );
      auth.next({
        status: uid ? 'authenticated' : 'notAuthenticated',
        ...(uid ? { user: { uid } } : {}),
      });
      delayed.next([
        {
          id: 'mysql:active',
          server: { driver: 'mysql', host: 'active' },
          catalogs: [],
        },
      ]);
      delayed.complete();
      await expect(pending).resolves.toMatchObject([
        {
          lifecycleId: 'mysql/mysql:active',
          dbServer: { driver: 'mysql', host: 'active' },
        },
      ]);
      expect(archive).not.toHaveBeenCalled();
    },
  );
  it.each([undefined, 'first-user'])(
    'refuses a delayed local read when principal changes from %s',
    async (uid) => {
      auth.next({
        status: uid ? 'authenticated' : 'authenticating',
        ...(uid ? { user: { uid } } : {}),
      });
      const delayed = new Subject<unknown>();
      discovery.mockReturnValue(delayed);
      const pending = firstValueFrom(
        service.listActiveDbServers({
          storeId: 'http://agent',
          projectId: 'mine',
          branch: 'selected',
        }),
      );
      auth.next({ status: 'authenticated', user: { uid: 'different-user' } });
      delayed.next([]);
      delayed.complete();
      await expect(pending).rejects.toThrow('access changed');
    },
  );
  it('still refuses a hosted read when only auth status changes for the same principal', async () => {
    auth.next({ status: 'authenticating', user: { uid: 'same-user' } });
    const delayed = new Subject<unknown>();
    discoveryRefs.mockReturnValue(delayed);
    const pending = firstValueFrom(
      service.listActiveDeclaredServerHeaders({
        storeId: 'firestore',
        spaceID: 'space',
        projectId: 'cloud',
      }),
    );
    auth.next({ status: 'authenticated', user: { uid: 'same-user' } });
    delayed.next([{ kind: 'server', id: 'postgres/warehouse' }]);
    delayed.complete();
    await expect(pending).rejects.toThrow('access changed');
  });
  it('keeps older/denied discovery fail-closed and discards an earlier agent response after its context changes', async () => {
    const ref = {
      storeId: 'http://agent',
      projectId: 'mine',
      branch: 'selected',
    };
    discovery.mockReturnValue(throwError(() => ({ status: 404 })));
    await expect(
      firstValueFrom(service.listActiveDbServers(ref)),
    ).rejects.toThrow('Update DataTug CLI');
    const denied = { status: 403 };
    discovery.mockReturnValue(throwError(() => denied));
    await expect(firstValueFrom(service.listActiveDbServers(ref))).rejects.toBe(
      denied,
    );
    const delayed = new Subject<unknown>();
    discovery.mockReturnValue(delayed);
    const result = firstValueFrom(service.listActiveDbServers(ref));
    security.set('agent-b');
    delayed.next([]);
    delayed.complete();
    await expect(result).rejects.toThrow('access changed');
    expect(contextFor).toHaveBeenCalled();
    expect(archive).not.toHaveBeenCalled();
  });
  it('keeps a GitHub native server hidden after aggregation with environment references and retains its pinned direct definition', async () => {
    const ref = {
      storeId: 'github.com',
      projectId: 'repo@owner@project',
      branch: 'feature',
    };
    listEnvironmentIds.mockReturnValue(of(['dev']));
    getEnvironmentSummary.mockReturnValue(
      of({
        id: 'dev',
        dbServers: [
          { driver: 'postgres', host: 'db.example', catalogs: ['orders'] },
        ],
      }),
    );
    mockDirectories((_project, path) =>
      of(
        path === 'dbs'
          ? [{ type: 'dir', name: 'postgres' }]
          : [{ type: 'file', name: 'postgres:db.example.dbserver.json' }],
      ),
    );
    getRawJson.mockReturnValue(
      of({ driver: 'postgres', host: 'db.example', catalogs: ['orders'] }),
    );
    expect(await firstValueFrom(service.listActiveDbServers(ref))).toEqual([]);
    const rows = await firstValueFrom(service.getDbServers(ref));
    expect(rows[0].lifecycleId).toBe('postgres/postgres:db.example');
    expect(rows[0].environments).toEqual([{ envId: 'dev', databasesCount: 1 }]);
    expect(getRawJson.mock.calls[0][0]).toContain('feature');
  });

  it('uses hosted ordinary refs to filter raw GitHub native definitions while preserving environment-only references', async () => {
    const ref = {
      storeId: 'github.com',
      projectId: 'repo@owner@project',
      branch: 'selected',
    };
    listEnvironmentIds.mockReturnValue(of(['dev']));
    getEnvironmentSummary.mockReturnValue(
      of({
        id: 'dev',
        dbServers: [
          { driver: 'mysql', host: 'environment-only', catalogs: ['orders'] },
        ],
      }),
    );
    mockDirectories((_project, path) =>
      of(
        path === 'dbs'
          ? [{ type: 'dir', name: 'postgres' }]
          : ['active', 'archived'].map((id) => ({
              type: 'file',
              name: `${id}.dbserver.json`,
            })),
      ),
    );
    getRawJson.mockImplementation((_project, path) =>
      of({
        driver: 'postgres',
        host: path.includes('/active.') ? 'active.example' : 'archived.example',
        catalogs: [],
      }),
    );
    discoveryRefs.mockReturnValue(
      of([{ kind: 'server', id: 'postgres/active' }]),
    );
    archive.mockReturnValue(throwError(() => ({ status: 403 })));
    const rows = await firstValueFrom(service.listActiveDbServers(ref));
    expect(rows.map((row) => row.lifecycleId)).toEqual([
      undefined,
      'postgres/active',
    ]);
    expect(rows[0].dbServer.host).toBe('environment-only');
    expect(discoveryRefs).toHaveBeenCalledWith(ref);
    expect(archive).not.toHaveBeenCalled();
    expect(
      (await firstValueFrom(service.getDbServers(ref))).map(
        (row) => row.lifecycleId,
      ),
    ).toContain('postgres/archived');
  });
  describe('canonical GitHub discovery inventory', () => {
    const ref = {
      storeId: 'github.com',
      projectId: 'repo@owner@project',
      branch: 'selected',
    };
    const ids = ['postgres:active:5432', 'postgres:archived:5432'];
    const definitions = () => {
      listEnvironmentIds.mockReturnValue(of(['dev']));
      getEnvironmentSummary.mockReturnValue(
        of({
          id: 'dev',
          dbServers: [
            {
              driver: 'postgres',
              host: 'archived',
              port: 5432,
              catalogs: ['hidden'],
            },
            { driver: 'mysql', host: 'env-only', catalogs: ['orders'] },
          ],
        }),
      );
      mockDirectories((_project, path) =>
        of(
          path === 'dbs'
            ? [{ type: 'dir', name: 'postgres' }]
            : [
                { type: 'file', name: `${ids[0]}.dbserver.json` },
                { type: 'dir', name: ids[1] },
              ],
        ),
      );
      getRawJson.mockImplementation((_project, path: string) => {
        const id = path.includes('/.datatug-dbserver.json') ? ids[1] : ids[0];
        return of({
          id,
          server: {
            driver: 'postgres',
            host: id === ids[0] ? 'active' : 'archived',
            port: 5432,
          },
          catalogs: [{ id: 'orders' }],
        });
      });
      discoveryRefs.mockReturnValue(
        of([{ kind: 'server', id: `postgres/${ids[0]}` }]),
      );
    };
    it('normalizes canonical flat and nested marker DTOs, hides archived ownership after environment aggregation and retains direct definitions', async () => {
      definitions();
      const result = await firstValueFrom(
        service.listActiveServerInventory(ref),
      );
      expect(result.headers).toEqual([]);
      expect(result.rows.map((row) => row.dbServer.host)).toEqual([
        'env-only',
        'active',
      ]);
      expect(result.rows[1]).toEqual({
        dbServer: { driver: 'postgres', host: 'active', port: 5432 },
        lifecycleId: `postgres/${ids[0]}`,
        databasesCount: 1,
      });
      expect(getRawJson).toHaveBeenCalledWith(
        expect.stringContaining('selected'),
        `dbs/postgres/${ids[1]}/.datatug-dbserver.json`,
      );
      const retained = await firstValueFrom(service.getDbServers(ref));
      expect(
        retained.find((row) => row.dbServer.host === 'archived')?.lifecycleId,
      ).toBe(`postgres/${ids[1]}`);
      expect(
        retained.find((row) => row.dbServer.host === 'archived')?.environments,
      ).toEqual([{ envId: 'dev', databasesCount: 1 }]);
      expect(archive).not.toHaveBeenCalled();
    });
    it('keeps distinct host/port/path tuples from granting an unrelated environment endpoint native ownership', async () => {
      definitions();
      const id = 'postgres:a:1';
      mockDirectories((_project, path) =>
        of(
          path === 'dbs'
            ? [{ type: 'dir', name: 'postgres' }]
            : [{ type: 'file', name: `${id}.dbserver.json` }],
        ),
      );
      getRawJson.mockReturnValue(
        of({
          id,
          server: { driver: 'postgres', host: 'a:1', path: 'c' },
          catalogs: [],
        }),
      );
      getEnvironmentSummary.mockReturnValue(
        of({
          id: 'dev',
          dbServers: [
            {
              driver: 'postgres',
              host: 'a',
              port: 1,
              path: ':c',
              catalogs: ['unrelated'],
            },
          ],
        }),
      );
      discoveryRefs.mockReturnValue(of([]));
      const result = await firstValueFrom(
        service.listActiveServerInventory(ref),
      );
      expect(result.rows).toEqual([
        {
          dbServer: { driver: 'postgres', host: 'a', port: 1, path: ':c' },
          databasesCount: 1,
          environments: [{ envId: 'dev', databasesCount: 1 }],
        },
      ]);
      expect(result.headers).toEqual([]);
    });
    it.each(['flat', 'nested'])(
      'attaches canonical %s zero-port ownership before archive filtering without hiding genuinely env-only references',
      async (layout) => {
        definitions();
        const id = 'postgres:archived';
        mockDirectories((_project, path) =>
          of(
            path === 'dbs'
              ? [{ type: 'dir', name: 'postgres' }]
              : [
                  {
                    type: layout === 'flat' ? 'file' : 'dir',
                    name: layout === 'flat' ? `${id}.dbserver.json` : id,
                  },
                ],
          ),
        );
        getRawJson.mockReturnValue(
          of({
            id,
            server: { driver: 'postgres', host: 'archived', port: 0 },
            catalogs: null,
          }),
        );
        getEnvironmentSummary.mockReturnValue(
          of({
            id: 'dev',
            dbServers: [
              {
                driver: 'postgres',
                host: 'archived',
                port: 0,
                catalogs: ['saved'],
              },
              {
                driver: 'postgres',
                host: 'unrelated',
                port: 0,
                catalogs: ['visible'],
              },
            ],
          }),
        );
        discoveryRefs.mockReturnValue(of([]));
        const active = await firstValueFrom(
          service.listActiveServerInventory(ref),
        );
        expect(active.headers).toEqual([]);
        expect(active.rows.map((row) => row.dbServer.host)).toEqual([
          'unrelated',
        ]);
        expect(active.rows[0].lifecycleId).toBeUndefined();
        const complete = await firstValueFrom(service.getDbServers(ref));
        expect(
          complete.find((row) => row.dbServer.host === 'archived'),
        ).toMatchObject({
          lifecycleId: `postgres/${id}`,
          environments: [{ envId: 'dev', databasesCount: 1 }],
        });
        expect(getRawJson).toHaveBeenCalledWith(
          expect.stringContaining('selected'),
          layout === 'flat'
            ? `dbs/postgres/${id}.dbserver.json`
            : `dbs/postgres/${id}/.datatug-dbserver.json`,
        );
      },
    );
    it.each(['flat', 'nested'])(
      'normalizes missing stored id and null/absent catalogs for canonical %s files but rejects conflicting IDs and malformed catalogs',
      async (layout) => {
        listEnvironmentIds.mockReturnValue(of([]));
        const id = 'postgres:active';
        mockDirectories((_project, path) =>
          of(
            path === 'dbs'
              ? [{ type: 'dir', name: 'postgres' }]
              : [
                  {
                    type: layout === 'flat' ? 'file' : 'dir',
                    name: layout === 'flat' ? `${id}.dbserver.json` : id,
                  },
                ],
          ),
        );
        discoveryRefs.mockReturnValue(
          of([{ kind: 'server', id: `postgres/${id}` }]),
        );
        const server = { driver: 'postgres', host: 'active' };
        for (const body of [
          { server },
          { server, catalogs: null },
          { id, server, catalogs: [] },
        ]) {
          getRawJson.mockReturnValue(of(body));
          const active = await firstValueFrom(
            service.listActiveServerInventory(ref),
          );
          expect(active).toEqual({
            rows: [
              {
                lifecycleId: `postgres/${id}`,
                dbServer: server,
                databasesCount: 0,
              },
            ],
            headers: [],
          });
        }
        for (const body of [
          { id: 'foreign', server },
          { id: null, server },
          { server, catalogs: {} },
          { server, catalogs: 'bad' },
          { server, catalogs: [null] },
          { server, catalogs: [{ id: 'dup' }, { id: 'dup' }] },
        ]) {
          getRawJson.mockReturnValue(of(body));
          await expect(
            firstValueFrom(service.listActiveServerInventory(ref)),
          ).rejects.toThrow('invalid');
        }
      },
    );
    it('uses one metadata inventory without directory probes while retaining mixed flat and nested archive ownership', async () => {
      definitions();
      definitionFiles.mockReturnValue(
        of({
          driverCount: 1,
          definitions: ids.map((id, index) => ({
            driver: 'postgres',
            id,
            path:
              index === 0
                ? `dbs/postgres/${id}.dbserver.json`
                : `dbs/postgres/${id}/.datatug-dbserver.json`,
          })),
        }),
      );
      getRawJson.mockClear();
      const result = await firstValueFrom(
        service.listActiveServerInventory(ref),
      );
      expect(result.headers).toEqual([]);
      expect(result.rows.map((row) => row.dbServer.host)).toEqual([
        'env-only',
        'active',
      ]);
      expect(getRawJson).toHaveBeenCalledTimes(2);
      expect(definitionFiles).toHaveBeenCalledOnce();
      expect(listDirectory).not.toHaveBeenCalled();
      const retained = await firstValueFrom(service.getDbServers(ref));
      expect(
        retained.some((row) => row.lifecycleId === `postgres/${ids[1]}`),
      ).toBe(true);
    });
    it('refuses listed bodies that disappear or malform and propagates complete-inventory auth, transport and incompleteness failures', async () => {
      definitions();
      listEnvironmentIds.mockReturnValue(of([]));
      definitionFiles.mockReturnValue(
        of({
          driverCount: 1,
          definitions: [
            {
              driver: 'postgres',
              id: ids[0],
              path: `dbs/postgres/${ids[0]}/.datatug-dbserver.json`,
            },
          ],
        }),
      );
      for (const body of [undefined, { server: null }]) {
        getRawJson.mockReturnValue(of(body));
        await expect(
          firstValueFrom(service.listActiveServerInventory(ref)),
        ).rejects.toThrow(/unavailable|invalid/);
      }
      for (const failure of [
        { status: 403 },
        { status: 500 },
        new Error('Incomplete GitHub tree'),
      ]) {
        definitionFiles.mockReturnValue(throwError(() => failure));
        getRawJson.mockClear();
        await expect(
          firstValueFrom(service.listActiveServerInventory(ref)),
        ).rejects.toBe(failure);
        expect(getRawJson).not.toHaveBeenCalled();
      }
      expect(listDirectory).not.toHaveBeenCalled();
    });
    it('uses bounded authorized identities above the rich256 budget without reading bodies or inventing endpoint metadata', async () => {
      listEnvironmentIds.mockReturnValue(of([]));
      const names = Array.from(
        { length: 257 },
        (_, i) => `postgres:db-${i}:5432`,
      );
      mockDirectories((_project, path) =>
        of(
          path === 'dbs'
            ? [{ type: 'dir', name: 'postgres' }]
            : names.map((name) => ({
                type: 'file',
                name: `${name}.dbserver.json`,
              })),
        ),
      );
      discoveryRefs.mockReturnValue(
        of(
          names
            .slice(0, 256)
            .map((id) => ({ kind: 'server', id: `postgres/${id}` })),
        ),
      );
      getRawJson.mockClear();
      const result = await firstValueFrom(
        service.listActiveServerInventory(ref),
      );
      expect(result.rows).toEqual([]);
      expect(result.headers).toEqual(
        names.slice(0, 256).map((id) => ({ lifecycleId: `postgres/${id}` })),
      );
      expect(getRawJson).not.toHaveBeenCalled();
      await expect(firstValueFrom(service.getDbServers(ref))).rejects.toThrow(
        'read limit',
      );
      listEnvironmentIds.mockReturnValue(of(['dev']));
      getEnvironmentSummary.mockReturnValue(
        of({
          id: 'dev',
          dbServers: [{ driver: 'postgres', host: 'unknown-owner' }],
        }),
      );
      await expect(
        firstValueFrom(service.listActiveServerInventory(ref)),
      ).rejects.toThrow('cannot be classified safely');
    });
    it('rejects malformed canonical source, duplicate owning files, foreign active identities and actual transport/authorization errors', async () => {
      definitions();
      getRawJson.mockReturnValue(
        of({
          id: 'wrong',
          server: { driver: 'postgres', host: 'active' },
          catalogs: [],
        }),
      );
      await expect(
        firstValueFrom(service.listActiveServerInventory(ref)),
      ).rejects.toThrow('definition is invalid');
      definitions();
      discoveryRefs.mockReturnValue(
        of([{ kind: 'server', id: 'postgres/foreign' }]),
      );
      await expect(
        firstValueFrom(service.listActiveServerInventory(ref)),
      ).rejects.toThrow('do not match');
      definitions();
      mockDirectories((_project, path) =>
        of(
          path === 'dbs'
            ? [{ type: 'dir', name: 'postgres' }]
            : [
                { type: 'file', name: `${ids[0]}.dbserver.json` },
                { type: 'dir', name: ids[0] },
              ],
        ),
      );
      await expect(
        firstValueFrom(service.listActiveServerInventory(ref)),
      ).rejects.toThrow('duplicated');
      for (const failure of [
        { status: 403 },
        { status: 500 },
        new HttpErrorResponse({
          status: 501,
          error: { error: { code: 'server_discovery_scope_unsupported' } },
        }),
      ]) {
        definitions();
        getRawJson.mockReturnValue(throwError(() => failure));
        await expect(
          firstValueFrom(service.listActiveServerInventory(ref)),
        ).rejects.toBe(failure);
        definitions();
        discoveryRefs.mockReturnValue(throwError(() => failure));
        await expect(
          firstValueFrom(service.listActiveServerInventory(ref)),
        ).rejects.toBe(failure);
      }
    });
    it('refuses a late inventory after the authenticated actor changes', async () => {
      definitions();
      auth.next({ status: 'authenticated', user: { uid: 'first' } });
      const delayed = new Subject<unknown>();
      discoveryRefs.mockReturnValue(delayed);
      const pending = firstValueFrom(service.listActiveServerInventory(ref));
      auth.next({ status: 'authenticated', user: { uid: 'second' } });
      delayed.next([{ kind: 'server', id: `postgres/${ids[0]}` }]);
      delayed.complete();
      await expect(pending).rejects.toThrow('access changed');
    });
    it('refuses a late inventory after the selected branch changes', async () => {
      definitions();
      const selected = { ...ref };
      const delayed = new Subject<unknown>();
      discoveryRefs.mockReturnValue(delayed);
      const pending = firstValueFrom(
        service.listActiveServerInventory(selected),
      );
      selected.branch = 'different';
      delayed.next([{ kind: 'server', id: `postgres/${ids[0]}` }]);
      delayed.complete();
      await expect(pending).rejects.toThrow('access changed');
    });
  });
  it('keeps Cloud identity headers separate from endpoint data and never reads the management catalog or full legacy project', async () => {
    const ref = { storeId: 'firestore', spaceID: 'space', projectId: 'cloud' };
    getFull.mockClear();
    discoveryRefs.mockReturnValue(
      of([{ kind: 'server', id: 'postgres/warehouse' }]),
    );
    archive.mockReturnValue(throwError(() => ({ status: 403 })));
    expect(
      await firstValueFrom(service.listActiveDeclaredServerHeaders(ref)),
    ).toEqual([{ lifecycleId: 'postgres/warehouse' }]);
    expect(getFull).not.toHaveBeenCalled();
    expect(archive).not.toHaveBeenCalled();
    for (const value of [
      null,
      [{}],
      [{ kind: 'entity', id: 'postgres/warehouse' }],
      [{ kind: 'server', id: '../warehouse' }],
      [{ kind: 'server', id: 'postgres/warehouse', host: 'leak' }],
      [
        { kind: 'server', id: 'postgres/warehouse' },
        { kind: 'server', id: 'postgres/warehouse' },
      ],
    ]) {
      discoveryRefs.mockReturnValue(of(value));
      await expect(
        firstValueFrom(service.listActiveDeclaredServerHeaders(ref)),
      ).rejects.toThrow('invalid');
    }
    for (const failure of [
      { status: 403 },
      { status: 404 },
      { status: 503 },
      new HttpErrorResponse({
        status: 501,
        error: { error: { code: 'server_discovery_scope_unsupported' } },
      }),
    ]) {
      discoveryRefs.mockReturnValue(throwError(() => failure));
      await expect(
        firstValueFrom(service.listActiveDeclaredServerHeaders(ref)),
      ).rejects.toBe(failure);
    }
  });
  const hostedRefs = (count: number) =>
    Array.from({ length: count }, (_, index) => ({
      kind: 'server',
      id: `postgres/postgres:server-${index}.example`,
    }));

  it('accepts 257 bounded Cloud identities as headers without inventing connection details', async () => {
    const ref = { storeId: 'firestore', spaceID: 'space', projectId: 'cloud' };
    const refs = hostedRefs(257);
    discoveryRefs.mockReturnValue(of(refs));
    getFull.mockClear();
    const rows = await firstValueFrom(
      service.listActiveDeclaredServerHeaders(ref),
    );
    expect(rows).toEqual(refs.map(({ id }) => ({ lifecycleId: id })));
    expect(
      rows.every((row) => Object.keys(row).join(',') === 'lifecycleId'),
    ).toBe(true);
    expect(discoveryRefs).toHaveBeenCalledWith(ref);
    expect(getFull).not.toHaveBeenCalled();
    expect(archive).not.toHaveBeenCalled();
  });

  it('keeps Cloud identities fail-closed above the producer bound or with invalid identities', async () => {
    const ref = { storeId: 'firestore', spaceID: 'space', projectId: 'cloud' };
    for (const refs of [
      hostedRefs(4097),
      [hostedRefs(1)[0], hostedRefs(1)[0]],
      [{ kind: 'server', id: 'postgres/../foreign' }],
      [{ kind: 'server', id: 'postgres/known', endpoint: 'unexpected' }],
    ]) {
      discoveryRefs.mockReturnValue(of(refs));
      await expect(
        firstValueFrom(service.listActiveDeclaredServerHeaders(ref)),
      ).rejects.toThrow('invalid');
    }
    expect(archive).not.toHaveBeenCalled();
  });
  it.each([
    { storeId: 'github', projectId: 'repo@owner@project', branch: 'selected' },
    {
      storeId: 'github.com',
      projectId: 'repo@owner@project',
      branch: 'selected',
      projectApi: 'cloud' as const,
    },
    { storeId: 'firestore', spaceID: 'space', projectId: 'cloud' },
  ])(
    'keeps the selected hosted discovery independent of every local agent context: %s',
    async (ref) => {
      const pending = new Subject<unknown>();
      discoveryRefs.mockReturnValue(pending);
      archive.mockReturnValue(throwError(() => ({ status: 403 })));
      listEnvironmentIds.mockReturnValue(of([]));
      mockDirectories((_project, path) =>
        of(
          path === 'dbs'
            ? [{ type: 'dir', name: 'postgres' }]
            : [{ type: 'file', name: 'warehouse.dbserver.json' }],
        ),
      );
      getRawJson.mockReturnValue(
        of({ driver: 'postgres', host: 'warehouse.example', catalogs: [] }),
      );
      const read =
        ref.storeId === 'firestore'
          ? firstValueFrom(service.listActiveDeclaredServerHeaders(ref))
          : firstValueFrom(service.listActiveDbServers(ref));
      expect(contextFor).not.toHaveBeenCalled();
      security.set('unrelated-local-agent');
      pending.next([{ kind: 'server', id: 'postgres/warehouse' }]);
      pending.complete();
      const rows = await read;
      expect(rows.map((row) => row.lifecycleId)).toEqual([
        'postgres/warehouse',
      ]);
      expect(discoveryRefs).toHaveBeenCalledWith(ref);
      expect(contextFor).not.toHaveBeenCalled();
      expect(archive).not.toHaveBeenCalled();
    },
  );
  it('does not call any ordinary or management provider API for the canonical public demo', async () => {
    listEnvironmentIds.mockReturnValue(of([]));
    listDirectory.mockReturnValue(of([]));
    expect(
      await firstValueFrom(service.listActiveDbServers(DEMO_PROJECT_REF)),
    ).toEqual([]);
    expect(discoveryRefs).not.toHaveBeenCalled();
    expect(discovery).not.toHaveBeenCalled();
    expect(archive).not.toHaveBeenCalled();
  });
  it('discovers servers from the current project_full dbDrivers wire shape', async () => {
    getFull.mockReturnValue(
      of({
        environments: [
          {
            id: 'dev',
            title: 'Development',
            dbServers: [
              {
                id: 'postgres:db.example:5432',
                driver: 'postgres',
                host: 'db.example',
                port: 5432,
                catalogs: ['orders', 'billing'],
              },
              {
                id: 'sqlite3:',
                driver: 'sqlite3',
                host: '',
                path: 'data/demo',
                catalogs: ['demo'],
              },
            ],
          },
        ],
        dbDrivers: [
          {
            id: 'postgres',
            servers: [
              {
                server: { driver: 'postgres', host: 'db.example', port: 5432 },
                catalogs: [{ id: 'orders' }, { id: 'billing' }],
              },
              {
                server: { driver: 'postgres', host: 'db.example', port: 5433 },
                catalogs: [{ id: 'archive' }],
              },
            ],
          },
          {
            id: 'sqlite3',
            servers: [
              {
                server: { driver: '', host: '', path: 'data/demo' },
                catalogs: [{ id: 'demo' }],
              },
            ],
          },
        ],
      }),
    );

    await expect(
      firstValueFrom(
        service.getDbServers({ storeId: 'http://agent', projectId: 'demo' }),
      ),
    ).resolves.toEqual([
      {
        dbServer: { driver: 'postgres', host: 'db.example', port: 5432 },
        databasesCount: 2,
        environments: [{ envId: 'dev', databasesCount: 2 }],
      },
      {
        dbServer: { driver: 'postgres', host: 'db.example', port: 5433 },
        databasesCount: 1,
      },
      {
        dbServer: { driver: 'sqlite3', host: '', path: 'data/demo' },
        databasesCount: 1,
        environments: [{ envId: 'dev', databasesCount: 1 }],
      },
    ]);
  });

  it('keeps the legacy dbServers response supported', async () => {
    getFull.mockReturnValue(
      of({
        dbServers: [
          {
            dbServer: { driver: 'mysql', host: 'legacy', port: 3306 },
            databases: [{ id: 'one' }],
          },
        ],
      }),
    );

    await expect(
      firstValueFrom(
        service.getDbServers({ storeId: 'http://agent', projectId: 'demo' }),
      ),
    ).resolves.toEqual([
      {
        dbServer: { driver: 'mysql', host: 'legacy', port: 3306 },
        databasesCount: 1,
      },
    ]);
  });

  it('preserves path and port when aggregating distinct GitHub environment endpoints', async () => {
    listEnvironmentIds.mockReturnValue(of(['dev']));
    getEnvironmentSummary.mockReturnValue(
      of({
        id: 'dev',
        title: 'Development',
        dbServers: [
          {
            id: 'sqlite-a',
            driver: 'sqlite3',
            host: '',
            path: 'data/a',
            catalogs: ['a'],
          },
          {
            id: 'sqlite-b',
            driver: 'sqlite3',
            host: '',
            path: 'data/b',
            catalogs: ['b'],
          },
          {
            id: 'postgres',
            driver: 'postgres',
            host: 'db.example',
            port: 5433,
            catalogs: ['orders'],
          },
        ],
      }),
    );

    await expect(
      firstValueFrom(
        service.getDbServers({ storeId: 'github.com', projectId: 'o@r' }),
      ),
    ).resolves.toEqual([
      {
        dbServer: { driver: 'sqlite3', host: '', path: 'data/a' },
        databasesCount: 1,
        environments: [{ envId: 'dev', databasesCount: 1 }],
      },
      {
        dbServer: { driver: 'sqlite3', host: '', path: 'data/b' },
        databasesCount: 1,
        environments: [{ envId: 'dev', databasesCount: 1 }],
      },
      {
        dbServer: { driver: 'postgres', host: 'db.example', port: 5433 },
        databasesCount: 1,
        environments: [{ envId: 'dev', databasesCount: 1 }],
      },
    ]);
  });

  it('discovers the environment-only server declarations used by the demo project', async () => {
    // Mirrors demo-project-1/environments/*/*.env.json: the project has no
    // dbDrivers directory, so project_full returns an empty driver list while
    // the database declarations live entirely in the five environments.
    getFull.mockReturnValue(
      of({
        dbDrivers: [],
        environments: [
          {
            id: 'local',
            dbServers: [
              {
                driver: 'sqlite3',
                catalogs: [
                  'chinook-local',
                  'orders',
                  'countries',
                  'chinook',
                  'geo',
                ],
              },
            ],
          },
          {
            id: 'dev',
            dbServers: [{ driver: 'sqlite3', catalogs: ['chinook-local'] }],
          },
          {
            id: 'prod',
            dbServers: [{ driver: 'sqlite3', catalogs: ['chinook-prod'] }],
          },
          { id: 'QA', dbServers: [] },
          { id: 'UAT', dbServers: [] },
        ],
      }),
    );

    await expect(
      firstValueFrom(
        service.getDbServers({ storeId: 'http://agent', projectId: 'demo' }),
      ),
    ).resolves.toEqual([
      {
        dbServer: { driver: 'sqlite3', host: '' },
        databasesCount: 7,
        environments: [
          { envId: 'local', databasesCount: 5 },
          { envId: 'dev', databasesCount: 1 },
          { envId: 'prod', databasesCount: 1 },
        ],
      },
    ]);
  });

  it.each([{ dbDrivers: [] }, { dbServers: [] }, {}, { dbDrivers: null }])(
    'returns an empty list for an empty or omitted server declaration: %o',
    async (response) => {
      getFull.mockReturnValue(of(response));

      await expect(
        firstValueFrom(
          service.getDbServers({ storeId: 'http://agent', projectId: 'demo' }),
        ),
      ).resolves.toEqual([]);
    },
  );
});
