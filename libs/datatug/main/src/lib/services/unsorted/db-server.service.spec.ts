import { TestBed } from '@angular/core/testing';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom, of } from 'rxjs';

import { DbServerService } from './db-server.service';
import { ProjectItemVisibilityService } from '../../project/lifecycle/project-item-visibility.service';
import { ProjectContextService } from '../project/project-context.service';
import { ProjectService } from '../project/project.service';
import { GithubProjectReaderService } from '../repo/github/github-project-reader.service';

describe('DbServerService', () => {
  let service: DbServerService;
  const getFull = vi.fn();
  const listEnvironmentIds = vi.fn();
  const getEnvironmentSummary = vi.fn();
  const listDirectory = vi.fn();
  const getRawJson = vi.fn();

  beforeEach(() => {
    listDirectory.mockReturnValue(of([]));
    TestBed.configureTestingModule({
      providers: [
        DbServerService,
        { provide: ProjectItemVisibilityService, useValue: { archived: () => of(new Set([JSON.stringify(['server', 'postgres/postgres:db.example'])])) } },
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
          useValue: { listEnvironmentIds, getEnvironmentSummary, listDirectory, getRawJson },
        },
      ],
    });
    service = TestBed.inject(DbServerService);
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });
  it('hides an archived native server from normal discovery while direct verification retains the definition and environment references', async () => {
    const server = { driver: 'postgres', host: 'db.example' };
    getFull.mockReturnValue(of({
      dbDrivers: [{ id: 'postgres', servers: [{ id: 'postgres:db.example', server, catalogs: [{ id: 'orders' }] }] }],
      environments: [{ id: 'prod', dbServers: [{ ...server, catalogs: ['orders'] }] }],
    }));
    const ref = { storeId: 'http://agent', projectId: 'demo' };
    expect(await firstValueFrom(service.listActiveDbServers(ref))).toEqual([]);
    const direct = await firstValueFrom(service.getDbServers(ref));
    expect(direct[0].lifecycleId).toBe('postgres/postgres:db.example');
    expect(direct[0].dbServer).toEqual(server);
    expect(direct[0].environments).toEqual([{ envId: 'prod', databasesCount: 1 }]);
  });
  it('keeps a GitHub native server hidden after aggregation with environment references and retains its pinned direct definition', async () => {
    const ref = { storeId: 'github.com', projectId: 'repo@owner@project', branch: 'feature' };
    listEnvironmentIds.mockReturnValue(of(['dev']));
    getEnvironmentSummary.mockReturnValue(of({ id: 'dev', dbServers: [{ driver: 'postgres', host: 'db.example', catalogs: ['orders'] }] }));
    listDirectory.mockImplementation((_project, path) => of(path === 'dbs' ? [{ type: 'dir', name: 'postgres' }] : [{ type: 'file', name: 'postgres:db.example.dbserver.json' }]));
    getRawJson.mockReturnValue(of({ driver: 'postgres', host: 'db.example', catalogs: ['orders'] }));
    expect(await firstValueFrom(service.listActiveDbServers(ref))).toEqual([]);
    const rows = await firstValueFrom(service.getDbServers(ref));
    expect(rows[0].lifecycleId).toBe('postgres/postgres:db.example');
    expect(rows[0].environments).toEqual([{ envId: 'dev', databasesCount: 1 }]);
    expect(getRawJson.mock.calls[0][0]).toContain('feature');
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
