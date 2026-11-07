import { parseProjectUrl, tryProjectUrl } from '@datatug/project-address';
import {
  projectApiQuery,
  readProjectApiQuery,
} from '../../nav/project-api-routing';
import type { GithubProjectCopySource } from './github-project-copy-source';
import { Injectable, inject } from '@angular/core';
import { Router } from '@angular/router';
import { ErrorLogger, IErrorLogger } from '@sneat/core';
import type { BusinessGithubContinuation } from './business-github-continuation';

@Injectable()
export class NewProjectService {
  private readonly errorLogger = inject<IErrorLogger>(ErrorLogger);
  private readonly router = inject(Router);

  public navigateToNewProjectPage(
    store?: 'cloud' | 'github' | 'local',
    returnUrl = this.router.url,
    continuation?: BusinessGithubContinuation,
    source?: GithubProjectCopySource,
    demoContinuation?: string,
    agentStore?: string,
  ): void {
    const safeReturnUrl = safeNewProjectReturnUrl(returnUrl);
    void this.router
      .navigate(['/new-project'], {
        queryParams: {
          ...(store ? { store } : {}),
          ...(agentStore ? { agentStore } : {}),
          ...(demoContinuation ? { demoContinuation } : {}),
          ...(source ? { source: JSON.stringify(source) } : {}),
          // These values are request intent only. The creation endpoint still
          // verifies current Business authority for this actor and Space.
          ...(continuation
            ? {
                billingIntent: 'space_business',
                spaceID: continuation.spaceID,
              }
            : {}),
          returnUrl: safeReturnUrl,
        },
      })
      .catch(
        this.errorLogger.logErrorHandler(
          'Failed to navigate to the new project page',
        ),
      );
  }

  public returnFromGithubOAuth(
    result: 'success' | 'denied' | 'actor-changed',
  ): void {
    void this.router
      .navigate(['/new-project'], {
        queryParams: { store: 'github', oauthResult: result },
      })
      .catch(
        this.errorLogger.logErrorHandler(
          'Failed to return from GitHub authorization',
        ),
      );
  }
}

/** Only allow a same-app path to be used as the page's Back/Cancel destination. */
export function safeNewProjectReturnUrl(
  value: string | null | undefined,
): string {
  if (!value || !value.startsWith('/') || value.startsWith('//')) return '/';
  try {
    const url = new URL(value, 'https://datatug.local');
    if (url.origin !== 'https://datatug.local') return '/';
    if (
      url.pathname === '/new-project' ||
      url.pathname.startsWith('/new-project/')
    )
      return '/';
    const project = parseProjectUrl(url.pathname + url.search);
    if (!project.ok && /\/query(?:\/|$)/.test(url.pathname)) return '/';
    if (
      !project.ok ||
      !/^\/(?:sessions\/[^/]+\/)?query(?:\/|$)/.test(project.rest)
    ) {
      // Other destinations never replay OAuth codes or unrelated query state.
      return url.pathname || '/';
    }
    const ids = url.searchParams.getAll('id');
    if (
      ids.length !== 1 ||
      !ids[0] ||
      typeof tryProjectUrl(
        {
          storeId: project.storeId,
          projectId: project.projectId,
          spaceID: project.spaceID,
        },
        ['query', ids[0]],
      ) !== 'string'
    )
      return '/';
    const pathId = project.rest.replace(
      /^\/(?:sessions\/[^/]+\/)?query\/?/,
      '',
    );
    if (
      pathId &&
      pathId.split('/').map(decodeURIComponent).join('/') !== ids[0]
    )
      return '/';
    const params = new URLSearchParams({ id: ids[0] });
    const refs = url.searchParams.getAll('ref');
    if (refs.length > 1 || (refs.length && !project.github)) return '/';
    if (refs.length) params.set('ref', refs[0]);
    const qualifier = readProjectApiQuery(url.searchParams);
    if (url.searchParams.has('branch') && !qualifier.projectApi) return '/';
    if (qualifier.projectApi) {
      // Reuse the transport writer's full project/ref validation; do not guess authority.
      const validated = new URLSearchParams(
        projectApiQuery({
          storeId: project.storeId,
          projectId: project.projectId,
          spaceID: project.spaceID,
          ...qualifier,
        }),
      );
      for (const [key, value] of validated) params.set(key, value);
    }
    const editors = url.searchParams.getAll('editor');
    if (
      editors.length === 1 &&
      (editors[0] === 'text' || editors[0] === 'builder')
    )
      params.set('editor', editors[0]);
    return url.pathname + '?' + params.toString();
  } catch {
    return '/';
  }
}
