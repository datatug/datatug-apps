import { PROJECT_SERVER_LIFECYCLE_UNAVAILABLE } from './project-server-identity';
import { TestBed } from '@angular/core/testing';
import { CUSTOM_ELEMENTS_SCHEMA, signal } from '@angular/core';
import { NavigationStart, Router } from '@angular/router';
import { SneatAuthStateService } from '@sneat/auth-core';
import { ModalController } from '@ionic/angular';
import { BehaviorSubject, Subject, of, throwError } from 'rxjs';
import { ProjectQueryApiService } from '../../services/project/project-query-api.service';
import { ProjectLifecycleDialogComponent } from './project-lifecycle-dialog.component';
import {
  ProjectLifecycleAck,
  ProjectLifecycleReview,
  ProjectUsageItem,
} from './project-lifecycle-contract';

const object = { kind: 'board', id: 'overview' };
function review(
  incoming: readonly ProjectUsageItem[] = [],
  complete = true,
): ProjectLifecycleReview {
  return {
    revision: 'r1',
    complete,
    target: { ref: object, title: 'Overview', archived: false },
    incoming,
    canArchive: true,
    canDelete: true,
    canRestore: false,
  };
}

describe('single-item project lifecycle review', () => {
  let component: ProjectLifecycleDialogComponent;
  let events: Subject<NavigationStart>;
  let auth: BehaviorSubject<{ user?: { uid: string } }>;
  let reads: Subject<ProjectLifecycleReview>;
  let writes: Subject<ProjectLifecycleAck>;
  const api = { lifecycleReview: vi.fn(), lifecycleChange: vi.fn() };
  const dismiss = vi.fn();
  beforeEach(() => {
    events = new Subject();
    auth = new BehaviorSubject<{ user?: { uid: string } }>({
      user: { uid: 'actor-a' },
    });
    reads = new Subject();
    writes = new Subject();
    api.lifecycleReview.mockReset().mockReturnValue(reads);
    api.lifecycleChange.mockReset().mockReturnValue(writes);
    dismiss.mockReset().mockResolvedValue(true);
    TestBed.configureTestingModule({
      providers: [
        { provide: Router, useValue: { events } },
        { provide: SneatAuthStateService, useValue: { authState: auth } },
        { provide: ModalController, useValue: { dismiss } },
        { provide: ProjectQueryApiService, useValue: api },
      ],
    });
    component = TestBed.runInInjectionContext(
      () => new ProjectLifecycleDialogComponent(),
    );
    component.projectRef = { storeId: 'local', projectId: 'p' };
    component.object = object;
    component.title = 'Overview';
    component.ngOnInit();
  });
  afterEach(() => component.ngOnDestroy());
  async function loaded(value: ProjectLifecycleReview): Promise<void> {
    reads.next(value);
    reads.complete();
    await Promise.resolve();
    await Promise.resolve();
  }
  it.each([
    ['active', false, false, true],
    ['archived', true, false, true],
    ['historical', false, true, true],
  ] as const)(
    '%s incoming references obey archive/delete protection',
    async (_label, archived, historical, archive) => {
      await loaded(
        review([
          {
            ref: { kind: historical ? 'run' : 'query', id: 'source' },
            archived,
            historical,
          },
        ]),
      );
      expect(component.canArchive()).toBe(archive);
      expect(component.canDelete()).toBe(false);
    },
  );
  it('blocks both actions for incomplete usage even if capability flags say yes', async () => {
    await loaded(review([], false));
    expect(component.canArchive()).toBe(false);
    expect(component.canDelete()).toBe(false);
    component.confirming.set('delete');
    await component.apply();
    expect(api.lifecycleChange).not.toHaveBeenCalled();
  });
  it('allows provider-verified visibility changes with incomplete references, keeping delete disabled', async () => {
    await loaded({ ...review([], false), archiveSupported: true });
    expect(component.canArchive()).toBe(true);
    expect(component.canDelete()).toBe(false);
  });
  it('restores provider-verified archived items without requiring a reference inventory', async () => {
    const value = review([], false);
    await loaded({
      ...value,
      archiveSupported: true,
      target: { ...value.target, archived: true },
      canArchive: false,
      canRestore: true,
    });
    expect(component.canRestore()).toBe(true);
    expect(component.canDelete()).toBe(false);
  });
  it('checks the caller authority fence synchronously before sending a write', async () => {
    const current = signal(true);
    component.scopeCurrent = current;
    await loaded(review());
    component.confirming.set('archive');
    current.set(false);
    await component.apply();
    expect(api.lifecycleChange).not.toHaveBeenCalled();
    expect(dismiss).toHaveBeenCalledWith(
      undefined,
      'scope-changed',
      'project-lifecycle-dialog',
    );
  });
  it('keeps legacy server UI keys unavailable without a guessed canonical lifecycle request', async () => {
    api.lifecycleReview.mockClear();
    api.lifecycleChange.mockClear();
    const server = TestBed.runInInjectionContext(
      () => new ProjectLifecycleDialogComponent(),
    );
    server.projectRef = component.projectRef;
    server.object = { kind: 'server', id: 'sqlserver/db1///data/native.db' };
    server.unavailableReason = PROJECT_SERVER_LIFECYCLE_UNAVAILABLE;
    server.ngOnInit();
    await server.load();
    server.review.set({
      ...review(),
      target: { ref: server.object, archived: true },
      canArchive: true,
      canRestore: true,
      canDelete: true,
    });
    for (const action of ['archive', 'restore', 'delete'] as const) {
      server.confirming.set(action);
      await server.apply();
    }
    expect(api.lifecycleReview).not.toHaveBeenCalled();
    expect(api.lifecycleChange).not.toHaveBeenCalled();
    expect(server.canArchive()).toBe(false);
    expect(server.canRestore()).toBe(false);
    expect(server.canDelete()).toBe(false);
    server.ngOnDestroy();
  });
  it('keeps unsupported external coordinator lifecycle unavailable without an API call', () => {
    api.lifecycleReview.mockClear();
    const external = TestBed.runInInjectionContext(
      () => new ProjectLifecycleDialogComponent(),
    );
    external.projectRef = component.projectRef;
    external.object = { kind: 'watch', id: 'namespace/prod/watch' };
    external.unavailableReason = 'Coordinator identity cannot be verified.';
    external.ngOnInit();
    expect(api.lifecycleReview).not.toHaveBeenCalled();
    expect(external.canArchive()).toBe(false);
    expect(external.canDelete()).toBe(false);
    external.ngOnDestroy();
  });
  it('keeps an unavailable Incident handoff readonly even if every action is invoked directly', async () => {
    api.lifecycleReview.mockClear();
    const incident = TestBed.runInInjectionContext(
      () => new ProjectLifecycleDialogComponent(),
    );
    incident.projectRef = {
      storeId: 'firestore',
      spaceID: 'space',
      projectId: 'project',
    };
    incident.object = { kind: 'incident', id: 'owned-store/INC-1' };
    incident.unavailableReason =
      'The owning Incident store and retained usage are unverified.';
    incident.ngOnInit();
    incident.review.set({
      ...review(),
      target: { ref: incident.object, archived: true },
      canArchive: true,
      canDelete: true,
      canRestore: true,
    });
    for (const action of ['archive', 'delete', 'restore'] as const) {
      incident.confirming.set(action);
      await incident.apply();
    }
    expect(incident.canArchive()).toBe(false);
    expect(incident.canDelete()).toBe(false);
    expect(incident.canRestore()).toBe(false);
    expect(api.lifecycleReview).not.toHaveBeenCalled();
    expect(api.lifecycleChange).not.toHaveBeenCalled();
    incident.ngOnDestroy();
  });
  it('binds one transition to its reviewed revision and operation receipt', async () => {
    await loaded(review());
    component.confirming.set('archive');
    const applying = component.apply();
    await component.apply();
    expect(api.lifecycleChange).toHaveBeenCalledTimes(1);
    const [ref, write] = api.lifecycleChange.mock.calls[0];
    expect(ref).toEqual(component.projectRef);
    expect(write).toEqual({
      operationId: expect.any(String),
      expectedRevision: 'r1',
      change: { object, action: 'archive' },
    });
    expect(write).not.toHaveProperty('changes');
    writes.next({
      operationId: write.operationId,
      revision: 'r2',
      change: write.change,
    });
    writes.complete();
    await applying;
    expect(dismiss).toHaveBeenCalledWith(
      { refresh: true, action: 'archive' },
      'changed',
      'project-lifecycle-dialog',
    );
  });
  it('honors provider permission flags and restores only archived items', async () => {
    await loaded({
      ...review(),
      target: { ref: object, archived: true },
      canRestore: true,
      canDelete: false,
    });
    expect(component.canArchive()).toBe(false);
    expect(component.canDelete()).toBe(false);
    expect(component.canRestore()).toBe(true);
  });
  it('keeps hidden source identity out of reference groups', async () => {
    await loaded(review([{ restricted: true, archived: false }]));
    expect(component.groups()).toEqual([
      {
        kind: 'Other retained references',
        items: [{ restricted: true, archived: false }],
      },
    ]);
    expect(component.canArchive()).toBe(true);
    expect(component.canDelete()).toBe(false);
  });
  it('allows archive for redacted completed history without disclosing its identity', async () => {
    await loaded(
      review([{ restricted: true, archived: false, historical: true }]),
    );
    expect(component.canArchive()).toBe(true);
    expect(component.canDelete()).toBe(false);
    expect(component.groups()[0].items[0].ref).toBeUndefined();
  });
  it.each([
    'wrong operation',
    'wrong target',
    'wrong action',
    'malformed revision',
  ] as const)('does not confirm a receipt with %s', async (failure) => {
    await loaded(review());
    component.confirming.set('archive');
    const applying = component.apply();
    const write = api.lifecycleChange.mock.calls[0][1];
    const ack = {
      operationId: write.operationId,
      revision: 'r2',
      change: { ...write.change },
    };
    if (failure === 'wrong operation') ack.operationId = 'other';
    if (failure === 'wrong target')
      ack.change.object = { ...object, id: 'other' };
    if (failure === 'wrong action') ack.change.action = 'delete';
    if (failure === 'malformed revision')
      Object.assign(ack, { revision: { value: 'r2' } });
    writes.next(ack);
    writes.complete();
    await applying;
    expect(component.uncertain()).toBe(true);
    expect(dismiss).not.toHaveBeenCalledWith(
      expect.anything(),
      'changed',
      expect.anything(),
    );
  });
  it('fails closed when the endpoint is absent and allows a fresh read retry', async () => {
    reads.error({ status: 404 });
    await Promise.resolve();
    await Promise.resolve();
    expect(component.error()).toContain('not available for this connection');
    expect(component.canArchive()).toBe(false);
    expect(component.canDelete()).toBe(false);
    api.lifecycleReview.mockReturnValue(of(review()));
    await component.load();
    expect(component.canArchive()).toBe(true);
  });
  it('rejects a response for another target', async () => {
    await loaded({
      ...review(),
      target: { ref: { ...object, id: 'other' }, archived: false },
    });
    expect(component.review()).toBeUndefined();
    expect(component.canDelete()).toBe(false);
  });
  it.each(['navigation', 'actor'] as const)(
    'discards pending review after %s changes',
    async (scope) => {
      if (scope === 'navigation') events.next(new NavigationStart(1, '/other'));
      else auth.next({ user: { uid: 'actor-b' } });
      await loaded(review());
      expect(component.review()).toBeUndefined();
      expect(component.canDelete()).toBe(false);
      expect(dismiss).toHaveBeenCalledWith(
        undefined,
        'scope-changed',
        'project-lifecycle-dialog',
      );
    },
  );
  it('never automatically retries an unconfirmed write', async () => {
    await loaded(review());
    api.lifecycleChange.mockReturnValue(throwError(() => ({ status: 503 })));
    component.confirming.set('delete');
    await component.apply();
    expect(component.uncertain()).toBe(true);
    expect(component.error()).toContain('could not be confirmed');
    component.confirming.set('delete');
    await component.apply();
    await component.load();
    expect(api.lifecycleChange).toHaveBeenCalledTimes(1);
    expect(api.lifecycleReview).toHaveBeenCalledTimes(1);
    await component.close();
    expect(dismiss).toHaveBeenLastCalledWith(
      { refresh: true },
      'close',
      'project-lifecycle-dialog',
    );
  });
  it('discards a late write receipt after navigation', async () => {
    await loaded(review());
    component.confirming.set('archive');
    const applying = component.apply();
    const write = api.lifecycleChange.mock.calls[0][1];
    events.next(new NavigationStart(1, '/other'));
    writes.next({
      operationId: write.operationId,
      revision: 'r2',
      change: write.change,
    });
    writes.complete();
    await applying;
    expect(dismiss).not.toHaveBeenCalledWith(
      expect.anything(),
      'changed',
      expect.anything(),
    );
  });
});

