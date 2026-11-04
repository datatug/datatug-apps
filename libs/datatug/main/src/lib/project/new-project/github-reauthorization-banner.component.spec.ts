import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { SneatAuthStateService } from '@sneat/auth-core';
import { BehaviorSubject, of, Subject } from 'rxjs';
import { IProjectRef } from '../../core/project-context';
import { readProjectApiQuery } from '../../nav/project-api-routing';
import { GithubConnectionService } from '../../services/repo/github/github-connection.service';
import { ProjectQueryApiService } from '../../services/project/project-query-api.service';
import {
  GITHUB_RECONNECT_SESSION_KEY,
  GitHubReauthorizationBannerComponent,
  readPendingGithubReconnect,
  safeGitHubReconnectReturnUrl,
} from './github-reauthorization-banner.component';
import { sha256Hex } from './sha256-hex';

describe('GitHub reauthorization handoff', () => {
  afterEach(() => sessionStorage.removeItem(GITHUB_RECONNECT_SESSION_KEY));

  it('keeps the same internal project route and selected branch, while removing other query state', () => {
    expect(
      safeGitHubReconnectReturnUrl(
        '/projects/repo?branch=work&code=secret&state=secret',
      ),
    ).toBe('/projects/repo?branch=work');
    const returnUrl = safeGitHubReconnectReturnUrl(
      '/projects/repo?projectApi=cloud&branch=work&code=secret&state=secret',
    );
    expect(returnUrl).toBe('/projects/repo?projectApi=cloud&branch=work');
    expect(
      readProjectApiQuery(
        new URL(returnUrl, 'https://datatug.local').searchParams,
      ),
    ).toEqual({
      projectApi: 'cloud',
      branch: 'work',
    });
    expect(
      safeGitHubReconnectReturnUrl(
        '/projects/repo?projectApi=local&branch=work',
      ),
    ).toBe('/');
  });

  it('rejects external and callback routes while accepting only the explicit GitHub setup return route', () => {
    expect(safeGitHubReconnectReturnUrl('//attacker.example/path')).toBe('/');
    expect(safeGitHubReconnectReturnUrl('https://attacker.example/path')).toBe(
      '/',
    );
    expect(safeGitHubReconnectReturnUrl('/github/callback?code=secret')).toBe(
      '/',
    );
    expect(safeGitHubReconnectReturnUrl('/new-project?store=github')).toBe(
      '/new-project?store=github',
    );
    expect(
      safeGitHubReconnectReturnUrl(
        '/new-project?store=github&returnUrl=https://evil.example',
      ),
    ).toBe('/');
  });

  it('accepts only the stored OAuth state hash and a valid operation envelope', async () => {
    sessionStorage.setItem(
      GITHUB_RECONNECT_SESSION_KEY,
      JSON.stringify({
        operationID: '11111111-1111-4111-8111-111111111111',
        firebaseUID: 'firebase-actor',
        oauthStateHash: await sha256Hex('state-expected'),
        returnUrl: '/projects/repo?branch=work',
        requiredScopes: ['repo'],
      }),
    );
    expect(
      readPendingGithubReconnect(await sha256Hex('different-state')),
    ).toBeUndefined();
    expect(readPendingGithubReconnect(undefined)).toBeUndefined();
    expect(readPendingGithubReconnect('state-expected')).toBeUndefined();
    expect(
      readPendingGithubReconnect(await sha256Hex('state-expected')),
    ).toMatchObject({
      firebaseUID: 'firebase-actor',
      returnUrl: '/projects/repo?branch=work',
      requiredScopes: ['repo'],
    });
  });

  it('offers reconnect for the matching private project and stores a state-bound internal return before redirecting', async () => {
    TestBed.resetTestingModule();
    const ref: IProjectRef = {
      storeId: 'github.com',
      projectId: 'repo@owner@folder',
      projectApi: 'cloud',
      branch: 'work',
    };
    const authorizationURL =
      'https://github.com/login/oauth/authorize?client_id=client&state=expected-state';
    const reauthorizationRequired = new Subject<{
      ref: IProjectRef;
      requiredScopes: readonly ('repo' | 'workflow')[];
      reason: 'expired' | 'not_connected' | 'scope_required' | 'access_denied';
    }>();
    const authState = new BehaviorSubject({
      status: 'authenticated',
      user: { uid: 'firebase-actor' },
    });
    const startOAuth = vi.fn(() => of({ authorizationURL }));
    const assign = vi
      .spyOn(window.location, 'assign')
      .mockImplementation(() => undefined);
    TestBed.configureTestingModule({
      imports: [GitHubReauthorizationBannerComponent],
      providers: [
        {
          provide: ProjectQueryApiService,
          useValue: { githubReauthorizationRequired: reauthorizationRequired },
        },
        { provide: GithubConnectionService, useValue: { startOAuth } },
        { provide: SneatAuthStateService, useValue: { authState } },
        {
          provide: Router,
          useValue: { url: '/projects/repo?branch=work&code=stale' },
        },
      ],
    });
    const fixture = TestBed.createComponent(
      GitHubReauthorizationBannerComponent,
    );
    fixture.componentRef.setInput('projectRef', ref);
    fixture.componentRef.setInput('returnUrl', '/new-project?store=github');
    fixture.detectChanges();
    reauthorizationRequired.next({
      ref,
      requiredScopes: ['repo', 'workflow'],
      reason: 'expired',
    });
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Reconnect GitHub');

    fixture.componentInstance.reconnect();

    expect(startOAuth).toHaveBeenCalledWith({
      operationID: expect.stringMatching(/^[0-9a-f-]{36}$/i),
      owner: 'owner',
      repository: 'repo',
      requiredScopes: ['repo', 'workflow'],
    });
    await vi.waitFor(() =>
      expect(assign).toHaveBeenCalledWith(authorizationURL),
    );
    const stored =
      sessionStorage.getItem(GITHUB_RECONNECT_SESSION_KEY) ?? 'null';
    expect(stored).not.toContain('expected-state');
    expect(JSON.parse(stored)).toMatchObject({
      firebaseUID: 'firebase-actor',
      oauthStateHash: await sha256Hex('expected-state'),
      returnUrl: '/new-project?store=github',
      requiredScopes: ['repo', 'workflow'],
    });
    assign.mockRestore();
  });
});

