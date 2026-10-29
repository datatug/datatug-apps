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
async function harness(project: () => Promise<unknown>, projectRef = ref) {
  const auth = new BehaviorSubject({
      status: 'authenticated',
      user: { uid: 'user' },
    }),
    navigation = new BehaviorSubject({ ref: projectRef }),
    security = signal('agent-scope-one');
  TestBed.configureTestingModule({
    imports: [GraphActionsComponent],
    providers: [
      {
        provide: ProjectGraphService,
        useValue: { project, address: () => undefined },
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
  TestBed.resetTestingModule();
});
describe('graph launch lifecycle', () => {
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
