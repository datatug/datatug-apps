// These test-only deep imports deliberately exercise the app-owned credential
// interceptor with the real library form/client, without adding production exports.
/* eslint-disable @nx/enforce-module-boundaries */
import { NewProjectFormComponent } from '../../../../libs/datatug/main/src/lib/project/new-project/new-project-form.component';
import { LocalProjectApiService } from '../../../../libs/datatug/main/src/lib/services/project/local-project-api.service';
import { StoreApiService } from '../../../../libs/datatug/main/src/lib/services/repo/store-api.service';
import { CloudProjectApiService } from '../../../../libs/datatug/main/src/lib/services/project/cloud-project-api.service';
import { ProjectQueryApiService } from '../../../../libs/datatug/main/src/lib/services/project/project-query-api.service';
import { GithubConnectionService } from '../../../../libs/datatug/main/src/lib/services/repo/github/github-connection.service';
import { DatatugNavService } from '../../../../libs/datatug/main/src/lib/services/nav/datatug-nav.service';
/* eslint-enable @nx/enforce-module-boundaries */
import { Component, inject } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, provideRouter } from '@angular/router';
import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
// Match the library form's owning Ionic injection token in this cross-layer test.
// eslint-disable-next-line no-restricted-imports
import { ToastController } from '@ionic/angular';
import { SneatAuthStateService, SneatUserService } from '@sneat/auth-core';
import { ErrorLogger } from '@sneat/core';
import { AgentContextService, DATATUG_AGENT_BASE_URL, DATATUG_AGENT_PROBE_ALLOWED } from '@sneat/datatug-semantic';
import { BehaviorSubject, of } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { explicitAgentOriginOfPath } from './agent-base-url';
import { agentAccessInterceptor } from './agent-access/agent-access.interceptor';
import { AGENT_ACTIVE_ORIGIN, provideAgentLinkCode } from './agent-access/agent-access.service';

const A = 'http-127.0.0.1:8989', B = 'http-127.0.0.1:9000';
const origin = (agent: string) => agent.replace('http-', 'http://');
const route = (agent: string) => `/new-project?store=local&agentStore=${agent}`;
const registry = { canCreate: true, canArchive: true, projects: [] };
const draftKey = 'datatug:new-project:draft';
const info = (agent: string) => ({
  version: '1.0.0', principal: { id: 'owner', roles: ['admin'], groups: [] },
  securityContextId: agent, projects: [],
  capabilities: { protectedQueries: true, opaqueReadOnly: false },
});
@Component({ selector: 'sneat-route-placeholder', template: '' })
class RoutePlaceholderComponent {}

type FormAccess = {
  localAgentChanged(agent: string): void;
  localCreateValid(): boolean;
  loadLocalRegistry(): void;
};