describe('GitHub access banner states', () => {
  const ref: IProjectRef = {
    storeId: 'github.com',
    projectId: 'repo@owner@folder',
  };
  const hintKey = `datatug:github:connect-hint-dismissed:${ref.storeId}/${ref.projectId}`;
  afterEach(() => sessionStorage.removeItem(hintKey));

  function create(publicRepository = false) {
    TestBed.resetTestingModule();
    const required = new Subject<{
      ref: IProjectRef;
      requiredScopes: readonly ('repo' | 'workflow')[];
      reason: 'expired' | 'not_connected' | 'scope_required' | 'access_denied';
    }>();
    TestBed.configureTestingModule({
      imports: [GitHubReauthorizationBannerComponent],
      providers: [
        {
          provide: ProjectQueryApiService,
          useValue: { githubReauthorizationRequired: required },
        },
        { provide: GithubConnectionService, useValue: { startOAuth: vi.fn() } },
        {
          provide: SneatAuthStateService,
          useValue: { authState: of({ status: 'notAuthenticated' }) },
        },
        {
          provide: Router,
          useValue: { url: '/project/github.com/owner/repo' },
        },
      ],
    });
    const fixture = TestBed.createComponent(
      GitHubReauthorizationBannerComponent,
    );
    fixture.componentRef.setInput('projectRef', ref);
    fixture.componentRef.setInput('publicRepository', publicRepository);
    fixture.detectChanges();
    const raise = (
      reason: 'expired' | 'not_connected' | 'scope_required' | 'access_denied',
    ) => {
      required.next({ ref, requiredScopes: ['repo'], reason });
      fixture.detectChanges();
    };
    return { fixture, raise, el: fixture.nativeElement as HTMLElement };
  }

  it('keeps the warning card only for an expired grant', () => {
    const { el, raise } = create();
    raise('expired');
    const card = el.querySelector('[data-testid="github-reauthorization"]');
    expect(card?.querySelector('ion-item-divider')?.getAttribute('color')).toBe(
      'warning',
    );
    expect(card?.innerHTML).toContain('GitHub access expired.');
    expect(card?.innerHTML).toContain('Reconnect GitHub');
    expect(el.querySelector('[data-testid="github-connect"]')).toBeNull();
  });

  it('asks a private repository to connect GitHub in a neutral card, without claiming expiry', () => {
    const { el, raise } = create(false);
    raise('not_connected');
    const card = el.querySelector('[data-testid="github-connect"]');
    expect(card?.querySelector('ion-item-divider')?.getAttribute('color')).toBe(
      'light',
    );
    expect(card?.innerHTML).toContain('Connect GitHub');
    expect(card?.innerHTML).toContain('This repository needs GitHub access.');
    expect(card?.innerHTML).not.toContain('expired');
    expect(card?.querySelector('[aria-label="Dismiss"]')).toBeNull();
  });

  it('shows a public repository a dismissible hint and remembers the dismissal for the session', () => {
    const first = create(true);
    first.raise('not_connected');
    const card = first.el.querySelector('[data-testid="github-connect"]');
    expect(card?.innerHTML).toContain(
      'Connect GitHub to edit this project or open private repositories.',
    );
    (card?.querySelector('[aria-label="Dismiss"]') as HTMLElement).click();
    first.fixture.detectChanges();
    expect(first.el.querySelector('[data-testid="github-connect"]')).toBeNull();
    expect(sessionStorage.getItem(hintKey)).toBe('1');

    const again = create(true);
    again.raise('not_connected');
    expect(again.el.querySelector('[data-testid="github-connect"]')).toBeNull();
  });

  it('keeps the hint dismissal working when session storage throws', () => {
    const setItem = vi
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(() => {
        throw new Error('blocked');
      });
    try {
      const { el, fixture, raise } = create(true);
      raise('not_connected');
      (el.querySelector('[aria-label="Dismiss"]') as HTMLElement).click();
      fixture.detectChanges();
      expect(el.querySelector('[data-testid="github-connect"]')).toBeNull();
    } finally {
      setItem.mockRestore();
    }
  });

  it('asks for the missing permission, not a reconnect for expiry, when a scope is required', () => {
    const { el, raise } = create(true);
    raise('scope_required');
    const card = el.querySelector('[data-testid="github-connect"]');
    expect(card?.innerHTML).toContain('GitHub permission needed');
    expect(card?.innerHTML).not.toContain('expired');
    expect(card?.querySelector('[aria-label="Dismiss"]')).toBeNull();
  });

  it('keeps an unclassified request as a connection hint without claiming an access failure', () => {
    const { el, raise } = create(false);
    raise(undefined as never);
    expect(
      el.querySelector('[data-testid="github-reauthorization"]'),
    ).toBeNull();
    expect(
      el.querySelector('[data-testid="github-connect"]')?.innerHTML,
    ).toContain('Connect GitHub');
  });

  it('words a bare refusal as access needed, not expired', () => {
    const { el, raise } = create(true);
    raise('access_denied');
    const card = el.querySelector('[data-testid="github-connect"]');
    expect(card?.getAttribute('data-reason')).toBe('access_denied');
    expect(card?.innerHTML).toContain('GitHub access needed');
    expect(card?.innerHTML).not.toContain('expired');
    // Only a missing connection on a public repository is a dismissible hint.
    expect(card?.querySelector('[aria-label="Dismiss"]')).toBeNull();
  });
});

