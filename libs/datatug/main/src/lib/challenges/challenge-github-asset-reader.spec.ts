import { describe, expect, it, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom, of } from 'rxjs';
import {
  ChallengeGuidedAssetError,
  githubChallengeAssetReader,
} from './challenge-github-asset-reader';
import {
  DEFAULT_PROJECT_ASSET_BYTES,
  GithubBinaryAssetError,
  MAX_PROJECT_ASSET_BYTES,
} from '../services/repo/github/github-project-binary-reader.service';
import { ChallengeCatalogService } from './challenge-catalog.service';
import type { IProjectRef } from '../core/project-context';
import { GithubProjectReaderService } from '../services/repo/github/github-project-reader.service';

const COMMIT = 'a'.repeat(40);
const REF: IProjectRef = {
  storeId: 'github.com',
  projectId: 'datatug-demo-project@datatug@demo-project-1',
  branch: 'main',
};
const REQUEST = {
  projectId: REF.projectId,
  projectPin: { kind: 'git-commit' as const, commit: COMMIT },
  challengeId: 'delete-duplicates',
  revision: 1,
  kind: 'manifest' as const,
  assetPath: 'challenges/delete-duplicates/1.json',
  routePath: 'challenge/delete-duplicates/v/1',
};

function binaryReader() {
  return {
    read: vi.fn(async () => ({
      bytes: new Uint8Array([1, 2, 3]),
      source: {
        host: 'raw.githubusercontent.com' as const,
        identity: 'anonymous',
        org: 'datatug',
        repo: 'datatug-demo-project',
        folder: 'demo-project-1',
        path: REQUEST.assetPath,
        repositoryPath: `demo-project-1/${REQUEST.assetPath}`,
        commit: COMMIT,
        bytes: 3,
        fromMirror: false,
      },
    })),
  };
}

function expectGuidedError(call: () => Promise<unknown>, code: string): Promise<void> {
  return expect(call()).rejects.toMatchObject({ code });
}

