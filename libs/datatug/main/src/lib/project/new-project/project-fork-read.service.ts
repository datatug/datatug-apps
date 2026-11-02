import { Injectable } from '@angular/core';
import { readGithubProjectId } from '@datatug/project-address';
import { IProjectRef } from '../../core/project-context';
import { githubGet } from '../../services/repo/github/github-http';
import {
  githubIdentity,
  readGithubUserToken,
  usableGithubToken,
} from '../../services/repo/github/github-user-token';

/** Read-only verification: GitHub, not DataTug, creates the repository fork. */
@Injectable({ providedIn: 'root' })
export class ProjectForkReadService {
  async verify(
    sourceRef: IProjectRef,
    owner: string,
    name: string,
    revision?: string,
  ): Promise<void> {
    const source = readGithubProjectId(sourceRef.projectId);
    if (!source.ok || !['github', 'github.com'].includes(sourceRef.storeId))
      throw new Error('Invalid source project');
    const token = usableGithubToken(readGithubUserToken());
    const identity = githubIdentity(token);
    const get = async (
      org: string,
      repo: string,
      path = '',
      accept = 'application/vnd.github+json',
    ) => {
      const response = await githubGet(
        (url, init) => fetch(url, init),
        `https://api.github.com/repos/${encodeURIComponent(org)}/${encodeURIComponent(repo)}${path}`,
        { token, accept, maxBytes: 1024 * 1024, timeoutMs: 15000 },
      );
      if (response.kind !== 'ok') throw new Error('Fork is unavailable');
      return JSON.parse(response.text);
    };
    const upstream = await get(source.id.org, source.id.repo);
    const fork = await get(owner, name);
    const network = upstream.fork ? upstream.source?.id : upstream.id;
    if (
      !Number.isSafeInteger(upstream.id) ||
      upstream.id <= 0 ||
      !Number.isSafeInteger(fork.id) ||
      fork.id <= 0 ||
      fork.id === upstream.id ||
      upstream.owner?.login?.toLowerCase() !== source.id.org.toLowerCase() ||
      upstream.name?.toLowerCase() !== source.id.repo.toLowerCase() ||
      fork.fork !== true ||
      (fork.parent?.id !== upstream.id &&
        (!network || fork.source?.id !== network)) ||
      fork.owner?.login?.toLowerCase() !== owner.toLowerCase() ||
      fork.name?.toLowerCase() !== name.toLowerCase()
    )
      throw new Error('Repository is not a fork of this source');
    const ref = revision || fork.default_branch;
    if (typeof ref !== 'string' || !ref)
      throw new Error('Fork branch is unavailable');
    const commit = await get(
      owner,
      name,
      `/commits/${encodeURIComponent(ref)}`,
    );
    if (!/^[a-f0-9]{40}$/i.test(commit.sha ?? ''))
      throw new Error('Fork revision is unavailable');
    const manifestPath = [
      ...(source.id.folder ? source.id.folder.split('/') : []),
      'datatug-project.json',
    ]
      .map(encodeURIComponent)
      .join('/');
    const manifest = await get(
      owner,
      name,
      `/contents/${manifestPath}?ref=${commit.sha}`,
      'application/vnd.github.raw+json',
    );
    if (
      !manifest ||
      typeof manifest.id !== 'string' ||
      !manifest.id ||
      typeof manifest.title !== 'string' ||
      !manifest.title
    )
      throw new Error('Project is not in this fork');
    if (githubIdentity(usableGithubToken(readGithubUserToken())) !== identity)
      throw new Error('GitHub identity changed');
  }
}
