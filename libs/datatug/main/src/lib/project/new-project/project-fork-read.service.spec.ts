import { ProjectForkReadService } from './project-fork-read.service';
import { rememberGithubUserToken } from '../../services/repo/github/github-user-token';

describe('fork read verification', () => {
  const source = {
    storeId: 'github.com',
    projectId: 'repo@upstream@projects/reporting',
  };
  const upstream = {
    id: 1,
    name: 'repo',
    owner: { login: 'upstream' },
    fork: false,
  };
  const fork = {
    id: 2,
    name: 'my-repo',
    owner: { login: 'me' },
    fork: true,
    parent: { id: 1 },
    default_branch: 'main',
  };
  const sha = 'a'.repeat(40);
  function responses(values: unknown[]) {
    const fetch = vi.fn(
      async () => new Response(JSON.stringify(values.shift()), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetch);
    return fetch;
  }
  it('verifies private fork ancestry, commit and original project folder using only bounded GETs', async () => {
    rememberGithubUserToken('fork-test-token', 'user');
    const fetch = responses([
      upstream,
      fork,
      { sha },
      { id: 'project', title: 'Reporting' },
    ]);
    await new ProjectForkReadService().verify(
      source,
      'me',
      'my-repo',
      'feature/report',
    );
    const calls = fetch.mock.calls as unknown as [string, RequestInit][];
    expect(calls.map(([url]) => url)).toEqual([
      'https://api.github.com/repos/upstream/repo',
      'https://api.github.com/repos/me/my-repo',
      'https://api.github.com/repos/me/my-repo/commits/feature%2Freport',
      `https://api.github.com/repos/me/my-repo/contents/projects/reporting/datatug-project.json?ref=${sha}`,
    ]);
    for (const [, init] of calls) {
      expect(init.method).toBe('GET');
      expect(init.credentials).toBe('omit');
      expect(init.redirect).toBe('error');
      expect(init.headers).toMatchObject({
        Authorization: 'Bearer fork-test-token',
      });
    }
  });
  it.each([
    { ...fork, fork: false },
    { ...fork, parent: { id: 99 } },
    { ...fork, id: 1 },
    { ...fork, id: -1 },
    { ...fork, owner: { login: 'someone-else' } },
  ])(
    'rejects unrelated or invalid repository identity before reading content',
    async (invalid) => {
      const fetch = responses([upstream, invalid]);
      await expect(
        new ProjectForkReadService().verify(source, 'me', 'my-repo'),
      ).rejects.toThrow();
      expect(fetch).toHaveBeenCalledTimes(2);
    },
  );
  it('refuses a repository without a DataTug manifest in the same folder', async () => {
    responses([upstream, fork, { sha }, { message: 'not a project' }]);
    await expect(
      new ProjectForkReadService().verify(source, 'me', 'my-repo'),
    ).rejects.toThrow('Project is not in this fork');
  });
  it('refuses an answer if GitHub identity changed during verification', async () => {
    const answers = [upstream, fork, { sha }, { id: 'p', title: 'Project' }];
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        const value = answers.shift();
        if (!answers.length)
          rememberGithubUserToken('replacement-test-token', 'other-user');
        return new Response(JSON.stringify(value));
      }),
    );
    await expect(
      new ProjectForkReadService().verify(source, 'me', 'my-repo'),
    ).rejects.toThrow('identity changed');
  });
});
