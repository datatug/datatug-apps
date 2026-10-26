import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { ProjectItemNotFoundError } from '../core/project-item-not-found.error';
import {
  CardNotFoundError,
  ProjectCardsService,
} from '../cards/project-cards.service';
import { ProjectAssetsReadService } from '../services/project/project-assets-read.service';
import { WalkthroughReadinessService } from './walkthrough-readiness.service';

const REF = { storeId: 'github.com', projectId: 'demo@datatug' };

describe('WalkthroughReadinessService', () => {
  const board = vi.fn();
  const card = vi.fn();

  function readiness(asset: string, id = 'a1') {
    return { kind: 'asset-exists', support: 'supported' as const, asset, id };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    board.mockReturnValue(of({ id: 'b1' }));
    card.mockReturnValue(of({ id: 'c1' }));
    TestBed.configureTestingModule({
      providers: [
        WalkthroughReadinessService,
        { provide: ProjectAssetsReadService, useValue: { board } },
        { provide: ProjectCardsService, useValue: { getCard: card } },
      ],
    });
  });

  it('checks a board in the resolved project with existence required', async () => {
    const result = await TestBed.inject(WalkthroughReadinessService).check({
      resolvedProject: REF,
      readiness: readiness('board', 'b1'),
    });
    expect(result).toEqual({ kind: 'exists' });
    expect(board).toHaveBeenCalledWith(REF, 'b1', undefined, {
      requireExisting: true,
    });
  });

  it('reports a missing board as data, not as a read failure', async () => {
    board.mockReturnValue(
      throwError(() => new ProjectItemNotFoundError('board', 'b1')),
    );
    await expect(
      TestBed.inject(WalkthroughReadinessService).check({
        resolvedProject: REF,
        readiness: readiness('board', 'b1'),
      }),
    ).resolves.toEqual({ kind: 'missing' });
  });

  it('checks a card and distinguishes a missing card', async () => {
    const service = TestBed.inject(WalkthroughReadinessService);
    await expect(
      service.check({ resolvedProject: REF, readiness: readiness('card', 'c1') }),
    ).resolves.toEqual({ kind: 'exists' });
    card.mockReturnValue(throwError(() => new CardNotFoundError('c1')));
    await expect(
      service.check({ resolvedProject: REF, readiness: readiness('card', 'c1') }),
    ).resolves.toEqual({ kind: 'missing' });
  });

  it('reports an unresolved read as unavailable, never missing', async () => {
    board.mockReturnValue(throwError(() => new Error('refused')));
    await expect(
      TestBed.inject(WalkthroughReadinessService).check({
        resolvedProject: REF,
        readiness: readiness('board', 'b1'),
      }),
    ).resolves.toEqual({
      kind: 'unavailable',
      message: 'The board "b1" could not be checked in this project.',
    });
  });

  it('names the exact owner seam for an asset kind with no adapter', async () => {
    const result = await TestBed.inject(WalkthroughReadinessService).check({
      resolvedProject: REF,
      readiness: readiness('query', 'q1'),
    });
    expect(result.kind).toBe('unavailable');
    expect(result.ownerDependency).toBe('walkthrough-readiness-query');
    expect(board).not.toHaveBeenCalled();
    expect(card).not.toHaveBeenCalled();
  });

  it('never reads when the request was already cancelled', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      TestBed.inject(WalkthroughReadinessService).check({
        resolvedProject: REF,
        readiness: readiness('board', 'b1'),
        signal: controller.signal,
      }),
    ).resolves.toEqual({
      kind: 'unavailable',
      message: 'The readiness check was cancelled.',
    });
    expect(board).not.toHaveBeenCalled();
  });
});