async function setup(url: string, draft?: Record<string, unknown>) {
  if (draft) sessionStorage.setItem(draftKey, JSON.stringify(draft));
  const nav = { goProject: vi.fn() };
  TestBed.configureTestingModule({
    imports: [NewProjectFormComponent],
    providers: [
      provideRouter([
        { path: 'new-project', component: RoutePlaceholderComponent },
        { path: 'elsewhere', component: RoutePlaceholderComponent },
      ]),
      provideHttpClient(withInterceptors([agentAccessInterceptor])),
      provideHttpClientTesting(),
      provideAgentLinkCode(undefined),
      { provide: AGENT_ACTIVE_ORIGIN, useFactory: () => {
        const router = inject(Router);
        return () => {
          const current = new URL(router.url, 'https://datatug.app');
          return explicitAgentOriginOfPath(current.pathname, current.search);
        };
      } },
      { provide: ActivatedRoute, useFactory: () => inject(Router).routerState.root.firstChild },
      { provide: DATATUG_AGENT_BASE_URL, useValue: 'about:blank' },
      { provide: DATATUG_AGENT_PROBE_ALLOWED, useValue: () => false },
      AgentContextService, LocalProjectApiService, StoreApiService,
      { provide: SneatUserService, useValue: { userState: new BehaviorSubject({ status: 'notAuthenticated', record: {} }) } },
      { provide: SneatAuthStateService, useValue: { signInWith: vi.fn() } },
      { provide: CloudProjectApiService, useValue: {} },
      { provide: GithubConnectionService, useValue: {} },
      { provide: ProjectQueryApiService, useValue: { pendingGithubProjectSetups: () => of({ setups: [], truncated: false }) } },
      { provide: DatatugNavService, useValue: nav },
      { provide: ToastController, useValue: { create: () => Promise.resolve({ present: () => Promise.resolve() }) } },
      { provide: ErrorLogger, useValue: { logError: vi.fn(), logErrorHandler: () => vi.fn() } },
    ],
  }).overrideComponent(NewProjectFormComponent, { set: { imports: [], template: '' } });
  const router = TestBed.inject(Router);
  await router.navigateByUrl(url);
  const fixture = TestBed.createComponent(NewProjectFormComponent);
  const form = fixture.componentInstance;
  const access = form as unknown as FormAccess;
  const ctrl = TestBed.inject(HttpTestingController);
  async function settle() {
    fixture.detectChanges();
    await new Promise(resolve => setTimeout(resolve, 0));
    fixture.detectChanges();
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  await settle();
  return { router, fixture, form, access, ctrl, nav, settle };
}

function expectSafe(request: { headers: { get(key: string): string | null }; redirect?: RequestRedirect; credentials?: RequestCredentials; withCredentials: boolean; cache?: RequestCache }, agent: string) {
  expect(request.headers.get('Authorization')).toBe(`Bearer test-session-${agent}`);
  expect(request.redirect).toBe('error');
  expect(request.credentials).toBe('omit');
  expect(request.withCredentials).toBe(false);
  expect(request.cache).toBe('no-store');
}

async function connect(h: Awaited<ReturnType<typeof setup>>, agent: string) {
  const identity = h.ctrl.expectOne(`${origin(agent)}/datatug/agent-info`);
  expectSafe(identity.request, agent);
  identity.flush(info(agent));
  // First registry may have started before the identity arrived; its result is
  // discarded and the current security context gets its own admission read.
  for (const req of h.ctrl.match(`${origin(agent)}/datatug/projects/registry`)) {
    expectSafe(req.request, agent);
    req.flush(registry);
  }
  await h.settle();
  for (const req of h.ctrl.match(`${origin(agent)}/datatug/projects/registry`)) {
    expectSafe(req.request, agent);
    req.flush(registry);
  }
  await h.settle();
}

describe('local new-project uses the current explicit agent through the root HttpClient', () => {
  beforeEach(() => {
    TestBed.resetTestingModule();
    localStorage.clear(); sessionStorage.clear();
    for (const agent of [A, B]) localStorage.setItem(`datatug.agent-session:${origin(agent)}`, `test-session-${agent}`);
  });
  afterEach(() => {
    TestBed.inject(HttpTestingController).verify();
    localStorage.clear(); sessionStorage.clear();
  });

  it('authenticates Store → new-project registry and actual local create, with uncertainty persisted before HTTP', async () => {
    const h = await setup(route(A));
    await connect(h, A);
    h.form.title.set('My project'); h.form.localProjectId.set('my-project');
    expect(h.access.localCreateValid()).toBe(true);
    h.form.create();
    const create = h.ctrl.expectOne(`${origin(A)}/datatug/projects/create_project`);
    expectSafe(create.request, A);
    expect(create.request.body).toEqual({ store: 'local', id: 'my-project', title: 'My project', operationId: expect.any(String) });
    expect(JSON.parse(sessionStorage.getItem(draftKey) ?? '{}')).toMatchObject({
      store: 'local', localStore: A, cloudRetryLocked: true,
      cloudCommandID: create.request.body.operationId,
    });
    create.flush({ id: 'my-project', title: 'My project', archived: false });
    expect(h.nav.goProject.mock.calls[0][0].ref).toEqual({ storeId: A, projectId: 'my-project' });
    expect(sessionStorage.getItem(draftKey)).toBeNull();
  });

  it('starts a fresh operation after a confirmed create when Ionic reuses the same local form', async () => {
    const h = await setup(route(A)); await connect(h, A);
    h.form.title.set('First project'); h.form.localProjectId.set('first-project'); h.form.create();
    const first = h.ctrl.expectOne(`${origin(A)}/datatug/projects/create_project`);
    const completedOperation = first.request.body.operationId;
    first.flush({ id: 'first-project', title: 'First project', archived: false });
    h.form.ionViewWillLeave();
    await h.router.navigateByUrl('/elsewhere');
    await h.router.navigateByUrl(route(A));
    h.form.ionViewWillEnter(); await h.settle();
    for (const request of h.ctrl.match(`${origin(A)}/datatug/projects/registry`)) request.flush(registry);
    await h.settle();
    h.form.title.set('Second project'); h.form.localProjectId.set('second-project');
    expect(h.access.localCreateValid()).toBe(true);
    h.form.create();
    const second = h.ctrl.expectOne(`${origin(A)}/datatug/projects/create_project`);
    expectSafe(second.request, A);
    expect(second.request.body.id).toBe('second-project');
    expect(second.request.body.operationId).not.toBe(completedOperation);
    second.flush({ id: 'second-project', title: 'Second project', archived: false });
    expect(h.nav.goProject).toHaveBeenCalledTimes(2);
  });

  it('records the global Local picker destination before its first identity/registry HTTP, then switches cached A/B credentials', async () => {
    const h = await setup('/new-project?store=cloud');
    h.ctrl.expectNone(req => req.url.includes('/datatug/'));
    h.form.localStore.set(A);
    h.form.storeChanged('local');
    await h.settle();
    expect(new URL(h.router.url, 'https://datatug.app').searchParams.get('agentStore')).toBe(A);
    await connect(h, A);
    const old = h.ctrl.match(`${origin(A)}/datatug/projects/registry`);
    old.forEach(req => req.flush(registry));
    h.access.localAgentChanged(B);
    expect(h.access.localCreateValid()).toBe(false);
    await h.settle();
    expect(new URL(h.router.url, 'https://datatug.app').searchParams.get('agentStore')).toBe(B);
    await connect(h, B);
    h.ctrl.expectNone(req => req.url.startsWith(origin(A)));
    h.form.title.set('At B'); h.form.localProjectId.set('at-b'); h.form.create();
    const create = h.ctrl.expectOne(`${origin(B)}/datatug/projects/create_project`);
    expectSafe(create.request, B);
    create.flush({ id: 'at-b', title: 'At B', archived: false });
  });

  it('retries a refused URL update through the existing registry Retry action before any HTTP', async () => {
    const h = await setup('/new-project?store=cloud');
    const navigation = vi.spyOn(h.router, 'navigateByUrl');
    navigation.mockRejectedValueOnce(new Error('navigation interrupted'));
    h.form.localStore.set(A); h.form.storeChanged('local');
    await h.settle();
    expect(h.router.url).toBe('/new-project?store=cloud');
    expect(h.form.localRegistryError()).toContain('selection could not be saved');
    h.ctrl.expectNone(req => req.url.includes('/datatug/'));
    h.access.loadLocalRegistry();
    await h.settle();
    await connect(h, A);
    expect(h.router.url).toContain(A);
    expect(h.form.localRegistry()?.canCreate).toBe(true);
    navigation.mockRestore();
  });

  it('discards A registry/identity after B is selected and never admits a stale registry', async () => {
    const h = await setup(route(A));
    const identityA = h.ctrl.expectOne(`${origin(A)}/datatug/agent-info`);
    const registryA = h.ctrl.expectOne(`${origin(A)}/datatug/projects/registry`);
    h.access.localAgentChanged(B);
    await h.settle();
    identityA.flush(info(A)); registryA.flush(registry);
    expect(h.form.localRegistry()).toBeUndefined();
    await connect(h, B);
    expect(h.form.localStore()).toBe(B);
  });

  it('does not let queued agent changes pull a leaving/destroyed cached form back from another page', async () => {
    const h = await setup('/new-project?store=cloud');
    h.form.localStore.set(A); h.form.storeChanged('local');
    h.access.localAgentChanged(B);
    h.form.ionViewWillLeave();
    await h.router.navigateByUrl('/elsewhere');
    await h.settle();
    expect(h.router.url).toBe('/elsewhere');
    h.ctrl.expectNone(req => req.url.includes('/datatug/'));
    h.fixture.destroy();
    await Promise.resolve();
    expect(h.router.url).toBe('/elsewhere');
  });

  it('adopts a fresh cached-view entry at B and does not rewrite it to the previous A', async () => {
    const h = await setup(route(A));
    await connect(h, A);
    h.form.ionViewWillLeave();
    await h.router.navigateByUrl(route(B));
    h.form.ionViewWillEnter();
    await h.settle(); await connect(h, B);
    expect(h.form.localStore()).toBe(B);
    expect(h.router.url).toContain(B);
  });

  it.each(['http-127.0.0.1:9000/unrelated', 'not-an-agent', 'http-user:pass@127.0.0.1:9000'])('preserves an invalid cached-view explicit destination without falling back to A: %s', async invalid => {
    const h = await setup(route(A)); await connect(h, A);
    h.form.ionViewWillLeave();
    await h.router.navigateByUrl(`/new-project?store=local&agentStore=${encodeURIComponent(invalid)}`);
    h.form.ionViewWillEnter(); await h.settle();
    expect(h.form.localStore()).toBe(invalid);
    expect(new URL(h.router.url, 'https://datatug.app').searchParams.get('agentStore')).toBe(invalid);
    expect(h.form.localRegistry()).toBeUndefined();
    expect(h.form.localRegistryError()).toContain('valid DataTug CLI agent');
    h.form.title.set('Refused'); h.form.localProjectId.set('refused'); h.form.create();
    expect(h.access.localCreateValid()).toBe(false);
    h.ctrl.expectNone(req => req.url.includes('/datatug/'));
  });

  it('never rebinds a saved uncertain B request to a new explicit A entry', async () => {
    const h = await setup(route(A), {
      store: 'local', localStore: B, localProjectId: 'pending-project', title: 'Pending project',
      cloudCommandID: 'original-operation', cloudRetryLocked: true,
    });
    h.ctrl.expectNone(req => req.url.startsWith(origin(A)));
    expect(h.form.localStore()).toBe(B);
    await connect(h, B);
    h.access.localAgentChanged(A);
    expect(h.form.localStore()).toBe(B);
    h.form.create();
    const retry = h.ctrl.expectOne(`${origin(B)}/datatug/projects/create_project`);
    expect(retry.request.body).toEqual({ store: 'local', id: 'pending-project', title: 'Pending project', operationId: 'original-operation' });
    retry.flush({ id: 'pending-project', title: 'Pending project', archived: false });
  });

  it('lets an explicit A entry override a fresh B draft without reusing B command identity', async () => {
    const h = await setup(route(A), {
      store: 'local', localStore: B, localProjectId: 'fresh-project', title: 'Fresh project',
      cloudCommandID: 'old-unused-operation', cloudRetryLocked: false,
    });
    expect(h.form.localStore()).toBe(A);
    await connect(h, A);
    h.form.create();
    const create = h.ctrl.expectOne(`${origin(A)}/datatug/projects/create_project`);
    expect(create.request.body.operationId).not.toBe('old-unused-operation');
    create.flush({ id: 'fresh-project', title: 'Fresh project', archived: false });
    h.ctrl.expectNone(req => req.url.startsWith(origin(B)));
  });

  it.each(['cloud', 'github'])('does not let a cached local view remain active on an external %s URL even with the same agentStore', async store => {
    const h = await setup(route(A)); await connect(h, A);
    await h.router.navigateByUrl(`/new-project?store=${store}&agentStore=${A}`);
    h.form.title.set('No local request'); h.form.localProjectId.set('refused');
    expect(h.access.localCreateValid()).toBe(false);
    h.form.create();
    h.ctrl.expectNone(req => req.url.endsWith('/projects/create_project'));
  });

  it.each([
    '/new-project?store=local&agentStore=http-127.0.0.1:8989&agentStore=http-127.0.0.1:9000',
    '/new-project?store=local&store=cloud&agentStore=http-127.0.0.1:8989',
  ])('refuses an ambiguous incoming selection before all form HTTP: %s', async url => {
    const h = await setup(url);
    expect(h.form.localRegistry()).toBeUndefined();
    h.ctrl.expectNone(req => req.url.includes('/datatug/'));
  });

  it('never exposes stored loopback tokens to a remote local-agent selection or excluded paths', async () => {
    const h = await setup('/new-project?store=cloud');
    const http = TestBed.inject(HttpClient);
    for (const [url, requestUrl] of [
      ['/new-project?store=cloud&agentStore=' + A, origin(A) + '/datatug/projects/registry'],
      ['/new-project?store=github&agentStore=' + A, origin(A) + '/datatug/projects/registry'],
      ['/new-project?store=local&agentStore=https-example.com', 'https://example.com/datatug/projects/registry'],
      [route(A), origin(A) + '/datatug/session/exchange'],
      [route(A), origin(A) + '/unrelated'],
    ]) {
      await h.router.navigateByUrl(url);
      http.get(requestUrl).subscribe();
      const req = h.ctrl.expectOne(requestUrl);
      expect(req.request.headers.has('Authorization')).toBe(false);
      req.flush({});
    }
  });
});
