import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { SneatAuthStateService } from '@sneat/auth-core';
import { AgentContextService } from '@sneat/datatug-semantic';
import { ActionSheetController } from '@ionic/angular';
import { BehaviorSubject, of, Subject, throwError } from 'rxjs';
import { LocalProjectApiService } from '../services/project/local-project-api.service';
import { LocalProjectActionsComponent } from './local-project-actions.component';

async function harness(archived = false) {
  const actor = new BehaviorSubject({ user: { uid: 'owner' } });
  const security = signal('session-a');
  let currentArchived = archived;
  const api = {
    registry: vi.fn(() =>
      of({
        canArchive: true,
        projects: [
          {
            id: 'local-project',
            title: 'Local project',
            archived: currentArchived,
          },
        ],
      }),
    ),
    archive: vi.fn(
      (_store: string, _project: string, next: boolean, _operation: string) => {
        void [_store, _project, _operation];
        currentArchived = next;
        return of({ id: 'local-project', archived: next });
      },
    ),
  };
  let buttons: { text: string; handler?: () => void }[] = [];
  const present = vi.fn(async () => undefined);
  TestBed.configureTestingModule({
    imports: [LocalProjectActionsComponent],
    providers: [
      { provide: SneatAuthStateService, useValue: { authState: actor } },
      {
        provide: AgentContextService,
        useValue: { contextFor: () => ({ securityContextId: security }) },
      },
      { provide: LocalProjectApiService, useValue: api },
      {
        provide: ActionSheetController,
        useValue: {
          create: vi.fn(async (options: { buttons: typeof buttons }) => {
            buttons = options.buttons;
            return { present };
          }),
        },
      },
    ],
  });
  const fixture = TestBed.createComponent(LocalProjectActionsComponent);
  fixture.componentRef.setInput('projectRef', {
    storeId: 'http-localhost:8989',
    projectId: 'local-project',
  });
  fixture.detectChanges();
  await fixture.whenStable();
  return {
    fixture,
    component: fixture.componentInstance,
    api,
    actor,
    security,
    present,
    press: () => buttons[0].handler?.(),
  };
}
describe('local project Archive and Restore', () => {
  it.each([false, true])(
    'sets archived=%s to its inverse, preserving the known local project identity',
    async (archived) => {
      const h = await harness(archived);
      await h.component.open();
      h.press();
      expect(h.api.archive).toHaveBeenCalledWith(
        'http-localhost:8989',
        'local-project',
        !archived,
        expect.any(String),
      );
      expect(h.component.archived()).toBe(!archived);
    },
  );
  it('shows current registry state after replaying an old archive acknowledgement', async () => {
    const h = await harness(false);
    // Another tab restored this project after the original archive completed.
    h.api.archive.mockReturnValueOnce(
      of({ id: 'local-project', archived: true }),
    );
    await h.component.open();
    h.press();
    expect(h.api.registry).toHaveBeenCalledTimes(2);
    expect(h.component.archived()).toBe(false);
    expect(h.component.busy()).toBe(false);
  });
  it('retries an uncertain result with the same operation', async () => {
    const h = await harness();
    h.api.archive.mockReturnValueOnce(
      throwError(() => new Error('lost response')),
    );
    await h.component.open();
    h.press();
    await h.component.open();
    h.press();
    expect(h.api.archive.mock.calls[1]).toEqual(h.api.archive.mock.calls[0]);
  });
  it('refuses a stale action synchronously when the local security context changes', async () => {
    const h = await harness();
    await h.component.open();
    h.security.set('session-b');
    h.press();
    expect(h.api.archive).not.toHaveBeenCalled();
  });
  it('drops late archive results after changing accounts', async () => {
    const h = await harness();
    const result = new Subject<{ id: string; archived: boolean }>();
    h.api.archive.mockReturnValueOnce(result);
    await h.component.open();
    h.press();
    h.actor.next({ user: { uid: 'other' } });
    result.next({ id: 'local-project', archived: true });
    expect(h.api.registry).toHaveBeenCalledTimes(1);
    expect(h.component.archived()).toBe(false);
  });
});

it.each([{ projectApi: 'local' as const, branch: 'main' }, { branch: 'main' }])(
  'archives and restores the registered project from a qualified local page: %j',
  async (qualifiers) => {
    const h = await harness();
    h.fixture.componentRef.setInput('projectRef', {
      storeId: 'http-localhost:8989',
      projectId: 'local-project',
      ...qualifiers,
    });
    await h.fixture.whenStable();
    await h.component.open();
    h.press();
    expect(h.api.archive).toHaveBeenLastCalledWith(
      'http-localhost:8989',
      'local-project',
      true,
      expect.any(String),
    );
    await h.component.open();
    h.press();
    expect(h.api.archive).toHaveBeenLastCalledWith(
      'http-localhost:8989',
      'local-project',
      false,
      expect.any(String),
    );
  },
);
it('does not reinterpret a cloud-qualified agent as a local registered project', async () => {
  const h = await harness();
  h.fixture.componentRef.setInput('projectRef', {
    storeId: 'http-localhost:8989',
    projectId: 'local-project',
    projectApi: 'cloud',
    branch: 'main',
  });
  await h.fixture.whenStable();
  await h.component.open();
  expect(h.present).not.toHaveBeenCalled();
  expect(h.api.archive).not.toHaveBeenCalled();
});
