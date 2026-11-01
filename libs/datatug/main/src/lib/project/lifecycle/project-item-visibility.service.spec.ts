import { TestBed } from '@angular/core/testing';
import { DEMO_PROJECT_REF } from '@datatug/project-address';
import { SneatAuthStateService } from '@sneat/auth-core';
import { BehaviorSubject, firstValueFrom, of, Subject, throwError } from 'rxjs';
import { ProjectQueryApiService } from '../../services/project/project-query-api.service';
import { ProjectItemVisibilityService } from './project-item-visibility.service';

const ref = {
  storeId: 'github.com',
  projectId: 'repo@owner@project',
  branch: 'main',
};
function harness() {
  const auth = new BehaviorSubject<{ status: string; user?: { uid: string } }>({
    status: 'authenticated',
    user: { uid: 'alice' },
  });
  const catalog = vi.fn(() =>
    of({
      revision: '1',
      complete: false,
      archiveSupported: true,
      items: [{ ref: { kind: 'board', id: 'kept' }, archived: true }],
    }),
  );
  TestBed.configureTestingModule({
    providers: [
      { provide: SneatAuthStateService, useValue: { authState: auth } },
      {
        provide: ProjectQueryApiService,
        useValue: { lifecycleCatalog: catalog },
      },
    ],
  });
  return {
    auth,
    catalog,
    service: TestBed.inject(ProjectItemVisibilityService),
  };
}
describe('source-backed active list visibility', () => {
  it.each([false, true])('keeps the read-only public demo independent of auth and archive APIs (required=%s)', async required => {
    const h = harness();
    const aliases = [
      DEMO_PROJECT_REF,
      { ...DEMO_PROJECT_REF, storeId: 'github' },
      { ...DEMO_PROJECT_REF, projectId: 'DataTug-Demo-Project@DataTug@demo-project-1' },
      { ...DEMO_PROJECT_REF, branch: 'main', projectApi: 'cloud' as const },
    ];
    for (const auth of [
      { status: 'authenticated', user: { uid: 'alice' } },
      { status: 'notAuthenticated' },
    ]) {
      h.auth.next(auth);
      for (const demo of aliases) {
        expect(await firstValueFrom(h.service.archived(demo, { required }))).toEqual(new Set());
        expect(await firstValueFrom(h.service.active(demo, 'board', of([{ id: 'kept' }])))).toEqual([{ id: 'kept' }]);
      }
    }
    expect(h.catalog).not.toHaveBeenCalled();
    expect(h.auth.observers).toHaveLength(0);
  });
  it.each([false, true])('still verifies forks and other project folders with their exact scope (required=%s)', async required => {
    const h = harness();
    const mutableRefs = [
      { ...DEMO_PROJECT_REF, projectId: 'datatug-demo-project@alice@demo-project-1', branch: 'work' },
      { ...DEMO_PROJECT_REF, projectId: 'datatug-demo-project@datatug@another-project', projectApi: 'cloud' as const, branch: 'main' },
      { ...DEMO_PROJECT_REF, projectId: 'my-demo@datatug@demo-project-1', branch: 'main' },
    ];
    for (const mutable of mutableRefs) {
      expect(await firstValueFrom(h.service.archived(mutable, { required }))).toEqual(new Set([JSON.stringify(['board', 'kept'])]));
      expect(h.catalog).toHaveBeenLastCalledWith(mutable, true);
    }
    expect(h.catalog).toHaveBeenCalledTimes(mutableRefs.length);
    h.catalog.mockClear();
    h.auth.next({ status: 'notAuthenticated' });
    for (const mutable of mutableRefs) {
      if (required) await expect(firstValueFrom(h.service.archived(mutable, { required }))).rejects.toThrow('Sign in to verify active project items.');
      else expect(await firstValueFrom(h.service.archived(mutable, { required }))).toEqual(new Set());
    }
    expect(h.catalog).not.toHaveBeenCalled();
  });
  it('projects annotated discovery rows without mutating the complete detail source', () => {
    const h = harness();
    const items = [
      { id: 'archived', archived: true },
      { id: 'active', archived: false },
      { id: 'legacy' },
    ];
    expect(h.service.activeItems(items)).toEqual([items[1], items[2]]);
    expect(items.find((item) => item.id === 'archived')).toBe(items[0]);
    expect(items).toHaveLength(3);
  });
  it('uses fresh archived metadata and preserves source definitions while hiding only the matching kind and ID', async () => {
    const h = harness(),
      items = [{ id: 'kept' }, { id: 'active' }];
    expect(
      await firstValueFrom(h.service.active(ref, 'board', of(items))),
    ).toEqual([{ id: 'active' }]);
    expect(items).toEqual([{ id: 'kept' }, { id: 'active' }]);
    expect(
      await firstValueFrom(h.service.active(ref, 'query', of(items))),
    ).toEqual(items);
    h.catalog.mockReturnValueOnce(
      of({ revision: '2', complete: false, archiveSupported: true, items: [] }),
    );
    expect(
      await firstValueFrom(h.service.active(ref, 'board', of(items))),
    ).toEqual(items);
    expect(h.catalog).toHaveBeenCalledWith(ref, true);
  });
  it('drops an old actor catalog immediately on sign-out', () => {
    const h = harness(),
      late = new Subject<
        ReturnType<typeof h.catalog> extends import('rxjs').Observable<infer T>
          ? T
          : never
      >();
    h.catalog.mockReturnValueOnce(late);
    const values: readonly { id: string }[][] = [];
    const mutable = values as { id: string }[][];
    h.service
      .active(ref, 'board', of([{ id: 'kept' }]))
      .subscribe((value) => mutable.push(value));
    h.auth.next({ status: 'notAuthenticated' });
    late.next({
      revision: '1',
      complete: false,
      archiveSupported: true,
      items: [{ ref: { kind: 'board', id: 'kept' }, archived: true }],
    });
    expect(values).toEqual([[{ id: 'kept' }]]);
  });
  it('does not silently show archived content after an unavailable visibility read', async () => {
    const h = harness();
    h.catalog.mockReturnValueOnce(throwError(() => ({ status: 500 })));
    await expect(
      firstValueFrom(h.service.active(ref, 'board', of([{ id: 'kept' }]))),
    ).rejects.toEqual({ status: 500 });
  });
  it.each([401, 403, 404, 501])(
    'requires a verified archive response for strict discovery on HTTP %s',
    async (status) => {
      const h = harness();
      h.catalog.mockReturnValueOnce(throwError(() => ({ status })));
      await expect(
        firstValueFrom(h.service.archived(ref, { required: true })),
      ).rejects.toEqual({ status });
    },
  );
  it('reads an authenticated local agent archive independently of Cloud sign-in', async () => {
    const h = harness();
    h.auth.next({ status: 'notAuthenticated' });
    const local = { storeId: 'http://localhost:8989', projectId: 'local-demo' };
    expect(
      await firstValueFrom(h.service.archived(local, { required: true })),
    ).toEqual(new Set([JSON.stringify(['board', 'kept'])]));
    expect(h.catalog).toHaveBeenCalledWith(local, true);
  });
});
