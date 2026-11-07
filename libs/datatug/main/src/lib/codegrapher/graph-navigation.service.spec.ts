import { Router } from '@angular/router';
import { BroadcastChannel as NodeBroadcastChannel } from 'node:worker_threads';
import { TestBed } from '@angular/core/testing';
import { SneatAuthStateService } from '@sneat/auth-core';
import { BehaviorSubject } from 'rxjs';
import { webcrypto } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { GraphNavigationService } from './graph-navigation.service';
import { parseDataGraph } from './data-graph';
import fixture from './contract.fixture.json';
afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  TestBed.resetTestingModule();
});
it('keeps local endpoints out of the graph and binds opaque return links to the viewer', async () => {
  vi.stubGlobal('crypto', webcrypto);
  const auth = new BehaviorSubject({
    status: 'authenticated',
    user: { uid: 'owner' },
  });
  TestBed.configureTestingModule({
    providers: [
      { provide: SneatAuthStateService, useValue: { authState: auth } },
    ],
  });
  const service = TestBed.inject(GraphNavigationService),
    original =
      'https://datatug.app/store/localhost%3A8989/project/private/env/dev/db/main';
  const graph = parseDataGraph({
    ...fixture,
    project: { ...fixture.project, href: original },
    nodes: fixture.nodes.map((n) => ({
      ...n,
      id: n.id + '-localhost:8989',
      href: original,
    })),
    edges: [
      {
        ...fixture.edges[0],
        source: 'p-localhost:8989',
        target: 'q-localhost:8989',
      },
    ],
  });
  const sealed = await service.seal(graph, {
    storeId: 'localhost:8989',
    projectId: 'private',
  });
  expect(JSON.stringify(sealed)).not.toContain('localhost');
  const key = new URL(sealed.project.href).pathname.split('/').pop() as string;
  expect(service.resolve(key)).toContain(
    '/store/localhost%3A8989/project/private',
  );
  auth.next({ status: 'authenticated', user: { uid: 'another-user' } });
  expect(service.resolve(key)).toBeUndefined();
});

it('asks the original tab to restore its own browser session without transferring continuation data', async () => {
  vi.stubGlobal('crypto', webcrypto);
  vi.stubGlobal('BroadcastChannel', NodeBroadcastChannel);
  vi.spyOn(window, 'focus').mockImplementation(() => undefined);
  const auth = new BehaviorSubject({
      status: 'authenticated',
      user: { uid: 'owner' },
    }),
    navigateByUrl = vi.fn().mockResolvedValue(true);
  TestBed.configureTestingModule({
    providers: [
      { provide: SneatAuthStateService, useValue: { authState: auth } },
      { provide: Router, useValue: { navigateByUrl } },
    ],
  });
  const owner = TestBed.inject(GraphNavigationService),
    otherTab = TestBed.runInInjectionContext(
      () => new GraphNavigationService(),
    );
  const token =
    'a'.repeat(8) +
    '-' +
    'b'.repeat(4) +
    '-' +
    'c'.repeat(4) +
    '-' +
    'd'.repeat(4) +
    '-' +
    'e'.repeat(12);
  const path =
    'https://datatug.app/project/github.com/owner/repo/folder/-/browser-db/chinook/table/Artist?projectApi=cloud&branch=main&demoContinuation=' +
    token;
  const href = owner.returnHref(path),
    id = href.split('/').pop() as string;
  expect(href).not.toContain(token);
  const sealed = await owner.seal(
    parseDataGraph({
      ...fixture,
      project: {
        ...fixture.project,
        href: 'https://datatug.app/store/localhost%3A8989/project/private',
      },
      nodes: fixture.nodes.map((n) => ({ ...n, href })),
    }),
    { storeId: 'localhost:8989', projectId: 'private' },
  );
  expect(sealed.nodes[0].href).toBe(href);
  expect(otherTab.inOriginalTab(id)).toBe(true);
  expect(await otherTab.openInOriginalTab(id)).toBe(true);
  expect(navigateByUrl).toHaveBeenCalledWith(
    path.replace('https://datatug.app', ''),
  );
  auth.next({ status: 'authenticated', user: { uid: 'other' } });
  expect(await otherTab.openInOriginalTab(id)).toBe(false);
});
