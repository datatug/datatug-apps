import { TestBed } from '@angular/core/testing';
import { SneatAuthStateService } from '@sneat/auth-core';
import type { ProjectLifecycleCatalog } from '../../project/lifecycle/project-lifecycle-contract';
import { Subject, firstValueFrom, of, throwError } from 'rxjs';
import { ProjectAssetsApiService } from './project-assets-api.service';
import { ProjectEnvironmentStateService } from './project-environment-state.service';
import { map } from 'rxjs';
import { ProjectService } from './project.service';
import { ProjectQueryApiService } from './project-query-api.service';
import { ProjectAssetsReadService } from './project-assets-read.service';
import { GithubProjectReaderService } from '../repo/github/github-project-reader.service';

describe('ProjectAssetsReadService', () => {
  const api = {
    lifecycleCatalog: vi.fn(() =>
      of<ProjectLifecycleCatalog>({
        revision: 'r1',
        complete: false,
        archiveSupported: true,
        items: [],
      }),
    ),
    boards: vi.fn(() => of([])),
    board: vi.fn(() => of({})),
    entities: vi.fn(() => of([])),
    entity: vi.fn(() => of({ id: 'x' })),
    environments: vi.fn(() => of([])),
  };
  const full = {
    getFull: vi.fn(() =>
      of({
        environments: [{ id: 'local', title: 'Local' }],
        boards: [{ id: 'working', title: 'Working copy' }],
      }),
    ),
  };
  const github = {
    listDirectory: vi.fn(() => of([{ name: 'b1', type: 'dir' as const }])),
    getBoard: vi.fn(() => of({ id: 'b1' })),
    listEntityIds: vi.fn(() => of(['e1'])),
    getEntity: vi.fn(() =>
      of({ id: 'e1', extends: { def: 'keep' }, options: { sources: [] } }),
    ),
    listEnvironmentIds: vi.fn(() => of(['qa'])),
    getEnvironmentSummary: vi.fn(() =>
      of({
        id: 'qa',
        title: 'QA',
        presentation: { label: 'QA', tone: 'primary' },
        dbServers: [{ id: 'secret' }],
      }),
    ),
  };
  beforeEach(() => {
    vi.clearAllMocks();
    TestBed.configureTestingModule({
      providers: [
        ProjectAssetsReadService,
        {
          provide: ProjectEnvironmentStateService,
          useValue: {
            watch: (
              _ref: unknown,
              legacy: () => import('rxjs').Observable<unknown[]>,
            ) => legacy().pipe(map((items) => ({ items }))),
          },
        },
        { provide: ProjectQueryApiService, useValue: api },
        { provide: ProjectService, useValue: full },
        { provide: GithubProjectReaderService, useValue: github },
      ],
    });
  });

  it('keeps retained board/entity references readable without any management catalog request even when that inventory is denied', async () => {
    TestBed.configureTestingModule({
      providers: [
        {
          provide: SneatAuthStateService,
          useValue: {
            authState: of({
              status: 'authenticated',
              user: { uid: 'ordinary-reader' },
            }),
          },
        },
      ],
    });
    const service = TestBed.inject(ProjectAssetsReadService);
    const ref = {
      storeId: 'github.com',
      projectId: 'repo@owner@project',
      branch: 'selected',
    };
    api.lifecycleCatalog.mockImplementation(() =>
      throwError(() => ({ status: 403 })),
    );
    try {
      expect(await firstValueFrom(service.retainedBoards(ref))).toEqual([
        { id: 'b1' },
      ]);
      expect(await firstValueFrom(service.retainedEntities(ref))).toEqual([
        { id: 'e1', title: undefined },
      ]);
      expect(await firstValueFrom(service.board(ref, 'b1'))).toEqual({
        id: 'b1',
      });
      expect(await firstValueFrom(service.entity(ref, 'e1'))).toMatchObject({
        id: 'e1',
        extends: { def: 'keep' },
      });
      expect(api.lifecycleCatalog).not.toHaveBeenCalled();
      expect(github.getBoard).toHaveBeenCalledWith(
        expect.stringContaining('selected'),
        'b1',
      );
    } finally {
      api.lifecycleCatalog.mockReset().mockReturnValue(
        of({
          revision: 'r1',
          complete: false,
          archiveSupported: true,
          items: [],
        }),
      );
    }
  });
  it('answers a personal cloud project with empty lists instead of a read the API refuses without a Space', async () => {
    const service = TestBed.inject(ProjectAssetsReadService);
    const ref = { storeId: 'firestore', projectId: 'N4qxYiAK' };
    await expect(firstValueFrom(service.boards(ref))).resolves.toEqual([]);
    await expect(firstValueFrom(service.entities(ref))).resolves.toEqual([]);
    const state = TestBed.inject(ProjectEnvironmentStateService);
    const watch = vi.spyOn(state, 'watch');
    await expect(firstValueFrom(service.environments(ref))).resolves.toEqual(
      [],
    );
    // The environment state read is a Space-only contract the API refuses with 400 for a personal project.
    expect(watch).not.toHaveBeenCalled();
    expect(api.boards).not.toHaveBeenCalled();
    expect(api.entities).not.toHaveBeenCalled();
    expect(api.environments).not.toHaveBeenCalled();
  });

  it('reads unqualified local overview assets from the working copy without a branch probe', async () => {
    const ref = { storeId: 'http-127.0.0.1:44082', projectId: 'demo' };
    const service = TestBed.inject(ProjectAssetsReadService);
    expect(await firstValueFrom(service.boards(ref))).toEqual([
      { id: 'working', title: 'Working copy' },
    ]);
    expect(await firstValueFrom(service.environments(ref))).toEqual([
      { id: 'local', title: 'Local' },
    ]);
    expect(full.getFull).toHaveBeenCalledWith(ref);
    expect(api.boards).not.toHaveBeenCalled();
    expect(api.environments).not.toHaveBeenCalled();
  });

  it('applies the local archive catalog only to active board discovery', async () => {
    const ref = { storeId: 'http-127.0.0.1:44082', projectId: 'demo' };
    const service = TestBed.inject(ProjectAssetsReadService);
    api.lifecycleCatalog.mockReturnValueOnce(
      of({
        revision: 'archived',
        complete: false,
        archiveSupported: true,
        items: [{ ref: { kind: 'board', id: 'working' }, archived: true }],
      }),
    );
    expect(await firstValueFrom(service.boards(ref))).toEqual([]);
    expect(api.lifecycleCatalog).toHaveBeenCalledWith(ref, true);
    // Opening the archived definition bypasses active-list projection.
    api.board.mockReturnValueOnce(of({ id: 'working', title: 'Working copy' }));
    expect(await firstValueFrom(service.board(ref, 'working'))).toMatchObject({
      id: 'working',
      title: 'Working copy',
    });
    expect(api.board).toHaveBeenCalledWith(ref, 'working');
    expect(api.lifecycleCatalog).toHaveBeenCalledTimes(1);
    expect(await firstValueFrom(service.boards(ref))).toEqual([
      { id: 'working', title: 'Working copy' },
    ]);
  });

  it('keeps explicitly qualified local reads on the branch-aware API without downgrade', async () => {
    const service = TestBed.inject(ProjectAssetsReadService);
    for (const ref of [
      { storeId: 'localhost:8989', projectId: 'demo', branch: 'topic' },
      {
        storeId: 'localhost:8989',
        projectId: 'demo',
        branch: 'topic',
        projectApi: 'local' as const,
      },
    ]) {
      await firstValueFrom(service.boards(ref));
      await firstValueFrom(service.environments(ref));
      expect(api.boards).toHaveBeenCalledWith(ref);
      expect(api.environments).toHaveBeenCalledWith(ref);
    }
    expect(full.getFull).not.toHaveBeenCalled();
    api.boards.mockReturnValueOnce(
      throwError(() => new Error('Branch unavailable')),
    );
    await expect(
      firstValueFrom(
        service.boards({
          storeId: 'localhost:8989',
          projectId: 'demo',
          branch: 'topic',
        }),
      ),
    ).rejects.toThrow('Branch unavailable');
    expect(full.getFull).not.toHaveBeenCalled();
  });

  it('uses branch-qualified GitHub addresses for every public project asset read', async () => {
    const service = TestBed.inject(ProjectAssetsReadService);
    const ref = {
      storeId: 'github.com',
      projectId: 'repo@owner@folder',
      branch: 'topic',
    };
    expect(await firstValueFrom(service.boards(ref))).toEqual([{ id: 'b1' }]);
    expect(await firstValueFrom(service.entities(ref))).toEqual([
      { id: 'e1', title: undefined },
    ]);
    const entity = await firstValueFrom(service.entity(ref, 'e1'));
    expect(entity.extends?.def).toBe('keep');
    expect(entity.options).toEqual({ sources: [] });
    const envs = await firstValueFrom(service.environments(ref));
    expect(envs).toEqual([
      { id: 'qa', title: 'QA', presentation: { label: 'QA', tone: 'primary' } },
    ]);
    expect(JSON.stringify(envs)).not.toContain('secret');
    expect(github.listDirectory).toHaveBeenCalledWith(
      'repo@owner@folder@topic',
      'boards',
    );
    expect(github.getEntity).toHaveBeenCalledWith(
      'repo@owner@folder@topic',
      'e1',
    );
  });

  it('routes cloud-authorized GitHub refs through authenticated fixed endpoints for all asset types', async () => {
    const service = TestBed.inject(ProjectAssetsReadService);
    const ref = {
      storeId: 'github.com',
      projectId: 'repo@owner@folder',
      projectApi: 'cloud' as const,
      branch: 'topic',
    };
    await firstValueFrom(service.boards(ref));
    await firstValueFrom(service.board(ref, 'b1'));
    await firstValueFrom(service.entities(ref));
    await firstValueFrom(service.entity(ref, 'e1'));
    await firstValueFrom(service.environments(ref));
    expect(api.boards).toHaveBeenCalledWith(ref);
    expect(api.board).toHaveBeenCalledWith(ref, 'b1');
    expect(api.entities).toHaveBeenCalledWith(ref);
    expect(api.entity).toHaveBeenCalledWith(ref, 'e1');
    expect(api.environments).toHaveBeenCalledWith(ref);
    expect(github.listDirectory).not.toHaveBeenCalled();
    expect(github.listEntityIds).not.toHaveBeenCalled();
    expect(github.listEnvironmentIds).not.toHaveBeenCalled();
    expect(github.getBoard).not.toHaveBeenCalled();
    expect(github.getEntity).not.toHaveBeenCalled();
    expect(github.getEnvironmentSummary).not.toHaveBeenCalled();
  });

  it('fails closed for malformed or incompatible projectApi qualifiers on every asset read', async () => {
    const service = TestBed.inject(ProjectAssetsReadService);
    const badRefs = [
      {
        storeId: 'github.com',
        projectId: 'repo@owner@folder',
        projectApi: '' as never,
        branch: 'topic',
      },
      {
        storeId: 'github.com',
        projectId: 'repo@owner@folder',
        projectApi: 'bogus' as never,
        branch: 'topic',
      },
      {
        storeId: 'github.com',
        projectId: 'repo@owner@folder',
        projectApi: 'local' as const,
        branch: 'topic',
      },
      {
        storeId: 'github.com',
        projectId: 'repo@owner@folder@old',
        projectApi: 'cloud' as const,
        branch: 'new',
      },
    ];
    for (const ref of badRefs) {
      const outcomes = await Promise.allSettled([
        firstValueFrom(service.boards(ref)),
        firstValueFrom(service.board(ref, 'b1')),
        firstValueFrom(service.entities(ref)),
        firstValueFrom(service.entity(ref, 'e1')),
        firstValueFrom(service.environments(ref)),
      ]);
      expect(outcomes.every((outcome) => outcome.status === 'rejected')).toBe(
        true,
      );
    }
    expect(api.boards).not.toHaveBeenCalled();
    expect(api.board).not.toHaveBeenCalled();
    expect(api.entities).not.toHaveBeenCalled();
    expect(api.entity).not.toHaveBeenCalled();
    expect(api.environments).not.toHaveBeenCalled();
    expect(github.listDirectory).not.toHaveBeenCalled();
    expect(github.listEntityIds).not.toHaveBeenCalled();
    expect(github.listEnvironmentIds).not.toHaveBeenCalled();
    expect(github.getBoard).not.toHaveBeenCalled();
    expect(github.getEntity).not.toHaveBeenCalled();
    expect(github.getEnvironmentSummary).not.toHaveBeenCalled();
  });

  it('rejects disagreement between separate and address-pinned branches', async () => {
    const service = TestBed.inject(ProjectAssetsReadService);
    const request = service.boards({
      storeId: 'github.com',
      projectId: 'repo@owner@folder@old',
      branch: 'new',
    });
    await expect(firstValueFrom(request)).rejects.toThrow('conflicts');
    expect(github.listDirectory).not.toHaveBeenCalled();
  });

  it('requires an explicit environment for shared Firestore board reads without a fallback', async () => {
    const service = TestBed.inject(ProjectAssetsReadService);
    await expect(
      firstValueFrom(
        service.boards({ storeId: 'firestore', projectId: 'p', spaceID: 's' }),
      ),
    ).rejects.toThrow('Choose an admitted environment');
    expect(api.boards).not.toHaveBeenCalled();
    expect(github.listDirectory).not.toHaveBeenCalled();
  });

  it('whitelists bounded public environment presentation and drops connection data', async () => {
    github.getEnvironmentSummary.mockReturnValue(
      of({
        id: 'qa',
        title: 'Q'.repeat(201),
        presentation: {
          label: 'L'.repeat(121),
          icon: 'x;alert(1)',
          tone: 'dangerous',
        },
        editionConnections: ['private'],
        dbServers: [{ id: 'credential-bearing' }],
      }),
    );
    const envs = await firstValueFrom(
      TestBed.inject(ProjectAssetsReadService).environments({
        storeId: 'github.com',
        projectId: 'repo@owner@folder',
      }),
    );
    expect(envs).toEqual([{ id: 'qa', title: 'qa' }]);
    expect(JSON.stringify(envs)).not.toMatch(/private|credential-bearing/);
  });

  it('caps public asset detail reads and bounds their concurrency', async () => {
    github.listDirectory.mockReturnValue(
      of(
        Array.from({ length: 101 }, (_, i) => ({
          name: `b${i}`,
          type: 'dir' as const,
        })),
      ),
    );
    await expect(
      firstValueFrom(
        TestBed.inject(ProjectAssetsReadService).boards({
          storeId: 'github.com',
          projectId: 'repo@owner@folder',
        }),
      ),
    ).rejects.toThrow('exceeds 100 items');
    expect(github.getBoard).not.toHaveBeenCalled();
  });

  it('reports a saved board only for its own project and environment', () => {
    const saves = new Subject<{
      ref: {
        storeId: string;
        spaceID?: string;
        projectId: string;
        projectApi?: 'cloud' | 'local';
      };
      environment: string;
    }>();
    TestBed.overrideProvider(ProjectAssetsApiService, {
      useValue: { boardSaved$: saves.asObservable() },
    });
    const ref = { storeId: 'firestore', spaceID: 'S1', projectId: 'p' };
    const seen: string[] = [];
    TestBed.inject(ProjectAssetsReadService)
      .boardsChanged(ref, 'dev')
      .subscribe(() => seen.push('changed'));
    saves.next({ ref, environment: 'dev' });
    saves.next({ ref, environment: 'prod' });
    saves.next({ ref: { ...ref, spaceID: 'S2' }, environment: 'dev' });
    saves.next({ ref: { ...ref, projectId: 'other' }, environment: 'dev' });
    expect(seen).toEqual(['changed']);
    // The same project reference, by the same comparison the rest of the app uses.
    saves.next({ ref: { ...ref }, environment: 'dev' });
    expect(seen).toEqual(['changed', 'changed']);
    saves.next({ ref: { ...ref, projectApi: 'cloud' }, environment: 'dev' });
    expect(seen).toHaveLength(2);
  });
});