it('clears an earlier access warning when the signed-in actor changes', () => {
  TestBed.resetTestingModule();
  const ref: IProjectRef = {
    storeId: 'github.com',
    projectId: 'repo@owner@folder',
  };
  const required = new Subject<{
    ref: IProjectRef;
    requiredScopes: readonly ('repo' | 'workflow')[];
    reason: 'access_denied';
  }>();
  const auth = new BehaviorSubject<{
    status: 'authenticated' | 'notAuthenticated';
    user?: { uid: string };
  }>({ status: 'authenticated', user: { uid: 'first' } });
  TestBed.configureTestingModule({
    imports: [GitHubReauthorizationBannerComponent],
    providers: [
      {
        provide: ProjectQueryApiService,
        useValue: { githubReauthorizationRequired: required },
      },
      { provide: GithubConnectionService, useValue: { startOAuth: vi.fn() } },
      { provide: SneatAuthStateService, useValue: { authState: auth } },
      { provide: Router, useValue: { url: '/' } },
    ],
  });
  const fixture = TestBed.createComponent(GitHubReauthorizationBannerComponent);
  fixture.componentRef.setInput('projectRef', ref);
  fixture.detectChanges();
  required.next({ ref, requiredScopes: ['repo'], reason: 'access_denied' });
  fixture.detectChanges();
  expect(
    fixture.nativeElement.querySelector('[data-testid="github-connect"]'),
  ).not.toBeNull();
  auth.next({ status: 'authenticated', user: { uid: 'second' } });
  fixture.detectChanges();
  expect(
    fixture.nativeElement.querySelector('[data-testid="github-connect"]'),
  ).toBeNull();
  required.next({ ref, requiredScopes: ['repo'], reason: 'access_denied' });
  fixture.detectChanges();
  expect(
    fixture.nativeElement.querySelector('[data-testid="github-connect"]'),
  ).not.toBeNull();
  fixture.destroy();
});