describe('selected lifecycle identity in the real dialog', () => {
  it.each(['sqlserver/alpha', 'sqlserver/beta'])(
    'shows exact selected %s beside the duplicate host title and confirmation',
    async (id) => {
      const reads = new Subject<ProjectLifecycleReview>();
      TestBed.configureTestingModule({
        providers: [
          { provide: Router, useValue: { events: new Subject() } },
          {
            provide: SneatAuthStateService,
            useValue: {
              authState: new BehaviorSubject({ user: { uid: 'actor-a' } }),
            },
          },
          { provide: ModalController, useValue: { dismiss: vi.fn() } },
          {
            provide: ProjectQueryApiService,
            useValue: {
              lifecycleReview: () => reads,
              lifecycleChange: vi.fn(),
            },
          },
        ],
      });
      TestBed.overrideComponent(ProjectLifecycleDialogComponent, {
        set: { imports: [], schemas: [CUSTOM_ELEMENTS_SCHEMA] },
      });
      const fixture = TestBed.createComponent(ProjectLifecycleDialogComponent);
      const component = fixture.componentInstance;
      const selected = { kind: 'server', id };
      component.object = selected;
      component.title = 'same-host';
      component.projectRef = { storeId: 'local', projectId: 'p' };
      fixture.detectChanges();
      reads.next({
        ...review(),
        target: { ref: selected, title: 'same-host', archived: false },
      });
      reads.complete();
      await fixture.whenStable();
      expect(fixture.nativeElement.querySelector('h2').textContent).toBe(
        'same-host',
      );
      expect(
        fixture.nativeElement.querySelector('[data-testid="selected-item-id"]')
          .textContent,
      ).toContain(id);
      const button = (text: string) => {
        const found = Array.from(
          fixture.nativeElement.querySelectorAll(
            'ion-button',
          ) as NodeListOf<HTMLElement>,
        ).find((b) => b.textContent?.trim() === text);
        if (!found) throw new Error('Expected lifecycle action is missing');
        return found;
      };
      for (const action of ['Archive', 'Delete']) {
        button(action).click();
        await fixture.whenStable();
        const confirmation = fixture.nativeElement.querySelector(
          '.summary [role="alert"]',
        );
        expect(confirmation.textContent).toContain('same-host');
        expect(confirmation.textContent).toContain(id);
        expect(confirmation.textContent).not.toContain(
          id.endsWith('alpha') ? 'sqlserver/beta' : 'sqlserver/alpha',
        );
        button('Cancel').click();
        await fixture.whenStable();
      }
      fixture.destroy();
    },
  );
});
