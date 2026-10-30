import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { buildAgentUrl } from '../../services/repo/agent-url';
import { DatatugApiService } from '../../services/base/datatug-api.service';

import { DatatugBoardService } from './datatug-board.service';
import {
  datatugApiRealProviders,
} from '../../services/base/datatug-api.test-helpers';
import { CreateNamedRequest } from '../../dto/requests';

describe('BoardService', () => {
  let service: DatatugBoardService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        DatatugBoardService,
        {
          provide: DatatugApiService,
          useValue: { post: vi.fn(), put: vi.fn() },
        },
      ],
    });
    service = TestBed.inject(DatatugBoardService);
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });
});

describe('DatatugBoardService local agent mutations', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [DatatugBoardService, ...datatugApiRealProviders()],
    });
  });

  it('posts create_board to the explicitly selected local agent', () => {
    TestBed.inject(DatatugBoardService)
      .createNewBoard({
        projectRef: { storeId: 'localhost:8989', projectId: 'project_1' },
        name: 'Board',
      } as CreateNamedRequest)
      .subscribe();
    const http = TestBed.inject(HttpTestingController);
    const request = http.expectOne(
      (req) =>
        req.url ===
        buildAgentUrl('localhost:8989', '/boards/create_board'),
    );
    expect(request.request.method).toBe('POST');
    expect(request.request.params.get('project')).toBe('project_1');
    expect(request.request.params.get('storage')).toBe('local');
    expect(request.request.params.keys().sort()).toEqual(['project', 'storage']);
    request.flush({id: 'new-board'});
    http.verify();
  });
  it.each([undefined, 'local'] as const)('preserves the capability-selected native branch in the create request (%s)', projectApi => {
    TestBed.inject(DatatugBoardService).createNewBoard({
      projectRef: {storeId: 'localhost:8989', projectId: 'mine', branch: 'work', ...(projectApi ? {projectApi} : {})}, name: 'Board',
    }).subscribe();
    const http = TestBed.inject(HttpTestingController);
    const request = http.expectOne(req => req.url === buildAgentUrl('localhost:8989', '/boards/create_board'));
    expect(request.request.method).toBe('POST');
    expect(request.request.params.get('project')).toBe('mine');
    expect(request.request.params.get('branch')).toBe('work');
    expect(request.request.params.get('storage')).toBe('local');
    expect(request.request.params.keys().sort()).toEqual(['branch', 'project', 'storage']);
    request.flush({id: 'new-board'}); http.verify();
  });

});
