import { TestBed } from '@angular/core/testing';
import { Observable, of, throwError } from 'rxjs';
import { ProjectItemNotFoundError } from '../core/project-item-not-found.error';
import type { IProjectRef } from '../core/project-context';
import {
  CardNotFoundError,
  ProjectCardsService,
} from '../cards/project-cards.service';
import { QueriesService } from '../queries/queries.service';
import { ProjectAssetsReadService } from '../services/project/project-assets-read.service';
import { WalkthroughReadinessService } from './walkthrough-readiness.service';

const REF = { storeId: 'github.com', projectId: 'demo@datatug' };

/** A published/qualified branch read: the full ref must reach the owner as-is. */
const QUALIFIED_BRANCH_REF = {
  storeId: 'github.com',
  projectId: 'demo/datatug-demo',
  projectApi: 'cloud' as const,
  branch: 'train/incident-11038',
};

/** A qualified local agent branch read. */
const QUALIFIED_LOCAL_REF = {
  storeId: 'http-localhost:8989',
  projectId: 'local-project',
  projectApi: 'local' as const,
  branch: 'main',
};

/** A Space-owned project read. */
const SPACE_REF = {
  storeId: 'firestore',
  projectId: 'demo_project',
  spaceID: 'space_11038',
};

const FULL_REFS: readonly [string, IProjectRef][] = [
  ['qualified branch', QUALIFIED_BRANCH_REF],
  ['qualified local branch', QUALIFIED_LOCAL_REF],
  ['Space', SPACE_REF],
];