describe('githubChallengeAssetReader', () => {
  it('reads exact bytes at the explicit commit with the manifest cap', async () => {
    const reader = binaryReader();
    const assets = githubChallengeAssetReader({
      reader,
      projectRef: REF,
      commit: COMMIT,
      signal: new AbortController().signal,
    });
    await expect(assets.read(REQUEST)).resolves.toEqual(new Uint8Array([1, 2, 3]));
    expect(reader.read).toHaveBeenCalledWith({
      projectId: `${REF.projectId}@${COMMIT}`,
      commit: COMMIT,
      path: REQUEST.assetPath,
      maxBytes: DEFAULT_PROJECT_ASSET_BYTES,
      signal: expect.any(AbortSignal),
    });
  });

  it('uses the 10 MiB ceiling for a fixture', async () => {
    const reader = binaryReader();
    const assets = githubChallengeAssetReader({
      reader,
      projectRef: REF,
      commit: COMMIT,
      signal: new AbortController().signal,
    });
    await assets.read({
      ...REQUEST,
      kind: 'fixture',
      fixtureId: 'basic',
      assetPath: 'challenges/delete-duplicates/fixtures/basic.db',
    });
    expect(reader.read).toHaveBeenCalledWith(
      expect.objectContaining({ maxBytes: MAX_PROJECT_ASSET_BYTES }),
    );
  });

  it('refuses an unsupported cloud/local store without a fallback read', async () => {
    expect(() =>
      githubChallengeAssetReader({
        reader: binaryReader(),
        projectRef: { storeId: 'local', projectId: 'local-project', projectApi: 'local' },
        commit: COMMIT,
        signal: new AbortController().signal,
      }),
    ).toThrow(ChallengeGuidedAssetError);
    expect(() =>
      githubChallengeAssetReader({
        reader: binaryReader(),
        projectRef: { storeId: 'firestore', projectId: 'cloud-project', spaceID: 's' },
        commit: COMMIT,
        signal: new AbortController().signal,
      }),
    ).toThrow(/only GitHub projects/);
  });

  it('refuses a missing/branch commit and a disagreeing project pin before any read', async () => {
    expect(() =>
      githubChallengeAssetReader({
        reader: binaryReader(),
        projectRef: REF,
        commit: 'main',
        signal: new AbortController().signal,
      }),
    ).toThrow(/40-character commit/);
    const reader = binaryReader();
    const assets = githubChallengeAssetReader({
      reader,
      projectRef: REF,
      commit: COMMIT,
      signal: new AbortController().signal,
    });
    await expectGuidedError(
      () =>
        assets.read({
          ...REQUEST,
          projectPin: { kind: 'git-commit', commit: 'b'.repeat(40) },
        }),
      'project-pin-mismatch',
    );
    await expectGuidedError(
      () => assets.read({ ...REQUEST, projectId: 'github.com/other/repo' }),
      'project-ref-mismatch',
    );
    expect(reader.read).not.toHaveBeenCalled();
  });

  it('refuses a cloud/local authority even when the store id looks like GitHub', () => {
    expect(() =>
      githubChallengeAssetReader({
        reader: binaryReader(),
        projectRef: { ...REF, projectApi: 'cloud' },
        commit: COMMIT,
        signal: new AbortController().signal,
      }),
    ).toThrow(/cloud project authority/u);
    expect(() =>
      githubChallengeAssetReader({
        reader: binaryReader(),
        projectRef: { ...REF, projectApi: 'local' },
        commit: COMMIT,
        signal: new AbortController().signal,
      }),
    ).toThrow(/local project authority/u);
  });

  it('rejects a separate branch that disagrees with the encoded address ref', () => {
    expect(() =>
      githubChallengeAssetReader({
        reader: binaryReader(),
        projectRef: { ...REF, projectId: `${REF.projectId}@feature` },
        commit: COMMIT,
        signal: new AbortController().signal,
      }),
    ).toThrow(/conflicts with its GitHub address/u);
    expect(() =>
      githubChallengeAssetReader({
        reader: binaryReader(),
        projectRef: {
          storeId: 'github.com',
          projectId: `${REF.projectId}@${'b'.repeat(40)}`,
        },
        commit: COMMIT,
        signal: new AbortController().signal,
      }),
    ).toThrow(/different commit/u);
  });

  it('recognises an uppercase SHA ref case-insensitively and reads the lower-case commit', async () => {
    const encoded = githubChallengeAssetReader({
      reader: binaryReader(),
      projectRef: {
        storeId: 'github.com',
        projectId: `${REF.projectId}@${COMMIT.toUpperCase()}`,
      },
      commit: COMMIT,
      signal: new AbortController().signal,
    });
    await expect(encoded.read(REQUEST)).resolves.toEqual(
      new Uint8Array([1, 2, 3]),
    );
    const separate = binaryReader();
    const branch = githubChallengeAssetReader({
      reader: separate,
      projectRef: { ...REF, branch: COMMIT.toUpperCase() },
      commit: COMMIT,
      signal: new AbortController().signal,
    });
    await expect(branch.read(REQUEST)).resolves.toEqual(
      new Uint8Array([1, 2, 3]),
    );
    expect(separate.read).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: `${REF.projectId}@${COMMIT}`,
        commit: COMMIT,
      }),
    );
  });

  it('rejects an uppercase SHA ref that names a different commit', () => {
    expect(() =>
      githubChallengeAssetReader({
        reader: binaryReader(),
        projectRef: {
          storeId: 'github.com',
          projectId: `${REF.projectId}@${'B'.repeat(40)}`,
        },
        commit: COMMIT,
        signal: new AbortController().signal,
      }),
    ).toThrow(/different commit/u);
    expect(() =>
      githubChallengeAssetReader({
        reader: binaryReader(),
        projectRef: { ...REF, branch: 'B'.repeat(40) },
        commit: COMMIT,
        signal: new AbortController().signal,
      }),
    ).toThrow(/different commit/u);
  });

  it('snapshots the source identity so mutating the caller ref after open cannot retarget a read', async () => {
    const reader = binaryReader();
    const ref: IProjectRef = { ...REF };
    const assets = githubChallengeAssetReader({
      reader,
      projectRef: ref,
      commit: COMMIT,
      signal: new AbortController().signal,
    });
    (ref as { projectId: string }).projectId = 'other@repo@folder';
    (ref as { branch: string }).branch = 'other-branch';
    await assets.read(REQUEST);
    expect(reader.read).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: `${REF.projectId}@${COMMIT}`,
      }),
    );
  });

  it('does not read after cancellation and fences a stale generation', async () => {
    const controller = new AbortController();
    controller.abort();
    const reader = binaryReader();
    const assets = githubChallengeAssetReader({
      reader,
      projectRef: REF,
      commit: COMMIT,
      signal: controller.signal,
    });
    await expectGuidedError(() => assets.read(REQUEST), 'cancelled');
    expect(reader.read).not.toHaveBeenCalled();

    let generation = 1;
    const liveReader = binaryReader();
    liveReader.read.mockImplementation(async () => {
      generation += 1;
      return {
        bytes: new Uint8Array([1]),
        source: {
          host: 'raw.githubusercontent.com' as const,
          identity: 'anonymous',
          org: 'datatug',
          repo: 'repo',
          folder: 'demo-project-1',
          path: REQUEST.assetPath,
          repositoryPath: REQUEST.assetPath,
          commit: COMMIT,
          bytes: 1,
          fromMirror: false,
        },
      };
    });
    const fenced = githubChallengeAssetReader({
      reader: liveReader,
      projectRef: REF,
      commit: COMMIT,
      signal: new AbortController().signal,
      generation: () => generation,
    });
    await expectGuidedError(() => fenced.read(REQUEST), 'cancelled');
  });

  it('turns an oversized or unavailable binary read into a recoverable guided error', async () => {
    const reader = binaryReader();
    reader.read.mockRejectedValueOnce(
      new GithubBinaryAssetError('too-large', 'too big', undefined, 4096),
    );
    const assets = githubChallengeAssetReader({
      reader,
      projectRef: REF,
      commit: COMMIT,
      signal: new AbortController().signal,
    });
    await expect(assets.read(REQUEST)).rejects.toMatchObject({
      code: 'asset-too-large',
      recoverable: true,
    });

    reader.read.mockRejectedValueOnce(
      new GithubBinaryAssetError('not-found', 'missing'),
    );
    await expect(assets.read(REQUEST)).rejects.toMatchObject({
      code: 'asset-unavailable',
      recoverable: true,
    });
  });
});