it('clears only when the same project operation succeeds', () => {
  TestBed.resetTestingModule();
  const ref: IProjectRef = {
    storeId: 'github.com',
    projectId: 'repo@owner@folder',
  };
  const required = new Subject<{
    ref: IProjectRef;
    requiredScopes: readonly ('repo' | 'workflow')[];
    reason: 'not_connected';
    operation: string;
    requestID: number;
  }>();
  const resolved = new Subject<{
    ref: IProjectRef;
    operation: string;
    requestID: number;
  }>();
  TestBed.configureTestingModule({
    imports: [GitHubReauthorizationBannerComponent],
    providers: [
      {
        provide: ProjectQueryApiService,
        useValue: {
          githubReauthorizationRequired: required,
          githubReauthorizationResolved: resolved,
        },
      },
      { provide: GithubConnectionService, useValue: { startOAuth: vi.fn() } },
      {
        provide: SneatAuthStateService,
        useValue: {
          authState: of({ status: 'authenticated', user: { uid: 'one' } }),
        },
      },
      { provide: Router, useValue: { url: '/' } },
    ],
  });
  const fixture = TestBed.createComponent(GitHubReauthorizationBannerComponent);
  fixture.componentRef.setInput('projectRef', ref);
  fixture.detectChanges();
  required.next({
    ref,
    requiredScopes: ['repo'],
    reason: 'not_connected',
    operation: 'boards?project=one',
    requestID: 2,
  });
  resolved.next({ ref, operation: 'summary?project=one', requestID: 3 });
  resolved.next({ ref, operation: 'boards?project=one', requestID: 1 });
  fixture.detectChanges();
  expect(
    fixture.nativeElement.querySelector('[data-testid="github-connect"]'),
  ).not.toBeNull();
  resolved.next({ ref, operation: 'boards?project=one', requestID: 4 });
  fixture.detectChanges();
  expect(
    fixture.nativeElement.querySelector('[data-testid="github-connect"]'),
  ).toBeNull();
  fixture.destroy();
});

it('unions scopes, resolves concurrent failures independently and fences an earlier project visit', () => {
  TestBed.resetTestingModule();
  const ref: IProjectRef = {
    storeId: 'github.com',
    projectId: 'repo@owner@folder',
  };
  const required = new Subject<
    import('../../services/project/project-query-api.service').GithubReauthorizationRequest
  >();
  const resolved = new Subject<{
    ref: IProjectRef;
    operation: string;
    requestID: number;
  }>();
  const api = {
    githubReauthorizationRequired: required,
    githubReauthorizationResolved: resolved,
    githubRequestSequence: 0,
  };
  TestBed.configureTestingModule({
    imports: [GitHubReauthorizationBannerComponent],
    providers: [
      { provide: ProjectQueryApiService, useValue: api },
      { provide: GithubConnectionService, useValue: { startOAuth: vi.fn() } },
      {
        provide: SneatAuthStateService,
        useValue: {
          authState: of({ status: 'authenticated', user: { uid: 'one' } }),
        },
      },
      { provide: Router, useValue: { url: '/' } },
    ],
  });
  const f = TestBed.createComponent(GitHubReauthorizationBannerComponent);
  f.componentRef.setInput('projectRef', ref);
  f.componentRef.setInput('publicRepository', true);
  f.detectChanges();
  f.componentInstance.dismissHint();
  const fail = (
    operation: string,
    scopes: readonly ('repo' | 'workflow')[],
    reason: 'scope_required' | 'not_connected' = 'scope_required',
  ) => {
    required.next({
      ref,
      operation,
      requiredScopes: scopes,
      reason,
      requestID: ++api.githubRequestSequence,
    });
  };
  fail('setup:create:one', ['repo', 'workflow']);
  fail('summary', ['repo'], 'not_connected');
  expect(f.componentInstance.requiredScopes()).toEqual(['repo', 'workflow']);
  expect(f.componentInstance.hintDismissed()).toBe(false);
  resolved.next({
    ref,
    operation: 'summary',
    requestID: ++api.githubRequestSequence,
  });
  expect(f.componentInstance.required()).toBe(true);
  resolved.next({
    ref,
    operation: 'setup:create:one',
    requestID: ++api.githubRequestSequence,
  });
  expect(f.componentInstance.required()).toBe(false);
  required.next({
    ref,
    operation: 'setup:create:one',
    requiredScopes: ['repo', 'workflow'],
    reason: 'scope_required',
    requestID: 1,
  });
  expect(f.componentInstance.required()).toBe(false);
  fail('summary', ['repo'], 'not_connected');
  fail('setup:create:one', ['repo', 'workflow']);
  expect(f.componentInstance.requiredScopes()).toEqual(['repo', 'workflow']);
  expect(f.componentInstance.hintDismissed()).toBe(false);
  const old = api.githubRequestSequence;
  f.componentRef.setInput('requestFloor', old);
  f.componentRef.setInput('projectRef', {
    ...ref,
    projectId: 'other@owner@folder',
  });
  f.componentRef.setInput('projectRef', ref);
  required.next({
    ref,
    operation: 'summary',
    requiredScopes: ['repo'],
    reason: 'not_connected',
    requestID: old,
  });
  expect(f.componentInstance.required()).toBe(false);
  fail('summary', ['repo']);
  f.detectChanges();
  expect(f.componentInstance.required()).toBe(true);
  resolved.next({ ref, operation: 'summary', requestID: old });
  expect(f.componentInstance.required()).toBe(true);
  f.destroy();
});

