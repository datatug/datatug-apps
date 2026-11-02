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
    // Return destinations should not replay OAuth codes or unrelated query state.
    return url.pathname || '/';
  } catch {
    return '/';
  }
}