describe('ChallengeCatalogService', () => {
  it('lists published revisions at one resolved commit with pinned links', async () => {
    const github = {
      readInfo: vi.fn(() => of({ state: 'resolved', commit: COMMIT })),
      listDirectory: vi.fn((_projectId: string, path: string) =>
        of(
          path === 'challenges'
            ? [{ name: 'delete-duplicates', type: 'dir' }]
            : [
                { name: '1.json', type: 'file' },
                { name: '2.json', type: 'file' },
                { name: 'README.md', type: 'file' },
              ],
        ),
      ),
    };
    TestBed.configureTestingModule({
      providers: [{ provide: GithubProjectReaderService, useValue: github }],
    });
    const service = TestBed.inject(ChallengeCatalogService);
    const result = await firstValueFrom(service.list(REF));
    expect(result.error).toBeUndefined();
    expect(result.entries.map((entry) => entry.revision)).toEqual([2, 1]);
    expect(result.entries[0].commit).toBe(COMMIT);
    expect(result.entries[0].href).toContain('commit=' + COMMIT);
    expect(result.entries[0].href).toContain('ref=' + COMMIT);
    expect(result.entries[0].href).not.toContain('main');
    expect(github.listDirectory).toHaveBeenCalledWith(
      `datatug-demo-project@datatug@demo-project-1@${COMMIT}`,
      'challenges',
    );
  });

  it('refuses an authority-bearing GitHub-looking project instead of falling through to browser reads', async () => {
    const github = {
      readInfo: vi.fn(() => of({ state: 'resolved', commit: COMMIT })),
      listDirectory: vi.fn(() => of([])),
    };
    TestBed.configureTestingModule({
      providers: [{ provide: GithubProjectReaderService, useValue: github }],
    });
    const service = TestBed.inject(ChallengeCatalogService);
    const result = await firstValueFrom(
      service.list({ ...REF, projectApi: 'cloud' }),
    );
    expect(result.entries).toEqual([]);
    expect(result.error).toContain('cloud, local or Space authority');
    expect(github.readInfo).not.toHaveBeenCalled();
  });

  it('returns no challenge inventory for a non-GitHub project', async () => {
    TestBed.configureTestingModule({
      providers: [
        { provide: GithubProjectReaderService, useValue: {} },
      ],
    });
    const service = TestBed.inject(ChallengeCatalogService);
    await expect(
      firstValueFrom(
        service.list({ storeId: 'local', projectId: 'local-project' }),
      ),
    ).resolves.toEqual({ entries: [] });
  });
});
