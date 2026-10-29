import { HttpErrorResponse } from '@angular/common/http';
import { CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import {
  ActionSheetController,
  AlertController,
  ToastController,
} from '@ionic/angular';
import { BehaviorSubject, of, throwError } from 'rxjs';
import { IProjectRef } from '../core/project-context';
import { QueriesService } from '../queries/queries.service';
import { DatatugUserService } from '../services/base/datatug-user-service';
import { ProjectService } from '../services/project/project.service';
import {
  mockErrorLogger,
  provideMockErrorLogger,
} from '../testing/error-logger.spec-helper';
import { CloudProjectActionsComponent } from './cloud-project-actions.component';

interface Button {
  text: string;
  role?: string;
  handler?: () => void;
}

const personal: IProjectRef = { storeId: 'firestore', projectId: 'p1' };

async function harness(options: {
  ref?: IProjectRef;
  archived?: boolean;
  folder?: unknown;
  environmentCount?: number | null;
}) {
  let folder: unknown = options.folder ?? null;
  const projects = {
    deleteCloudProject: vi.fn(() => of(undefined)),
    setCloudProjectArchived: vi.fn(() => of(undefined)),
  };
  const queries = { getQueriesFolder: vi.fn(() => of(folder)) };
  const user$ = new BehaviorSubject({
    status: 'authenticated',
    record: {
      datatug: {
        stores: {
          firestore: {
            projects: { p1: { title: 'Sales', archived: options.archived } },
          },
        },
      },
    },
  });
  const sheets: Button[][] = [];
  const alerts: { header: string; buttons: Button[] }[] = [];
  const present = vi.fn(() => Promise.resolve());
  const toasts = { create: vi.fn(() => Promise.resolve({ present })) };
  const router = { navigateByUrl: vi.fn(() => Promise.resolve(true)) };
  const logger = mockErrorLogger();
  TestBed.configureTestingModule({
    imports: [CloudProjectActionsComponent],
    providers: [
      { provide: ProjectService, useValue: projects },
      { provide: QueriesService, useValue: queries },
      { provide: DatatugUserService, useValue: { datatugUserState: user$ } },
      { provide: Router, useValue: router },
      {
        provide: ActionSheetController,
        useValue: {
          create: vi.fn((o: { buttons: Button[] }) => {
            sheets.push(o.buttons);
            return Promise.resolve({ present });
          }),
        },
      },
      {
        provide: AlertController,
        useValue: {
          create: vi.fn((o: { header: string; buttons: Button[] }) => {
            alerts.push(o);
            return Promise.resolve({ present });
          }),
        },
      },
      { provide: ToastController, useValue: toasts },
      provideMockErrorLogger(logger),
    ],
  }).overrideComponent(CloudProjectActionsComponent, {
    set: { schemas: [CUSTOM_ELEMENTS_SCHEMA] },
  });
  const fixture = TestBed.createComponent(CloudProjectActionsComponent);
  fixture.componentRef.setInput('projectRef', options.ref ?? personal);
  fixture.componentRef.setInput('projectTitle', 'Sales');
  fixture.componentRef.setInput(
    'environmentCount',
    options.environmentCount === null
      ? undefined
      : (options.environmentCount ?? 0),
  );
  fixture.detectChanges();
  await fixture.whenStable();
  const open = async () => {
    const before = sheets.length;
    (
      fixture.nativeElement.querySelector(
        '[data-testid="project-actions"]',
      ) as HTMLElement
    ).click();
    await vi.waitFor(() => expect(sheets.length).toBe(before + 1));
    return sheets[sheets.length - 1].map((b) => b.text);
  };
  const press = (buttons: Button[], text: string) =>
    buttons.find((b) => b.text === text)?.handler?.();
  return {
    fixture,
    projects,
    queries,
    user$,
    sheets,
    alerts,
    toasts,
    router,
    logger,
    open,
    press,
    setFolder: (value: unknown) => (folder = value),
  };
}

describe('CloudProjectActionsComponent', () => {
  it('renders nothing for a GitHub, Space or project-API project', async () => {
    for (const ref of [
      { storeId: 'github.com', projectId: 'repo@org@datatug' },
      { storeId: 'firestore', projectId: 'p1', spaceID: 'S1' },
      {
        storeId: 'github.com',
        projectId: 'repo@org@datatug',
        projectApi: 'cloud' as const,
        branch: 'main',
      },
    ]) {
      TestBed.resetTestingModule();
      const h = await harness({ ref });
      expect(
        h.fixture.nativeElement.querySelector(
          '[data-testid="project-actions"]',
        ),
      ).toBeNull();
      expect(h.queries.getQueriesFolder).not.toHaveBeenCalled();
    }
  });

  it('checks emptiness only when the menu opens, and offers Delete only for an empty project', async () => {
    const h = await harness({ folder: null });
    // No Firestore read just for showing the page.
    expect(h.queries.getQueriesFolder).not.toHaveBeenCalled();
    expect(await h.open()).toEqual([
      'Archive project',
      'Delete project',
      'Cancel',
    ]);
    expect(h.queries.getQueriesFolder).toHaveBeenCalledWith(
      { storeId: 'firestore', projectId: 'p1' },
      '~',
      'shared',
    );
    // A query saved since: the next open no longer offers Delete.
    h.setFolder({ items: [{ id: 'q1' }], folders: [] });
    expect(await h.open()).toEqual(['Archive project', 'Cancel']);
  });

  it('never offers Delete while environments exist or are still loading', async () => {
    expect(await (await harness({ environmentCount: 1 })).open()).toEqual([
      'Archive project',
      'Cancel',
    ]);
    TestBed.resetTestingModule();
    expect(await (await harness({ environmentCount: null })).open()).toEqual([
      'Archive project',
      'Cancel',
    ]);
  });

  it('treats an emptied root query folder as empty, like the server', async () => {
    const h = await harness({ folder: { id: '~', items: [], folders: [] } });
    expect(await h.open()).toContain('Delete project');
  });

  it('takes a 404 as already deleted: says so and leaves for home', async () => {
    const h = await harness({ folder: null });
    h.projects.deleteCloudProject.mockReturnValue(
      throwError(() => new HttpErrorResponse({ status: 404 })),
    );
    await h.fixture.componentInstance.delete();
    await vi.waitFor(() =>
      expect(h.router.navigateByUrl).toHaveBeenCalledWith('/', {
        replaceUrl: true,
      }),
    );
    expect(h.toasts.create).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'This project no longer exists.' }),
    );
    expect(h.logger.logError).not.toHaveBeenCalled();
  });

  it('never offers Delete for a project with saved queries', async () => {
    const h = await harness({ folder: { items: [{ id: 'q1' }], folders: [] } });
    expect(await h.open()).toEqual(['Archive project', 'Cancel']);
  });

  it('deletes after confirmation and leaves for the home page', async () => {
    const h = await harness({ folder: { items: [], folders: [] } });
    await h.open();
    h.press(h.sheets[0], 'Delete project');
    await h.fixture.whenStable();
    expect(h.alerts[0].header).toBe('Delete "Sales"?');
    expect(h.projects.deleteCloudProject).not.toHaveBeenCalled();
    h.press(h.alerts[0].buttons, 'Delete');
    expect(h.projects.deleteCloudProject).toHaveBeenCalledWith('p1');
    await vi.waitFor(() =>
      expect(h.router.navigateByUrl).toHaveBeenCalledWith('/', {
        replaceUrl: true,
      }),
    );
    expect(h.toasts.create).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Project deleted.' }),
    );
  });

  it('offers Archive when the server finds the project is not empty', async () => {
    const h = await harness({ folder: null });
    h.projects.deleteCloudProject.mockReturnValue(
      throwError(
        () =>
          new HttpErrorResponse({
            status: 409,
            error: { error: { code: 'project_not_empty' } },
          }),
      ),
    );
    await h.fixture.componentInstance.delete();
    await vi.waitFor(() =>
      expect(h.alerts.at(-1)?.header).toBe('This project is not empty'),
    );
    expect(h.router.navigateByUrl).not.toHaveBeenCalled();
    h.press(h.alerts.at(-1)?.buttons ?? [], 'Archive');
    expect(h.projects.setCloudProjectArchived).toHaveBeenCalledWith('p1', true);
  });

  it('logs any other delete failure and stays on the page', async () => {
    const h = await harness({ folder: null });
    const failure = new HttpErrorResponse({ status: 500 });
    h.projects.deleteCloudProject.mockReturnValue(throwError(() => failure));
    await h.fixture.componentInstance.delete();
    expect(h.logger.logError).toHaveBeenCalledWith(
      failure,
      'Failed to delete the project',
    );
    expect(h.router.navigateByUrl).not.toHaveBeenCalled();
  });

  it('archives, then shows the badge and Unarchive once the brief says so', async () => {
    const h = await harness({ folder: null });
    await h.open();
    h.press(h.sheets[0], 'Archive project');
    expect(h.projects.setCloudProjectArchived).toHaveBeenCalledWith('p1', true);
    h.user$.next({
      status: 'authenticated',
      record: {
        datatug: {
          stores: {
            firestore: { projects: { p1: { title: 'Sales', archived: true } } },
          },
        },
      },
    });
    await h.fixture.whenStable();
    expect(
      h.fixture.nativeElement.querySelector(
        '[data-testid="project-archived-badge"]',
      ),
    ).not.toBeNull();
    expect((await h.open())[0]).toBe('Unarchive project');
    h.press(h.sheets.at(-1) ?? [], 'Unarchive project');
    expect(h.projects.setCloudProjectArchived).toHaveBeenLastCalledWith(
      'p1',
      false,
    );
  });

  it('logs a failed archive', async () => {
    const h = await harness({ folder: null });
    const failure = new Error('down');
    h.projects.setCloudProjectArchived.mockReturnValue(
      throwError(() => failure),
    );
    await h.fixture.componentInstance.setArchived(true);
    expect(h.logger.logError).toHaveBeenCalledWith(
      failure,
      'Failed to archive the project',
    );
  });
});
