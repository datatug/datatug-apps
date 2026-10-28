import { TestBed } from '@angular/core/testing';
import { Observable, of } from 'rxjs';
import type { IProjectRef } from '../core/project-context';
import {
  GithubBinaryAssetError,
  GithubProjectBinaryReaderService,
  type IGithubBinaryAssetRequest,
} from '../services/repo/github/github-project-binary-reader.service';
import {
  GithubProjectReaderService,
  type IGithubReadInfo,
} from '../services/repo/github/github-project-reader.service';
import { WalkthroughSourceReaderService } from './walkthrough-source-reader.service';

const COMMIT_A = 'a'.repeat(40);
const COMMIT_B = 'b'.repeat(40);

function info(overrides: Partial<IGithubReadInfo> = {}): IGithubReadInfo {
  return {
    org: 'datatug',
    repo: 'demo',
    state: 'resolved',
    commit: COMMIT_A,
    fromMirror: false,
    mayBeStale: false,
    ...overrides,
  };
}

describe('WalkthroughSourceReaderService', () => {
  const readInfo = vi.fn<(projectId: string) => Observable<IGithubReadInfo>>();
  const binaryRead = vi.fn<(request: IGithubBinaryAssetRequest) => Promise<unknown>>();

  function service(): WalkthroughSourceReaderService {
    return TestBed.inject(WalkthroughSourceReaderService);
  }

  beforeEach(() => {
    vi.clearAllMocks();
    readInfo.mockReturnValue(of(info()));
    binaryRead.mockResolvedValue({
      bytes: new Uint8Array([1, 2, 3]),
      source: { host: 'raw.githubusercontent.com' },
    });
    TestBed.configureTestingModule({
      providers: [
        WalkthroughSourceReaderService,
        { provide: GithubProjectReaderService, useValue: { readInfo } },
        { provide: GithubProjectBinaryReaderService, useValue: { read: binaryRead } },
      ],
    });
  });

  it('reads the exact declaration path at the visit commit with the 64 KiB bound', async () => {
    const result = await service().read({
      project: { storeId: 'github.com', projectId: 'demo@datatug' },
      walkthroughId: 'tour',
    });

    expect(result.kind).toBe('read');
    if (result.kind !== 'read') return;
    expect(result.path).toBe('walkthroughs/tour/walkthrough.json');
    expect(result.bytes).toEqual(new Uint8Array([1, 2, 3]));
    expect(result.commit).toBe(COMMIT_A);
    expect(result.host).toBe('raw.githubusercontent.com');
    expect(result.declaringProject).toEqual({
      storeId: 'github.com',
      projectId: 'demo@datatug',
    });
    expect(readInfo).toHaveBeenCalledWith('demo@datatug');
    expect(binaryRead).toHaveBeenCalledWith({
      projectId: `demo@datatug@datatug@${COMMIT_A}`,
      commit: COMMIT_A,
      path: 'walkthroughs/tour/walkthrough.json',
      maxBytes: 64 * 1024,
    });
  });

  it('folds a separate branch into the addressed project before resolving', async () => {
    const result = await service().read({
      project: {
        storeId: 'github',
        projectId: 'demo@datatug',
        branch: 'topic',
      },
      walkthroughId: 'tour',
    });
    expect(result.kind).toBe('read');
    expect(readInfo).toHaveBeenCalledWith('demo@datatug@datatug@topic');
  });

  it('refuses a project branch that disagrees with its encoded GitHub ref', async () => {
    const result = await service().read({
      project: {
        storeId: 'github.com',
        projectId: `demo@datatug@datatug@${COMMIT_A}`,
        branch: 'topic',
      },
      walkthroughId: 'tour',
    });
    expect(result).toMatchObject({
      kind: 'unavailable',
      reason: 'project-ref-mismatch',
    });
    expect(readInfo).not.toHaveBeenCalled();
    expect(binaryRead).not.toHaveBeenCalled();
  });

  it('refuses a commit-pinned address that resolved to another commit', async () => {
    readInfo.mockReturnValue(of(info({ commit: COMMIT_B })));
    const result = await service().read({
      project: {
        storeId: 'github.com',
        projectId: `demo@datatug@datatug@${COMMIT_A}`,
      },
      walkthroughId: 'tour',
    });
    expect(result).toMatchObject({
      kind: 'unavailable',
      reason: 'project-ref-mismatch',
    });
    expect(binaryRead).not.toHaveBeenCalled();
  });

  it('does not fall back to a branch when the visit commit is unresolved', async () => {
    readInfo.mockReturnValue(of(info({ state: 'unresolved', commit: undefined })));
    const result = await service().read({
      project: { storeId: 'github.com', projectId: 'demo@datatug' },
      walkthroughId: 'tour',
    });
    expect(result).toMatchObject({
      kind: 'unavailable',
      reason: 'commit-unresolved',
    });
    expect(binaryRead).not.toHaveBeenCalled();
  });

  it('reports a missing declaring project or revision', async () => {
    readInfo.mockReturnValue(of(info({ state: 'missing', commit: undefined })));
    const result = await service().read({
      project: { storeId: 'github.com', projectId: 'demo@datatug' },
      walkthroughId: 'tour',
    });
    expect(result).toMatchObject({ kind: 'unavailable', reason: 'not-found' });
  });

  it('maps the binary reader size refusal without reading a wider limit', async () => {
    binaryRead.mockRejectedValue(
      new GithubBinaryAssetError('too-large', 'too large'),
    );
    const result = await service().read({
      project: { storeId: 'github.com', projectId: 'demo@datatug' },
      walkthroughId: 'tour',
    });
    expect(result).toMatchObject({ kind: 'unavailable', reason: 'too-large' });
    expect(binaryRead).toHaveBeenCalledWith(
      expect.objectContaining({ maxBytes: 64 * 1024 }),
    );
  });

  const unsupportedProjects: IProjectRef[] = [
    { storeId: 'firestore', projectId: 'p', spaceID: 'space-1' },
    { storeId: 'localhost:8080', projectId: 'p' },
    {
      storeId: 'github.com',
      projectId: 'demo@datatug',
      projectApi: 'cloud',
      branch: 'main',
    },
  ];

  it.each(unsupportedProjects)(
    'refuses a project store without exact original bytes (%o)',
    async (project) => {
      const result = await service().read({ project, walkthroughId: 'tour' });
      expect(result).toMatchObject({
        kind: 'unavailable',
        reason: 'unsupported-project-store',
      });
      expect(readInfo).not.toHaveBeenCalled();
      expect(binaryRead).not.toHaveBeenCalled();
    },
  );

  it('refuses an invalid walkthrough id before building any path', async () => {
    for (const id of ['', 'Tour', '../tour', 'tour/other']) {
      const result = await service().read({
        project: { storeId: 'github.com', projectId: 'demo@datatug' },
        walkthroughId: id,
      });
      expect(result).toMatchObject({
        kind: 'unavailable',
        reason: 'invalid-walkthrough-id',
      });
    }
    expect(readInfo).not.toHaveBeenCalled();
  });

  it('refuses an aborted read and never returns late bytes', async () => {
    const controller = new AbortController();
    controller.abort();
    const result = await service().read({
      project: { storeId: 'github.com', projectId: 'demo@datatug' },
      walkthroughId: 'tour',
      signal: controller.signal,
    });
    expect(result).toMatchObject({ kind: 'unavailable', reason: 'cancelled' });
    expect(readInfo).not.toHaveBeenCalled();
  });

  it('settles an aborted visit-resolution wait, unsubscribes and never reads late bytes', async () => {
    let observer: {
      next: (value: IGithubReadInfo) => void;
      complete: () => void;
    } = { next: () => undefined, complete: () => undefined };
    const teardown = vi.fn();
    readInfo.mockReturnValue(
      new Observable<IGithubReadInfo>((subscriber) => {
        observer = subscriber;
        return teardown;
      }),
    );
    const controller = new AbortController();

    const promise = service().read({
      project: { storeId: 'github.com', projectId: 'demo@datatug' },
      walkthroughId: 'tour',
      signal: controller.signal,
    });
    controller.abort();

    await expect(promise).resolves.toEqual({
      kind: 'unavailable',
      reason: 'cancelled',
      message: 'The declaration read was cancelled.',
    });
    expect(teardown).toHaveBeenCalledTimes(1);

    observer.next(info());
    controller.abort();
    expect(teardown).toHaveBeenCalledTimes(1);
    expect(binaryRead).not.toHaveBeenCalled();
  });
});
