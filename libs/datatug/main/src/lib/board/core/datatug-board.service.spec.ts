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
    request.flush({id: 'new-board'});
    http.verify();
  });
});