describe('retained authorization outcomes across child rendering', () => {
  it('shows a same-visit early denial, rejects a late older failure after success, and scopes setup operations', async () => {
    const { GithubAuthorizationStateService } =
      await import('../../services/project/github-authorization-state.service');
    TestBed.resetTestingModule();
    const state = new GithubAuthorizationStateService();
    const ref = { storeId: 'github.com', projectId: 'repo@owner@folder' };
    const floor = state.captureFloor();
    const first = state.beginRequest(),
      second = state.beginRequest();
    state.record({
      ref,
      operation: 'query',
      requestID: first,
      resolved: false,
      reason: 'expired',
      requiredScopes: ['repo'],
    });
    TestBed.configureTestingModule({
      providers: [
        {
          provide: ProjectQueryApiService,
          useValue: {
            githubAuthorizationState: state.outcomes,
            githubReauthorizationRequired: new Subject(),
            githubReauthorizationResolved: new Subject(),
          },
        },
        { provide: GithubConnectionService, useValue: {} },
        {
          provide: SneatAuthStateService,
          useValue: {
            authState: of({ status: 'authenticated', user: { uid: 'actor' } }),
          },
        },
        { provide: Router, useValue: { url: '/' } },
      ],
    });
    const fixture = TestBed.createComponent(
      GitHubReauthorizationBannerComponent,
    );
    fixture.componentRef.setInput('projectRef', ref);
    fixture.componentRef.setInput('requestFloor', floor);
    await fixture.whenStable();
    expect(fixture.componentInstance.required()).toBe(true);
    state.record({
      ref,
      operation: 'query',
      requestID: second,
      resolved: true,
      reason: 'access_denied',
      requiredScopes: [],
    });
    await fixture.whenStable();
    state.record({
      ref,
      operation: 'query',
      requestID: first,
      resolved: false,
      reason: 'expired',
      requiredScopes: ['repo'],
    });
    await fixture.whenStable();
    expect(fixture.componentInstance.required()).toBe(false);
    state.record({
      ref,
      operation: 'setup:create:old',
      requestID: state.beginRequest(),
      resolved: false,
      reason: 'scope_required',
      requiredScopes: ['repo', 'workflow'],
    });
    await fixture.whenStable();
    expect(fixture.componentInstance.required()).toBe(false);
    fixture.componentRef.setInput('setupOperationID', 'new');
    await fixture.whenStable();
    expect(fixture.componentInstance.required()).toBe(false);
    const setupID = state.beginRequest();
    state.record({
      ref,
      operation: 'setup:status:new',
      requestID: setupID,
      resolved: false,
      reason: 'scope_required',
      requiredScopes: ['repo', 'workflow'],
    });
    await fixture.whenStable();
    expect(fixture.componentInstance.required()).toBe(true);
    fixture.componentRef.setInput('requestFloor', state.captureFloor());
    await fixture.whenStable();
    expect(fixture.componentInstance.required()).toBe(false);
  });
});
