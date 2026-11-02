import type { IProjectRef } from '../core/project-context';
import type { IProjectContext } from '../nav/nav-models';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { BehaviorSubject, of } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentContextService } from '@sneat/datatug-semantic';
import { SneatAuthStateService } from '@sneat/auth-core';
import { DatatugNavContextService } from '../services/nav/datatug-nav-context.service';
import { GraphActionsComponent } from './graph-actions.component';
import { ProjectGraphService } from './project-graph.service';
import { parseDataGraph } from './data-graph';
import fixture from './contract.fixture.json';
const ref = { storeId: 'github.com', projectId: 'data@acme@project' };
async function harness(
  project: () => Promise<unknown>,
  projectRef: IProjectRef = ref,
  address?: { org: string; repo: string },
) {
  const auth = new BehaviorSubject({
      status: 'authenticated',
      user: { uid: 'user' },
    }),
    navigation = new BehaviorSubject<IProjectContext>({ ref: projectRef }),
    security = signal('agent-scope-one');
  TestBed.configureTestingModule({
    imports: [GraphActionsComponent],
    providers: [
      {
        provide: ProjectGraphService,
        useValue: { project, address: () => address },
      },
      { provide: SneatAuthStateService, useValue: { authState: auth } },
      {
        provide: DatatugNavContextService,
        useValue: { currentProject: navigation, currentEnv: of(undefined) },
      },
      {
        provide: AgentContextService,
        useValue: { contextFor: () => ({ securityContextId: security }) },
      },
    ],
  });
  const fx = TestBed.createComponent(GraphActionsComponent);
  fx.componentRef.setInput('projectRef', projectRef);
  await fx.whenStable();
  return { fx, auth, navigation, security };
}
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  TestBed.resetTestingModule();
});
describe('graph launch lifecycle', () => {
  it('leaves the launch button to the page when launcher is false', async () => {
    const { fx } = await harness(() => Promise.resolve(undefined));
    expect(fx.nativeElement.querySelector('ion-button')).not.toBeNull();
    fx.componentRef.setInput('launcher', false);
    fx.detectChanges();
    expect(fx.nativeElement.querySelector('ion-button')).toBeNull();
  });

  it('retains a downloadable snapshot when the browser blocks the popup', async () => {
    const { fx } = await harness(async () => parseDataGraph(fixture));
    vi.spyOn(window, 'open').mockReturnValue(null);
    await fx.componentInstance.open();
    await fx.whenStable();
    expect(fx.nativeElement.textContent).toContain('Download graph snapshot');
    expect(fx.nativeElement.textContent).toContain('Could not open');
  });
  it('does not release a delayed graph after a viewer change', async () => {
    let release: (v: unknown) => void = () => undefined;
    const { fx, auth } = await harness(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const popup = {
      document: { body: { textContent: '' } },
      closed: false,
      close: vi.fn(),
    };
    vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window);
    const pending = fx.componentInstance.open();
    auth.next({ status: 'authenticated', user: { uid: 'another-user' } });
    fx.componentRef.setInput('projectRef', {
      ...ref,
      projectId: 'other@acme@project',
    });
    release(parseDataGraph(fixture));
    await pending;
    await fx.whenStable();
    expect(fx.componentInstance.graph()).toBeUndefined();
    expect(fx.componentInstance.error()).toContain('context changed');
    expect(
      fx.nativeElement.querySelector(
        'a[href="https://codegrapher.dev/datatug"]',
      ),
    ).not.toBeNull();
    expect(fx.nativeElement.textContent).not.toContain(
      'Download graph snapshot',
    );
  });
});

it('rejects cached storage after agent authorization rotates even when account and project remain readable', async () => {
  const { fx, security } = await harness(async () => parseDataGraph(fixture), {
    storeId: 'localhost:8989',
    projectId: 'private',
  });
  const storage = {
    metadataToken: {},
    source: 'db',
    environment: 'dev',
    catalog: 'main',
    name: 'DB',
    tables: [],
    tableHref: () => '',
  };
  fx.componentRef.setInput('storage', storage);
  await fx.whenStable();
  security.set('agent-scope-reduced');
  // A caller recreating its wrapper has not loaded fresh metadata.
  fx.componentRef.setInput('storage', { ...storage });
  await fx.whenStable();
  const popup = vi.spyOn(window, 'open').mockReturnValue(null);
  await fx.componentInstance.open();
  expect(popup).not.toHaveBeenCalled();
  expect(fx.componentInstance.error()).toContain('Reload this database');
});

it.each([true, false])(
  'offers repository publication only after public status is verified (private=%s)',
  async (isPrivate) => {
    const fetcher = vi.fn(async () => ({
      ok: true,
      json: async () => ({ private: isPrivate }),
    }));
    vi.stubGlobal('fetch', fetcher);
    const { fx } = await harness(async () => parseDataGraph(fixture), ref, {
      org: 'acme',
      repo: 'data',
    });
    vi.spyOn(window, 'open').mockReturnValue(null);
    expect(fx.componentInstance.canPublish()).toBe(false);
    await fx.componentInstance.open();
    await fx.whenStable();
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalled());
    await fx.whenStable();
    expect(fx.componentInstance.canPublish()).toBe(!isPrivate);
    expect(
      fx.nativeElement.textContent.includes('Save snapshot to repository'),
    ).toBe(!isPrivate);
    expect(fetcher).toHaveBeenCalledWith(
      'https://api.github.com/repos/acme/data',
      expect.objectContaining({ credentials: 'omit', redirect: 'error' }),
    );
  },
);
it('does not admit a delayed public-status response after account access changes', async () => {
  let release: (value: unknown) => void = () => undefined;
  vi.stubGlobal(
    'fetch',
    vi.fn(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    ),
  );
  const { fx, auth } = await harness(async () => parseDataGraph(fixture), ref, {
    org: 'acme',
    repo: 'data',
  });
  vi.spyOn(window, 'open').mockReturnValue(null);
  await fx.componentInstance.open();
  auth.next({ status: 'authenticated', user: { uid: 'other' } });
  release({ ok: true, json: async () => ({ private: false }) });
  await fx.whenStable();
  expect(fx.componentInstance.canPublish()).toBe(false);
  expect(fx.nativeElement.textContent).not.toContain(
    'Save snapshot to repository',
  );
});

it.each([true, false])(
  'passes Detective context only when the project admits its routes (dedicatedSpace=%s)',
  async (dedicatedSpace) => {
    const project = vi.fn(async () => parseDataGraph(fixture));
    const privateRef = {
      storeId: 'firestore',
      spaceID: 'space',
      projectId: 'project',
    };
    const { fx, navigation } = await harness(project, privateRef);
    navigation.next({
      ref: privateRef,
      summary: {
        id: 'project',
        title: 'Project',
        access: 'protected',
        dedicatedSpace,
      },
    });
    await fx.whenStable();
    vi.spyOn(window, 'open').mockReturnValue(null);
    await fx.componentInstance.open();
    expect(project).toHaveBeenCalledWith(
      privateRef,
      expect.any(AbortSignal),
      dedicatedSpace
        ? undefined
        : expect.objectContaining({ kind: 'cloud', project: 'project' }),
    );
  },
);
