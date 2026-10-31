import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { SneatAuthStateService } from '@sneat/auth-core';
import { AgentContextService } from '@sneat/datatug-semantic';
import { BehaviorSubject, of, Subject, throwError } from 'rxjs';
import { DatatugNavContextService } from '../../services/nav/datatug-nav-context.service';
import { ProjectQueryApiService } from '../../services/project/project-query-api.service';
import { ProjectMutationService } from '../../services/project/project-mutation.service';
import { ProjectLifecycleService } from './project-lifecycle.service';
import { ArchivedItemsPageComponent } from './archived-items-page.component';
import {
  ProjectLifecycleCatalog,
  validLifecycleCatalog,
} from './project-lifecycle-contract';

describe('archived project items', () => {
  const ref = { storeId: 'http-localhost:8989', projectId: 'project-a' };
  const item = {
    ref: { kind: 'query', id: 'customers' },
    title: 'Customers',
    archived: true,
  };
  const catalog: ProjectLifecycleCatalog = {
    revision: 'r1',
    complete: true,
    items: [item],
  };
  let project: BehaviorSubject<{ ref: typeof ref }>;
  let environment: BehaviorSubject<{ id: string }>;
  let actor: BehaviorSubject<{ user: { uid: string } }>;
  let response: Subject<ProjectLifecycleCatalog>;
  const security = signal('session-a');
  const list = vi.fn(),
    manage = vi.fn(),
    fork = vi.fn(),
    isDemo = vi.fn();
  beforeEach(() => {
    project = new BehaviorSubject({ ref });
    environment = new BehaviorSubject({ id: 'prod' });
    actor = new BehaviorSubject({ user: { uid: 'actor-a' } });
    response = new Subject();
    security.set('session-a');
    list.mockReset().mockReturnValue(response);
    manage.mockReset().mockResolvedValue(undefined);
    fork.mockReset().mockResolvedValue(undefined);
    isDemo.mockReset().mockReturnValue(false);
    TestBed.configureTestingModule({
      imports: [ArchivedItemsPageComponent],
      providers: [
        provideRouter([]),
        {
          provide: DatatugNavContextService,
          useValue: { currentProject: project, currentEnv: environment },
        },
        {
          provide: ProjectQueryApiService,
          useValue: { lifecycleCatalog: list },
        },
        { provide: ProjectLifecycleService, useValue: { manage } },
        { provide: ProjectMutationService, useValue: { isDemo, fork } },
        { provide: SneatAuthStateService, useValue: { authState: actor } },
        {
          provide: AgentContextService,
          useValue: { contextFor: () => ({ securityContextId: security }) },
        },
      ],
    });
  });
  async function render() {
    const fixture = TestBed.createComponent(ArchivedItemsPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    return fixture;
  }
  it('renders a delayed catalog without another change detection event', async () => {
    const fixture = await render();
    expect(fixture.nativeElement.textContent).toContain(
      'Loading archived items',
    );
    response.next(catalog);
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('Customers');
    expect(list).toHaveBeenCalledWith(ref, true, { environment: 'prod' });
    expect(fixture.componentInstance.overviewHref()).toContain('/overview');
  });
  it('has distinct unavailable, empty and incomplete states and retry', async () => {
    const fixture = await render();
    response.error(new Error('unsupported'));
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain(
      'Archived items are unavailable',
    );
    list.mockReturnValue(of({ ...catalog, items: [], complete: false }));
    fixture.componentInstance.reload();
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain(
      'No archived items are visible',
    );
    expect(fixture.nativeElement.textContent).toContain(
      'The full reference inventory is unavailable',
    );
  });
  it('filters by title, identity and type without mutating the catalog', async () => {
    const fixture = await render();
    response.next(catalog);
    await fixture.whenStable();
    fixture.componentInstance.filter.set('queries');
    await fixture.whenStable();
    expect(fixture.componentInstance.groups()[0].items).toEqual([item]);
    fixture.componentInstance.filter.set('missing');
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain(
      'No archived items match',
    );
    expect(catalog.items).toEqual([item]);
  });
  it('switches to the active catalog and filters by item kind', async () => {
    const fixture = await render();
    response.next(catalog);
    await fixture.whenStable();
    const active = { ...item, archived: false };
    list.mockReturnValue(
      of({
        ...catalog,
        archiveSupported: true,
        complete: false,
        items: [active],
      }),
    );
    fixture.componentInstance.selectVisibility('active');
    await fixture.whenStable();
    expect(list).toHaveBeenLastCalledWith(ref, false, { environment: 'prod' });
    expect(fixture.componentInstance.groups()[0].items).toEqual([active]);
    fixture.componentInstance.kind.set('board');
    expect(fixture.componentInstance.groups()).toEqual([]);
    fixture.componentInstance.kind.set('query');
    expect(fixture.componentInstance.groups()[0].items).toEqual([active]);
  });
  it('requires a fresh review and refreshes the archive after Restore', async () => {
    const fixture = await render();
    response.next(catalog);
    await fixture.whenStable();
    manage.mockResolvedValue({ refresh: true, action: 'restore' });
    list.mockReturnValue(of({ ...catalog, revision: 'r2', items: [] }));
    await fixture.componentInstance.manage(item);
    await fixture.whenStable();
    expect(manage).toHaveBeenCalledWith(
      ref,
      item.ref,
      'Customers',
      expect.objectContaining({
        environment: 'prod',
        scopeCurrent: expect.any(Function),
      }),
    );
    expect(fixture.nativeElement.textContent).toContain(
      'No archived items are visible',
    );
    expect(list).toHaveBeenCalledTimes(2);
  });
  it('refreshes a cached Ionic page on re-entry without a project or environment change', async () => {
    const fixture = await render();
    response.next({ ...catalog, items: [] });
    await fixture.whenStable();
    list.mockReturnValue(of(catalog));
    fixture.componentInstance.ionViewWillEnter();
    await fixture.whenStable();
    expect(list).toHaveBeenCalledTimes(2);
    expect(fixture.nativeElement.textContent).toContain('Customers');
  });
  it.each(['project', 'environment', 'actor', 'agent session'] as const)(
    'fences late management results when %s changes',
    async (kind) => {
      const fixture = await render();
      response.next(catalog);
      await fixture.whenStable();
      let finish!: (value: { refresh: boolean }) => void;
      manage.mockReturnValue(
        new Promise((resolve) => {
          finish = resolve;
        }),
      );
      const pending = fixture.componentInstance.manage(item);
      const options = manage.mock.calls[0][3];
      list.mockReturnValue(of({ ...catalog, items: [] }));
      if (kind === 'project')
        project.next({ ref: { ...ref, projectId: 'project-b' } });
      if (kind === 'environment') environment.next({ id: 'test' });
      if (kind === 'actor') actor.next({ user: { uid: 'actor-b' } });
      if (kind === 'agent session') security.set('session-b');
      expect(options.scopeCurrent()).toBe(false); // synchronous, before the effect
      await fixture.whenStable();
      const calls = list.mock.calls.length;
      finish({ refresh: true });
      await pending;
      await fixture.whenStable();
      expect(list).toHaveBeenCalledTimes(calls);
      expect(fixture.componentInstance.catalog()?.items).toEqual([]);
    },
  );
  it.each(['project', 'environment', 'actor', 'agent session'] as const)(
    'rejects a stale archived row immediately after %s changes, before effects',
    async (kind) => {
      const fixture = await render();
      response.next(catalog);
      await fixture.whenStable();
      if (kind === 'project')
        project.next({ ref: { ...ref, projectId: 'project-b' } });
      if (kind === 'environment') environment.next({ id: 'test' });
      if (kind === 'actor') actor.next({ user: { uid: 'actor-b' } });
      if (kind === 'agent session') security.set('session-b');
      await fixture.componentInstance.manage(item);
      expect(manage).not.toHaveBeenCalled();
    },
  );
  it('cancels stale catalog subscriptions and hides the previous project immediately on reload', async () => {
    const fixture = await render();
    const next = new Subject<ProjectLifecycleCatalog>();
    list.mockReturnValue(next);
    project.next({ ref: { ...ref, projectId: 'project-b' } });
    await fixture.whenStable();
    expect(response.observed).toBe(false);
    response.next(catalog);
    expect(fixture.componentInstance.catalog()).toBeUndefined();
    next.next({ ...catalog, items: [] });
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).not.toContain('Customers');
  });
  it('keeps a visible Fork action on the read-only demo even when catalog is unsupported', async () => {
    isDemo.mockReturnValue(true);
    list.mockReturnValue(throwError(() => new Error('unsupported')));
    const fixture = await render();
    expect(fixture.nativeElement.textContent).toContain(
      'This demo project is read-only',
    );
    await fixture.componentInstance.fork();
    expect(fork).toHaveBeenCalledWith(ref);
  });
  it('rejects malformed catalogs and never opens management for invented rows', async () => {
    const fixture = await render();
    response.next({ ...catalog, items: [{ ...item, archived: false }] });
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain(
      'project items response could not be verified',
    );
    await fixture.componentInstance.manage(item);
    expect(manage).not.toHaveBeenCalled();
  });
  it('reports management errors without losing the archive and prevents duplicate dialogs', async () => {
    const fixture = await render();
    response.next(catalog);
    await fixture.whenStable();
    let fail!: (error: Error) => void;
    manage.mockReturnValue(
      new Promise((_, reject) => {
        fail = reject;
      }),
    );
    const pending = fixture.componentInstance.manage(item);
    await fixture.componentInstance.manage(item);
    expect(manage).toHaveBeenCalledOnce();
    fail(new Error('failed'));
    await pending;
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain(
      'Item management could not be opened',
    );
    expect(fixture.componentInstance.catalog()).toEqual(catalog);
  });
  it('validates exact archived identities, duplicates and non-definition rows', () => {
    expect(validLifecycleCatalog(catalog, true)).toBe(true);
    for (const items of [
      [item, item],
      [{ ...item, ref: { kind: 'snapshot', id: 'history' } }],
      [{ ...item, ref: { ...item.ref, id: '../q' } }],
      [{ ...item, restricted: true }],
    ]) {
      expect(validLifecycleCatalog({ ...catalog, items }, true)).toBe(false);
    }
  });
});
