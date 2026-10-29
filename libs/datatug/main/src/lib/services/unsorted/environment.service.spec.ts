import { TestBed } from '@angular/core/testing';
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
    {storeId: 'firestore', projectId: 'scoped', spaceID: 'team'},
  ])('never drops unsupported selectors on the legacy environment endpoint', async ref => {
    await expect(firstValueFrom(service.getEnvSummary(ref, 'dev', true))).rejects.toThrow('unavailable for this connection or branch');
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
