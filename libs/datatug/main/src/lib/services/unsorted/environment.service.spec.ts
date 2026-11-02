import { TestBed } from '@angular/core/testing';
import { HttpClient } from '@angular/common/http';
import { DatatugApiService } from '../base/datatug-api.service';

import { EnvironmentService } from './environment.service';
import { ProjectContextService } from '../project/project-context.service';
import { ProjectService } from '../project/project.service';
import { StoreApiService } from '../repo/store-api.service';
import { datatugApiRealProviders, expectDatatugApiRequest } from '../base/datatug-api.test-helpers';
import { CreateNamedRequest } from '../../dto/requests';
import { Subject, firstValueFrom, of } from 'rxjs';
import { IEnvironmentSummary } from '../../models/definition/environments';
import { GithubProjectReaderService } from '../repo/github/github-project-reader.service';

describe('EnvironmentService', () => {
  let service: EnvironmentService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        EnvironmentService,
        {
          provide: ProjectContextService,
          useValue: { current: undefined, setCurrent: vi.fn() },
        },
        { provide: DatatugApiService, useValue: {} },
        { provide: ProjectService, useValue: {} },
        { provide: StoreApiService, useValue: { get: vi.fn() } },
      ],
    });
    service = TestBed.inject(EnvironmentService);
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });

  it('does not deliver a cached summary as a new forced authority read', () => {
    const get = vi.mocked(TestBed.inject(StoreApiService).get);
    const first = new Subject<IEnvironmentSummary>(), fresh = new Subject<IEnvironmentSummary>();
    get.mockReturnValueOnce(first).mockReturnValueOnce(fresh);
    const ref = {storeId: 'http-localhost:8989', projectId: 'forced-environment-read'};
    const seeded = service.getEnvSummary(ref, 'dev', true).subscribe();
    first.next({id: 'dev', title: 'Old', editionConnections: ['old']}); seeded.unsubscribe();
    const values: IEnvironmentSummary[] = [];
    service.getEnvSummary(ref, 'dev', true).subscribe(value => values.push(value));
    expect(values).toEqual([]);
    const updated = {id: 'dev', title: 'New', editionConnections: ['created']};
    fresh.next(updated);
    expect(values).toEqual([updated]);
    expect(get).toHaveBeenCalledTimes(2);
  });
  it.each([
    {storeId: 'http-localhost:8989', projectId: 'scoped', branch: 'other'},
    {storeId: 'http-localhost:8989', projectId: 'scoped', branch: 'main', projectApi: 'local' as const},
  ])('never drops qualified local selectors on the legacy environment endpoint', async ref => {
    await expect(firstValueFrom(service.getEnvSummary(ref, 'dev', true))).rejects.toThrow('unavailable for this connection or branch');
    expect(TestBed.inject(StoreApiService).get).not.toHaveBeenCalled();
  });
  it('keeps a forced hosted summary as explicit presentation metadata without requesting local connection details', async () => {
    const ref = { storeId: 'firestore', projectId: 'scoped', spaceID: 'team' };
    await expect(firstValueFrom(service.getEnvSummary(ref, 'dev', true))).resolves.toEqual({ id: 'dev', title: 'dev' });
    expect(TestBed.inject(StoreApiService).get).not.toHaveBeenCalled();
  });
  it('preserves a selected GitHub branch instead of reading its default', async () => {
    const read = vi.spyOn(TestBed.inject(GithubProjectReaderService), 'getEnvironmentSummary').mockReturnValue(of({id: 'dev', title: 'Release'}));
    await firstValueFrom(service.getEnvSummary({storeId: 'github.com', projectId: 'repo@owner@folder', branch: 'release'}, 'dev', true));
    expect(read).toHaveBeenCalledWith('repo@owner@folder@release', 'dev');
  });
});

describe('EnvironmentService DataTug API base URL', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        EnvironmentService,
        ...datatugApiRealProviders(),
        { provide: ProjectService, useValue: {} },
      ],
    });
  });

  it('posts create_environment to the DataTug API base URL', () => {
    TestBed.inject(EnvironmentService)
      .createEnvironment({
        projectRef: { storeId: 'firestore', projectId: 'project_1' },
        name: 'Env',
      } as CreateNamedRequest)
      .subscribe();
    expectDatatugApiRequest('POST', 'datatug/environment/create_environment');
  });
});

describe('EnvironmentService.getEnvSummary for a project with no local agent', () => {
  const storeGet = vi.fn(() => of({ id: 'dev', title: 'Dev', dbServers: [] }));
  const http = { get: vi.fn(), post: vi.fn() };
  const api = { get: vi.fn(), post: vi.fn() };
  const github = { getEnvironmentSummary: vi.fn() };
  beforeEach(() => {
    vi.clearAllMocks();
    TestBed.configureTestingModule({
      providers: [
        EnvironmentService,
        { provide: ProjectContextService, useValue: { current: undefined, setCurrent: vi.fn() } },
        { provide: DatatugApiService, useValue: api },
        { provide: HttpClient, useValue: http },
        { provide: ProjectService, useValue: {} },
        { provide: StoreApiService, useValue: { get: storeGet } },
        { provide: GithubProjectReaderService, useValue: github },
      ],
    });
  });

  it.each([
    ['a Space project', { storeId: 'firestore', spaceID: 'space-1', projectId: 'p1' }],
    ['a personal Cloud project', { storeId: 'firestore', projectId: 'p1' }],
    ['a project on the cloud project API', { storeId: 'agent', projectId: 'p1', projectApi: 'cloud' as const }],
    // A Cloud ref never reads the GitHub environment file; the GitHub reader serves only a plain GitHub ref.
    ['a GitHub-hosted project on the cloud project API', { storeId: 'github.com', projectId: 'o/r', branch: 'main', projectApi: 'cloud' as const }],
  ])('makes no request, and none to localhost, for %s', async (_name, ref) => {
    const summary = await firstValueFrom(
      TestBed.inject(EnvironmentService).getEnvSummary(ref, 'dev'),
    );
    expect(summary).toEqual({ id: 'dev', title: 'dev' });
    expect(storeGet).not.toHaveBeenCalled();
    expect(http.get).not.toHaveBeenCalled();
    expect(api.get).not.toHaveBeenCalled();
    expect(github.getEnvironmentSummary).not.toHaveBeenCalled();
  });

  it('still asks the local agent for the environment summary of an agent project', async () => {
    await firstValueFrom(
      TestBed.inject(EnvironmentService).getEnvSummary(
        { storeId: 'http-localhost:8989', projectId: 'p1' },
        'dev',
        true,
      ),
    );
    expect(storeGet).toHaveBeenCalledWith(
      'http-localhost:8989',
      '/environment-summary',
      { params: { proj: 'p1', env: 'dev' } },
    );
  });
});
