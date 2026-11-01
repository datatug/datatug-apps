import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetGithubTokenRejection } from '../../services/repo/github/github-user-token';
import {
  COPY_SOURCE_TTL_MS,
  readGithubProjectCopySource,
  resetDemoProjectCopySourceMemory,
  resolveDemoProjectCopySource,
} from './github-project-copy-source';
const source = {
  kind: 'github-project',
  repositoryID: 42,
  owner: 'datatug',
  name: 'datatug-demo-project',
  folder: 'demo-project-1',
  branch: 'main',
  commit: 'a'.repeat(40),
  tree: 'b'.repeat(40),
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });
/** A GitHub that answers the three calls of a resolution, by path, for any number of resolutions. */
function github() {
  return vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(
    async (url: string) => {
      if (url.endsWith('/datatug-demo-project'))
        return json({
          id: 42,
          owner: { login: 'datatug' },
          name: source.name,
          default_branch: 'main',
        });
      if (url.includes('/commits/'))
        return json({
          sha: source.commit,
          commit: { tree: { sha: 'c'.repeat(40) } },
        });
      return json({
        tree: [{ path: source.folder, type: 'tree', sha: source.tree }],
      });
    },
  );
}
const auth = (call: unknown[]) =>
  (
    (call[1] as RequestInit | undefined)?.headers as
      Record<string, string> | undefined
  )?.['Authorization'];
