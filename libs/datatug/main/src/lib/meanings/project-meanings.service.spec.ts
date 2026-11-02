import { DEMO_PROJECT_REF } from '@datatug/project-address';
import { archivedMeaningsFromDiscovery } from './meaning-visibility';
import { RepositoryMeaningsReaderService } from './repository-meanings-reader.service';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom, of, throwError } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ProjectMeaningsService } from './project-meanings.service';
import { ProjectQueryApiService } from '../services/project/project-query-api.service';
import { ProjectAssetsReadService } from '../services/project/project-assets-read.service';
import { GithubProjectReaderService } from '../services/repo/github/github-project-reader.service';
import type { ProjectMeaningsCatalog } from './project-meanings-contract';

const ref = { storeId: 'firestore', spaceID: 's1', projectId: 'p1' };
const catalog: ProjectMeaningsCatalog = {
  version: 1,
  scope: { storage: 'firestore', spaceID: 's1', project: 'p1' },
  revision: 'revision',
  writable: true,
  referencesComplete: true,
  entities: [],
};
const write = {
  operationId: 'operation-id',
  ifMatch: 'revision',
  change: {
    action: 'add-entity' as const,
    conceptId: 'customer',
    name: 'Customer',
    description: 'A buyer',
  },
};
describe('project meanings durable provider and public reads', () => {
  const api = {
    meaningsCatalog: vi.fn(),
    meaningsDiscovery: vi.fn(),
    lifecycleCatalog: vi.fn(() => throwError(() => ({ status: 403 }))),
    changeMeaning: vi.fn(),
    meaningScope: vi.fn(),
  };
  const github = {
    getQueriesFolder: vi.fn(),
    listDirectory: vi.fn(),
    getRawJson: vi.fn(),
  };
  const discovery = {
    enrich: vi.fn(
      async (_ref: unknown, value: ProjectMeaningsCatalog) => value,
    ),
  };
  const assets = {
    retainedBoards: vi.fn(),
    retainedEntities: vi.fn(),
    board: vi.fn(),
  };
  beforeEach(() => {
    vi.resetAllMocks();
    api.meaningScope.mockImplementation(
      (value: {
        storeId: string;
        projectId: string;
        spaceID?: string;
        branch?: string;
      }) =>
        value.storeId === 'firestore'
          ? {
              storage: 'firestore',
              spaceID: value.spaceID,
              project: value.projectId,
            }
          : {
              storage: 'github.com',
              project: value.projectId,
              ...(value.branch ? { branch: value.branch } : {}),
            },
    );
    discovery.enrich.mockImplementation(async (_ref, value) => value);
    api.meaningsCatalog.mockReturnValue(of(catalog));
    api.meaningsDiscovery.mockReturnValue(of(catalog));
    api.changeMeaning.mockReturnValue(
      of({ receipt: write.operationId, catalog }),
    );
    github.getQueriesFolder.mockReturnValue(of({ id: '~', items: [] }));
    github.listDirectory.mockReturnValue(of([]));
    assets.retainedBoards.mockReturnValue(of([]));
    assets.retainedEntities.mockReturnValue(of([]));
    TestBed.configureTestingModule({
      providers: [
        ProjectMeaningsService,
        {
          provide: RepositoryMeaningsReaderService,
          useValue: discovery,
        },
        { provide: ProjectQueryApiService, useValue: api },
        { provide: GithubProjectReaderService, useValue: github },
        { provide: ProjectAssetsReadService, useValue: assets },
      ],
    });
  });
  it('reads retained entity references through the full reader without invoking active discovery', async () => {
    const service = TestBed.inject(ProjectMeaningsService);
    const definition = {
      id: 'retained',
      title: 'Archived referenced entity',
      fields: [{ id: 'id', title: 'Identity' }],
    };
    assets.retainedEntities.mockReturnValue(of([definition]));
    expect(await firstValueFrom(service.entityFiles(ref))).toEqual([
      { id: definition.id, dbo: definition },
    ]);
    expect(api.meaningsDiscovery).not.toHaveBeenCalled();
    expect(api.lifecycleCatalog).not.toHaveBeenCalled();
  });
  it('reads ordinary active eligibility without replacing the complete definition catalog or consulting management inventory', async () => {
    const service = TestBed.inject(ProjectMeaningsService);
    const active = { ...catalog, entities: [] };
    api.meaningsDiscovery.mockReturnValue(of(active));
    expect(await firstValueFrom(service.discovery(ref))).toEqual(active);
    expect(api.meaningsDiscovery).toHaveBeenCalledWith(ref);
    expect(api.meaningsCatalog).not.toHaveBeenCalled();
    expect(api.lifecycleCatalog).not.toHaveBeenCalled();
    expect(discovery.enrich).not.toHaveBeenCalled();
    expect(await firstValueFrom(service.catalog(ref))).toEqual(catalog);
  });
  it('refuses malformed or foreign ordinary projections and propagates denied/unsupported reads', async () => {
    const service = TestBed.inject(ProjectMeaningsService);
    api.meaningsDiscovery.mockReturnValue(
      of({ ...catalog, scope: { ...catalog.scope, project: 'foreign' } }),
    );
    await expect(firstValueFrom(service.discovery(ref))).rejects.toThrow(
      'another project',
    );
    api.meaningsDiscovery.mockReturnValue(of({ ...catalog, entities: null }));
    await expect(firstValueFrom(service.discovery(ref))).rejects.toThrow(
      'invalid',
    );
    for (const status of [403, 404, 503]) {
      const failure = { status };
      api.meaningsDiscovery.mockReturnValue(throwError(() => failure));
      await expect(firstValueFrom(service.discovery(ref))).rejects.toBe(
        failure,
      );
    }
    expect(api.meaningsCatalog).not.toHaveBeenCalled();
  });
  it('re-enriches a durable mutation acknowledgement and retains success when optional discovery fails', async () => {
    const service = TestBed.inject(ProjectMeaningsService);
    discovery.enrich.mockImplementation(async (_ref, value) => ({
      ...value,
      discoveryComplete: false,
      notices: ['An external source is unavailable.'],
    }));
    expect(await firstValueFrom(service.change(ref, write))).toMatchObject({
      revision: catalog.revision,
      writable: true,
      referencesComplete: true,
      discoveryComplete: false,
    });
    expect(discovery.enrich).toHaveBeenCalledWith(ref, catalog);
    discovery.enrich.mockRejectedValue(new Error('source down'));
    expect(await firstValueFrom(service.change(ref, write))).toMatchObject({
      revision: catalog.revision,
      writable: true,
      referencesComplete: true,
      discoveryComplete: false,
    });
  });
  it('uses the selected shared project only and propagates provider persistence failure', async () => {
    const service = TestBed.inject(ProjectMeaningsService);
    expect(await firstValueFrom(service.catalog(ref))).toEqual(catalog);
    expect(api.meaningsCatalog).toHaveBeenCalledWith(ref);
    api.changeMeaning.mockReturnValue(throwError(() => new Error('network')));
    await expect(firstValueFrom(service.change(ref, write))).rejects.toThrow(
      'network',
    );
  });
  it('refuses another project catalog and an unverified mutation receipt', async () => {
    const service = TestBed.inject(ProjectMeaningsService);
    api.meaningsCatalog.mockReturnValue(
      of({ ...catalog, scope: { ...catalog.scope, project: 'other' } }),
    );
    await expect(firstValueFrom(service.catalog(ref))).rejects.toThrow(
      'another project',
    );
    api.changeMeaning.mockReturnValue(
      of({ receipt: 'another-operation', catalog }),
    );
    await expect(firstValueFrom(service.change(ref, write))).rejects.toThrow(
      'receipt',
    );
  });
  it('keeps public project immutable and treats an absent standalone file as absent', async () => {
    const service = TestBed.inject(ProjectMeaningsService),
      publicRef = DEMO_PROJECT_REF;
    const value = await firstValueFrom(service.catalog(publicRef));
    expect(value.writable).toBe(false);
    expect(github.getRawJson).not.toHaveBeenCalled();
    expect(api.meaningsCatalog).not.toHaveBeenCalled();
    expect(api.meaningsDiscovery).not.toHaveBeenCalled();
    await expect(
      firstValueFrom(service.change(publicRef, write)),
    ).rejects.toThrow('editable');
    expect(api.changeMeaning).not.toHaveBeenCalled();
  });
  it('does not hide an unreadable or malformed listed standalone file as an empty catalog', async () => {
    const service = TestBed.inject(ProjectMeaningsService),
      publicRef = DEMO_PROJECT_REF;
    github.listDirectory.mockReturnValue(
      of([{ name: 'datatug-meanings.json', type: 'file' }]),
    );
    github.getRawJson.mockReturnValue(
      throwError(() => new Error('provider down')),
    );
    await expect(firstValueFrom(service.catalog(publicRef))).rejects.toThrow(
      'provider down',
    );
    github.getRawJson.mockReturnValue(of(undefined));
    await expect(firstValueFrom(service.catalog(publicRef))).rejects.toThrow(
      'invalid',
    );
  });
  it('pairs managed GitHub complete and active catalogs using the actual provider revision and authority flags', async () => {
    const githubRef = {
      storeId: 'github.com',
      projectId: 'repo@owner@datatug',
      branch: 'selected',
    };
    const entity = {
      documentId: 'project',
      conceptId: 'retained',
      name: 'Retained',
      description: 'Referenced definition',
      origin: 'project' as const,
      resources: [],
      fields: [],
    };
    const provider = {
      ...catalog,
      scope: {
        storage: 'github.com' as const,
        project: githubRef.projectId,
        branch: 'selected',
      },
      revision: 'github-immutable-snapshot-42',
      writable: true,
      referencesComplete: true,
      lifecycleComplete: true,
      entities: [entity],
    };
    api.meaningsCatalog.mockReturnValue(of(provider));
    api.meaningsDiscovery.mockReturnValue(of({ ...provider, entities: [] }));
    const service = TestBed.inject(ProjectMeaningsService);
    const full = await firstValueFrom(service.catalog(githubRef));
    const active = await firstValueFrom(service.discovery(githubRef));
    expect([...archivedMeaningsFromDiscovery(full, active)]).toEqual([
      JSON.stringify(['meaning', 'project/retained']),
    ]);
    expect(full.entities).toEqual([entity]);
    expect(full.revision).toBe('github-immutable-snapshot-42');
    expect(full.referencesComplete).toBe(true);
    expect(github.getQueriesFolder).not.toHaveBeenCalled();
    expect(api.lifecycleCatalog).not.toHaveBeenCalled();
    await expect(
      firstValueFrom(service.change(githubRef, write)),
    ).rejects.toThrow('editable');
    api.meaningsDiscovery.mockReturnValue(
      of({ ...provider, revision: 'another-real-snapshot' }),
    );
    expect(() =>
      archivedMeaningsFromDiscovery(full, {
        ...provider,
        revision: 'another-real-snapshot',
      }),
    ).toThrow('changed');
  });
  it('pins an unqualified local mutation route to provider catalog scope', () => {
    const service = TestBed.inject(ProjectMeaningsService);
    expect(
      service.refForCatalog(
        { storeId: 'localhost:8989', projectId: 'local-project' },
        {
          ...catalog,
          scope: { storage: 'local', project: 'local-project', branch: 'work' },
        },
      ),
    ).toEqual({
      storeId: 'localhost:8989',
      projectId: 'local-project',
      projectApi: 'local',
      branch: 'work',
    });
  });
});