describe('WalkthroughReadinessService', () => {
  const board = vi.fn();
  const card = vi.fn();
  const getQuery = vi.fn();
  const saveRevision = vi.fn();
  const createQuery = vi.fn();
  const updateQuery = vi.fn();
  const deleteQuery = vi.fn();

  function readiness(asset: string, id = 'a1') {
    return { kind: 'asset-exists', support: 'supported' as const, asset, id };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    board.mockReturnValue(of({ id: 'b1' }));
    card.mockReturnValue(of({ id: 'c1' }));
    getQuery.mockReturnValue(of({ id: 'q1' }));
    TestBed.configureTestingModule({
      providers: [
        WalkthroughReadinessService,
        { provide: ProjectAssetsReadService, useValue: { board } },
        { provide: ProjectCardsService, useValue: { getCard: card } },
        {
          provide: QueriesService,
          useValue: {
            getQuery,
            saveRevision,
            createQuery,
            updateQuery,
            deleteQuery,
          },
        },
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
      readiness: readiness('check', 'ch1'),
    });
    expect(result.kind).toBe('unavailable');
    expect(result.ownerDependency).toBe('walkthrough-readiness-check');
    expect(board).not.toHaveBeenCalled();
    expect(card).not.toHaveBeenCalled();
    expect(getQuery).not.toHaveBeenCalled();
  });

  it('checks a saved query through the native getter without running or writing it', async () => {
    await expect(
      TestBed.inject(WalkthroughReadinessService).check({
        resolvedProject: REF,
        readiness: readiness('query', 'q1'),
      }),
    ).resolves.toEqual({ kind: 'exists' });
    expect(getQuery).toHaveBeenCalledTimes(1);
    expect(getQuery).toHaveBeenCalledWith(REF, 'q1');
    expect(board).not.toHaveBeenCalled();
    expect(card).not.toHaveBeenCalled();
    expect(saveRevision).not.toHaveBeenCalled();
    expect(createQuery).not.toHaveBeenCalled();
    expect(updateQuery).not.toHaveBeenCalled();
    expect(deleteQuery).not.toHaveBeenCalled();
  });

  it.each(FULL_REFS)(
    'passes a %s resolved project ref to the owner intact',
    async (_label, resolvedProject) => {
      await expect(
        TestBed.inject(WalkthroughReadinessService).check({
          resolvedProject,
          readiness: readiness('query', 'q1'),
        }),
      ).resolves.toEqual({ kind: 'exists' });
      expect(getQuery).toHaveBeenCalledWith(resolvedProject, 'q1');
      expect(getQuery.mock.calls[0][0]).toBe(resolvedProject);
    },
  );

  it('reports an authoritatively missing query as missing', async () => {
    const service = TestBed.inject(WalkthroughReadinessService);
    getQuery.mockReturnValueOnce(
      throwError(() => new ProjectItemNotFoundError('query', 'q1')),
    );
    await expect(
      service.check({ resolvedProject: REF, readiness: readiness('query', 'q1') }),
    ).resolves.toEqual({ kind: 'missing' });
    getQuery.mockReturnValueOnce(
      throwError(() => Object.assign(new Error('not found'), { status: 404 })),
    );
    await expect(
      service.check({ resolvedProject: REF, readiness: readiness('query', 'q1') }),
    ).resolves.toEqual({ kind: 'missing' });
  });

  it('reports a forbidden or failed query read as unavailable, never missing', async () => {
    const service = TestBed.inject(WalkthroughReadinessService);
    getQuery.mockReturnValueOnce(
      throwError(() => Object.assign(new Error('Forbidden'), { status: 403 })),
    );
    await expect(
      service.check({ resolvedProject: REF, readiness: readiness('query', 'q1') }),
    ).resolves.toEqual({
      kind: 'unavailable',
      message: 'The query "q1" could not be checked in this project.',
    });
    getQuery.mockReturnValueOnce(
      throwError(() => new Error('The agent is offline.')),
    );
    await expect(
      service.check({ resolvedProject: REF, readiness: readiness('query', 'q1') }),
    ).resolves.toEqual({
      kind: 'unavailable',
      message: 'The query "q1" could not be checked in this project.',
    });
  });

  it('never reads a query when the request was already cancelled', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      TestBed.inject(WalkthroughReadinessService).check({
        resolvedProject: QUALIFIED_BRANCH_REF,
        readiness: readiness('query', 'q1'),
        signal: controller.signal,
      }),
    ).resolves.toEqual({
      kind: 'unavailable',
      message: 'The readiness check was cancelled.',
    });
    expect(getQuery).not.toHaveBeenCalled();
  });

  it('stops waiting on a query and never turns a late owner value into exists', async () => {
    let observer: {
      next: (value: unknown) => void;
      complete: () => void;
    } = { next: () => undefined, complete: () => undefined };
    const teardown = vi.fn();
    getQuery.mockReturnValue(
      new Observable((subscriber) => {
        observer = subscriber;
        return teardown;
      }),
    );
    const controller = new AbortController();

    const promise = TestBed.inject(WalkthroughReadinessService).check({
      resolvedProject: SPACE_REF,
      readiness: readiness('query', 'q1'),
      signal: controller.signal,
    });
    expect(getQuery).toHaveBeenCalledWith(SPACE_REF, 'q1');
    controller.abort();

    await expect(promise).resolves.toEqual({
      kind: 'unavailable',
      message: 'The readiness check was cancelled.',
    });
    expect(teardown).toHaveBeenCalledTimes(1);

    // The abandoned wait must not adopt the owner's answer.
    observer.next({ id: 'q1' });
    controller.abort();
    expect(teardown).toHaveBeenCalledTimes(1);
  });

  it('stops waiting, unsubscribes and ignores a late success when aborted', async () => {
    let observer: {
      next: (value: unknown) => void;
      complete: () => void;
    } = { next: () => undefined, complete: () => undefined };
    const teardown = vi.fn();
    board.mockReturnValue(
      new Observable((subscriber) => {
        observer = subscriber;
        return teardown;
      }),
    );
    const controller = new AbortController();

    const promise = TestBed.inject(WalkthroughReadinessService).check({
      resolvedProject: REF,
      readiness: readiness('board', 'b1'),
      signal: controller.signal,
    });
    controller.abort();

    await expect(promise).resolves.toEqual({
      kind: 'unavailable',
      message: 'The readiness check was cancelled.',
    });
    expect(teardown).toHaveBeenCalledTimes(1);

    // A late owner value must not revive the settled consumer; a repeated
    // abort must not dispose the subscription twice.
    observer.next({ id: 'b1' });
    controller.abort();
    expect(teardown).toHaveBeenCalledTimes(1);
  });

  it('removes the abort listener on an ordinary error and maps it like before', async () => {
    const add = vi.spyOn(AbortSignal.prototype, 'addEventListener');
    const remove = vi.spyOn(AbortSignal.prototype, 'removeEventListener');
    board.mockReturnValue(throwError(() => new ProjectItemNotFoundError('board', 'b1')));
    const controller = new AbortController();

    await expect(
      TestBed.inject(WalkthroughReadinessService).check({
        resolvedProject: REF,
        readiness: readiness('board', 'b1'),
        signal: controller.signal,
      }),
    ).resolves.toEqual({ kind: 'missing' });
    expect(add).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledTimes(1);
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