beforeEach(() => {
  resetDemoProjectCopySourceMemory();
  resetGithubTokenRejection();
});
afterEach(() => vi.unstubAllGlobals());
describe('GitHub project copy source', () => {
  it('validates immutable source and rejects traversal or missing revisions', () => {
    expect(readGithubProjectCopySource(source)).toEqual(source);
    for (const patch of [
      { folder: '../private' },
      { commit: 'main' },
      { tree: undefined },
      { repositoryID: 0 },
      { branch: '\nmain' },
    ])
      expect(
        readGithubProjectCopySource({ ...source, ...patch }),
      ).toBeUndefined();
  });
  it('resolves the current branch commit and selected folder tree in 3 calls', async () => {
    const fetch = github();
    vi.stubGlobal('fetch', fetch);
    expect(await resolveDemoProjectCopySource()).toEqual(source);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(fetch.mock.calls[1][0]).toBe(
      'https://api.github.com/repos/datatug/datatug-demo-project/commits/main',
    );
    expect(fetch.mock.calls[2][0]).toContain('c'.repeat(40));
  });
  it('sends the signed-in token with every call, and no token when there is none', async () => {
    const fetchFn = github();
    await resolveDemoProjectCopySource({ fetchFn, token: () => 'gho_user' });
    expect(fetchFn.mock.calls.map(auth)).toEqual([
      'Bearer gho_user',
      'Bearer gho_user',
      'Bearer gho_user',
    ]);
    expect(
      fetchFn.mock.calls.every((call) => call[1]?.credentials === 'omit'),
    ).toBe(true);
    resetDemoProjectCopySourceMemory();
    const anonymous = github();
    await resolveDemoProjectCopySource({
      fetchFn: anonymous,
      token: () => undefined,
    });
    expect(anonymous.mock.calls.map(auth)).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
  });
  it('reads the token this tab keeps by default', async () => {
    sessionStorage.setItem('datatug:github:token', 'gho_tab');
    const fetchFn = github();
    await resolveDemoProjectCopySource({ fetchFn });
    expect(auth(fetchFn.mock.calls[0])).toBe('Bearer gho_tab');
    sessionStorage.removeItem('datatug:github:token');
  });
  it('falls back to an anonymous call when GitHub refuses the token', async () => {
    const answers = github();
    const fetchFn = vi.fn(async (url: string, init: RequestInit) =>
      auth([url, init]) ? json({}, 401) : answers(url, init),
    );
    expect(
      await resolveDemoProjectCopySource({ fetchFn, token: () => 'stale' }),
    ).toEqual(source);
    expect(answers).toHaveBeenCalledTimes(3);
  });
  it('shares one resolution between concurrent callers and reuses it for 5 minutes', async () => {
    let now = 0;
    const fetchFn = github();
    const deps = { fetchFn, token: () => undefined, now: () => now };
    expect(
      await Promise.all([
        resolveDemoProjectCopySource(deps),
        resolveDemoProjectCopySource(deps),
      ]),
    ).toEqual([source, source]);
    expect(fetchFn).toHaveBeenCalledTimes(3);
    now = COPY_SOURCE_TTL_MS - 1;
    await resolveDemoProjectCopySource(deps);
    expect(fetchFn).toHaveBeenCalledTimes(3);
    now = COPY_SOURCE_TTL_MS + 1;
    await resolveDemoProjectCopySource(deps);
    // The repository is not asked again: only the commit and the listing.
    expect(fetchFn).toHaveBeenCalledTimes(5);
  });
  it('rejects a failed source lookup, keeps the copy rules, and asks again next time', async () => {
    const fetchFn = vi.fn(async () => new Response('', { status: 500 }));
    const failure = resolveDemoProjectCopySource({
      fetchFn,
      token: () => undefined,
    });
    await expect(failure).rejects.toThrow(
      'The source project revision could not be verified. Please try again.',
    );
    const retry = github();
    expect(
      await resolveDemoProjectCopySource({
        fetchFn: retry,
        token: () => undefined,
      }),
    ).toEqual(source);
    expect(retry).toHaveBeenCalledTimes(3);
  });
  it.each([undefined, '', 42, '\nmain', 'a'.repeat(256)])(
    'evicts an invalid repository default branch before a same-identity retry (%s)',
    async (default_branch) => {
      const answers = github();
      let failed = true;
      const fetchFn = vi.fn(async (url: string, init: RequestInit) => {
        if (failed && url.endsWith('/datatug-demo-project')) {
          failed = false;
          return json({
            id: 42,
            owner: { login: 'datatug' },
            name: source.name,
            default_branch,
          });
        }
        return answers(url, init);
      });
      const deps = { fetchFn, token: () => 'gho_same_actor' };
      await expect(resolveDemoProjectCopySource(deps)).rejects.toThrow(
        'The source project revision could not be verified',
      );
      expect(fetchFn).toHaveBeenCalledTimes(1);
      expect(await resolveDemoProjectCopySource(deps)).toEqual(source);
      expect(fetchFn).toHaveBeenCalledTimes(4);
      expect(fetchFn.mock.calls.map(auth)).toEqual(
        Array(4).fill('Bearer gho_same_actor'),
      );
    },
  );
  it.each([
    ['id', { id: 0 }],
    ['id', { id: Number.MAX_SAFE_INTEGER + 1 }],
    ['id', { id: '42' }],
    ['owner.login', { owner: { login: 'invalid/owner' } }],
    ['owner.login', { owner: {} }],
    ['owner.login', { owner: null }],
    ['name', { name: '' }],
    ['name', { name: 'invalid/name' }],
    ['name', { name: 'a'.repeat(101) }],
  ] as const)(
    'evicts malformed repository %s before a valid same-identity retry',
    async (_field, malformed) => {
      const answers = github();
      let failed = true;
      const fetchFn = vi.fn(async (url: string, init: RequestInit) => {
        if (failed && url.endsWith('/datatug-demo-project')) {
          failed = false;
          return json({
            id: source.repositoryID,
            owner: { login: source.owner },
            name: source.name,
            default_branch: source.branch,
            ...malformed,
          });
        }
        return answers(url, init);
      });
      const deps = { fetchFn, token: () => 'gho_same_actor' };
      await expect(resolveDemoProjectCopySource(deps)).rejects.toThrow(
        'The source project revision could not be verified. Please try again.',
      );
      expect(fetchFn).toHaveBeenCalledTimes(1);
      expect(await resolveDemoProjectCopySource(deps)).toEqual(source);
      expect(fetchFn).toHaveBeenCalledTimes(4);
      expect(
        fetchFn.mock.calls.filter(([url]) =>
          url.endsWith('/datatug-demo-project'),
        ),
      ).toHaveLength(2);
      expect(fetchFn.mock.calls.map(auth)).toEqual(
        Array(4).fill('Bearer gho_same_actor'),
      );
      expect(await resolveDemoProjectCopySource(deps)).toEqual(source);
      expect(fetchFn).toHaveBeenCalledTimes(4);
    },
  );
  it('never follows a redirect with the token', async () => {
    const fetchFn = github();
    await resolveDemoProjectCopySource({ fetchFn, token: () => 'gho_user' });
    expect(
      fetchFn.mock.calls.every((call) => call[1]?.redirect === 'error'),
    ).toBe(true);
  });
  it('drops a refused token for the page: later calls are anonymous, made once', async () => {
    const answers = github();
    const fetchFn = vi.fn(async (url: string, init: RequestInit) =>
      auth([url, init]) ? json({}, 401) : answers(url, init),
    );
    await resolveDemoProjectCopySource({ fetchFn, token: () => 'stale' });
    // repository: 401 + anonymous; commit and listing: anonymous only
    expect(fetchFn).toHaveBeenCalledTimes(4);
  });
  it('serves what one identity resolved to that identity only', async () => {
    const fetchFn = github();
    await resolveDemoProjectCopySource({ fetchFn, token: () => 'gho_user' });
    await resolveDemoProjectCopySource({ fetchFn, token: () => undefined });
    expect(fetchFn).toHaveBeenCalledTimes(6);
    expect(fetchFn.mock.calls.slice(3).map(auth)).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
  });
});
