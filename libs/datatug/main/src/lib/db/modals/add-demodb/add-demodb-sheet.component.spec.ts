import { TestBed } from '@angular/core/testing';
import { ModalController } from '@ionic/angular';
import { Subject, of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import {
  CloudProjectApiService,
  type ProjectConnectionCatalog,
} from '../../../services/project/cloud-project-api.service';
import { AddDemoDbSheetComponent } from './add-demodb-sheet.component';

const ref = { storeId: 'firestore', spaceID: 'space-1', projectId: 'proj-1' };

async function setup(
  catalogs: ProjectConnectionCatalog[] = [{ connections: [], revision: '1' }],
) {
  TestBed.resetTestingModule();
  const queue = [...catalogs];
  const connectionCatalog = vi.fn(() =>
    of(
      queue.length > 1 ? (queue.shift() as ProjectConnectionCatalog) : queue[0],
    ),
  );
  const saveDemoConnection = vi.fn((...args: unknown[]) => {
    void args;
    return of({});
  });
  const dismiss = vi.fn(() => Promise.resolve(true));
  await TestBed.configureTestingModule({
    imports: [AddDemoDbSheetComponent],
    providers: [
      {
        provide: CloudProjectApiService,
        useValue: {
          connectionCatalog,
          saveDemoConnection,
        },
      },
      { provide: ModalController, useValue: { dismiss } },
    ],
  }).compileComponents();
  const fixture = TestBed.createComponent(AddDemoDbSheetComponent);
  fixture.componentInstance.projectRef = ref;
  fixture.detectChanges();
  await fixture.whenStable();
  return {
    fixture,
    component: fixture.componentInstance,
    connectionCatalog,
    saveDemoConnection,
    dismiss,
  };
}

// Ionic elements under happy-dom report an empty textContent; the markup is what renders.
const text = (h: { fixture: { nativeElement: HTMLElement } }) =>
  h.fixture.nativeElement.innerHTML;

describe('Add database sheet of a DataTug Cloud project', () => {
  it('keeps off the property name Ionic reserves for a modal component', async () => {
    const h = await setup();
    // AngularDelegate logs "[Ionic Error]: modal is a reserved property" for this, and then overwrites it with the element.
    expect(
      (h.component as unknown as Record<string, unknown>)['modal'],
    ).toBeUndefined();
  });

  it('offers exactly the two DemoDB.dev samples that run in the browser, and no SQL Server form', async () => {
    const h = await setup();
    const picks = [
      ...h.fixture.nativeElement.querySelectorAll(
        '[data-testid^=demodb-pick-]',
      ),
    ].map((el) => (el as HTMLElement).dataset['testid']);
    expect(picks).toEqual(['demodb-pick-chinook', 'demodb-pick-northwind']);
    expect(text(h)).not.toMatch(/Host name|>Port</);
    expect(
      h.fixture.nativeElement.querySelector('ion-input, ion-select'),
    ).toBeNull();
  });

  it('saves Chinook with save_connection {demoDb} and the revision read, then closes (the API announces the change itself)', async () => {
    const h = await setup();
    await h.component.pick('chinook');
    expect(h.saveDemoConnection).toHaveBeenCalledWith(ref, {
      demoDb: 'chinook',
      operationId: expect.any(String),
      ifMatch: '1',
    });
    expect(h.dismiss).toHaveBeenCalledWith({ demoDb: 'chinook' });
  });

  it('marks a sample already in the project as added', async () => {
    const h = await setup([
      {
        connections: [
          { id: 'chinook-sqlite', dataset: 'chinook', storage: 'sqlite' },
        ],
        revision: '2',
      },
    ]);
    h.fixture.detectChanges();
    await h.fixture.whenStable();
    expect(
      h.fixture.nativeElement.querySelector('[data-testid=demodb-pick-chinook]')
        ?.innerHTML,
    ).toContain('Added');
    expect(
      h.fixture.nativeElement.querySelector(
        '[data-testid=demodb-pick-northwind]',
      )?.innerHTML,
    ).toContain('Add');
  });

  it('re-reads on 409 and retries once with the fresh revision, never overwriting', async () => {
    const h = await setup([
      { connections: [], revision: '1' },
      {
        connections: [
          { id: 'northwind-sqlite', dataset: 'northwind', storage: 'sqlite' },
        ],
        revision: '2',
      },
    ]);
    h.saveDemoConnection.mockReturnValueOnce(
      throwError(() => ({ status: 409 })),
    );
    await h.component.pick('chinook');
    expect(h.saveDemoConnection).toHaveBeenCalledTimes(2);
    expect(h.saveDemoConnection.mock.calls[1][1]).toMatchObject({
      demoDb: 'chinook',
      ifMatch: '2',
    });
    expect(h.dismiss).toHaveBeenCalledWith({ demoDb: 'chinook' });
  });

  it('treats a 409 whose re-read already holds the sample as done', async () => {
    const h = await setup([
      { connections: [], revision: '1' },
      {
        connections: [
          { id: 'chinook-sqlite', dataset: 'chinook', storage: 'sqlite' },
        ],
        revision: '2',
      },
    ]);
    h.saveDemoConnection.mockReturnValueOnce(
      throwError(() => ({ status: 409 })),
    );
    await h.component.pick('chinook');
    expect(h.saveDemoConnection).toHaveBeenCalledOnce();
    expect(h.dismiss).toHaveBeenCalled();
  });

  it('keeps the same operation id when a failed pick is retried', async () => {
    const h = await setup();
    h.saveDemoConnection.mockReturnValueOnce(
      throwError(() => ({ status: 503 })),
    );
    await h.component.pick('northwind');
    await h.fixture.whenStable();
    expect(
      h.fixture.nativeElement.querySelector('[data-testid=demodb-error]')
        ?.innerHTML,
    ).toContain('could not be added');
    expect(h.dismiss).not.toHaveBeenCalled();
    await h.component.pick('northwind');
    expect(h.saveDemoConnection.mock.calls[1][1]).toMatchObject({
      operationId: (
        h.saveDemoConnection.mock.calls[0][1] as { operationId: string }
      ).operationId,
    });
  });

  it('explains that a viewer cannot add a database', async () => {
    const h = await setup();
    h.saveDemoConnection.mockReturnValueOnce(
      throwError(() => ({ status: 403 })),
    );
    await h.component.pick('chinook');
    await h.fixture.whenStable();
    expect(text(h)).toContain('owner or contributor');
  });

  it('repaints the saving state with no manual change detection (zoneless)', async () => {
    const h = await setup();
    const pending = new Subject<object>();
    h.saveDemoConnection.mockReturnValueOnce(pending);
    const done = h.component.pick('chinook');
    await h.fixture.whenStable();
    expect(
      h.fixture.nativeElement.querySelector(
        '[data-testid=demodb-pick-chinook] ion-spinner',
      ),
    ).not.toBeNull();
    pending.next({});
    pending.complete();
    await done;
    expect(h.dismiss).toHaveBeenCalled();
  });

  it('never sends a save without the catalog revision and says to reload', async () => {
    const h = await setup([{ connections: [] }]);
    h.fixture.detectChanges();
    await h.fixture.whenStable();
    expect(text(h)).toContain(
      "Couldn't read this project's database list. Reload and try again.",
    );
    await h.component.pick('chinook');
    await h.fixture.whenStable();
    expect(h.saveDemoConnection).not.toHaveBeenCalled();
    expect(h.dismiss).not.toHaveBeenCalled();
    expect(text(h)).toContain("Couldn't read this project's database list");
  });

  it('says the same when the catalog read fails', async () => {
    const h = await setup();
    h.connectionCatalog.mockReturnValue(
      throwError(() => ({ status: 503 })) as never,
    );
    await (
      h.component as unknown as { readCatalog(): Promise<unknown> }
    ).readCatalog();
    await h.component.pick('northwind');
    await h.fixture.whenStable();
    expect(h.saveDemoConnection).not.toHaveBeenCalled();
    expect(text(h)).toContain("Couldn't read this project's database list");
  });

  it('uses outline Add buttons and shows the CLI pointer below the picks', async () => {
    const h = await setup();
    const add = h.fixture.nativeElement.querySelector(
      '[data-testid=demodb-pick-chinook] ion-button',
    ) as HTMLElement;
    expect(add.getAttribute('fill')).toBe('outline');
    const pointer = h.fixture.nativeElement.querySelector(
      'sneat-datatug-cli-pointer',
    ) as HTMLElement;
    expect(pointer).not.toBeNull();
    const picks = h.fixture.nativeElement.querySelector(
      '[data-testid=demodb-picks]',
    ) as HTMLElement;
    expect(
      picks.compareDocumentPosition(pointer) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
});
