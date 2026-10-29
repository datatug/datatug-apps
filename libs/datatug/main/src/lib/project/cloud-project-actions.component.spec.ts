import { HttpErrorResponse } from '@angular/common/http';
import { CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import {
  ActionSheetController,
  AlertController,
  ToastController,
} from '@ionic/angular';
import { BehaviorSubject, of, Subject, throwError } from 'rxjs';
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

const spaceRef: IProjectRef = {
  storeId: 'firestore',
  projectId: 'p1',
  spaceID: 'S1',
};

/** The brief's title differs from the page's (record) title, so the tests pin which one Delete asks for. */
const spaceUser = (
  brief?: { role?: string; archived?: boolean },
  briefSpaceID = 'S1',
) => ({
  status: 'authenticated',
  record: {
    datatug: {
      stores: {
        firestore: {
          projects: {
            // A personal project with the same id never stands in for the Space one.
            p1: { title: 'Personal', archived: true },
            ...(brief
              ? {
                  [`${briefSpaceID}:p1`]: {
                    spaceID: briefSpaceID,
                    projectID: 'p1',
                    title: 'Sales (brief)',
                    ...brief,
                  },
                }
              : {}),
          },
        },
      },
    },
  },
});

/** The brief stream emits only after the first render, so a non-signal write would never repaint. */
async function spaceHarness(
  brief?: { role?: string; archived?: boolean },
  briefSpaceID = 'S1',
) {
  const projects = {
    deleteCloudProject: vi.fn(() => of(undefined)),
    setCloudProjectArchived: vi.fn(() => of(undefined)),
    deleteSpaceProject: vi.fn(() => of(undefined)),
    setSpaceProjectArchived: vi.fn(() => of(undefined)),
  };
  const queries = { getQueriesFolder: vi.fn(() => of(null)) };
  const user$ = new Subject<ReturnType<typeof spaceUser>>();
  const sheets: Button[][] = [];
  const sheetOptions: { header?: string; subHeader?: string }[] = [];
  const alerts: {
    header: string;
    message: string;
    inputs?: { name: string }[];
    buttons: (Omit<Button, 'handler'> & {
      handler?: (data?: unknown) => unknown;
    })[];
  }[] = [];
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
          create: vi.fn(
            (o: { header?: string; subHeader?: string; buttons: Button[] }) => {
              sheets.push(o.buttons);
              sheetOptions.push(o);
              return Promise.resolve({ present });
            },
          ),
        },
      },
      {
        provide: AlertController,
        useValue: {
          create: vi.fn((o: (typeof alerts)[number]) => {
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
  fixture.componentRef.setInput('projectRef', spaceRef);
  fixture.componentRef.setInput('projectTitle', 'Sales');
  fixture.detectChanges();
  await fixture.whenStable();
  const menu = () =>
    fixture.nativeElement.querySelector(
      '[data-testid="project-actions"]',
    ) as HTMLElement | null;
  // Nothing shows before the brief arrives.
  expect(menu()).toBeNull();
  user$.next(spaceUser(brief, briefSpaceID));
  await fixture.whenStable();
  const open = async () => {
    const before = sheets.length;
    menu()?.click();
    await vi.waitFor(() => expect(sheets.length).toBe(before + 1));
    return sheets[sheets.length - 1].map((b) => b.text);
  };
  const press = (buttons: Button[], text: string) =>
    buttons.find((b) => b.text === text)?.handler?.();
  const confirmDelete = async () => {
    await h.open();
    h.press(h.sheets.at(-1) ?? [], 'Delete project');
    await vi.waitFor(() => expect(alerts.length).toBeGreaterThan(0));
    const alert = alerts[alerts.length - 1];
    return (typed: string) =>
      alert.buttons
        .find((b) => b.text === 'Delete')
        ?.handler?.({ title: typed });
  };
  const h = {
    fixture,
    projects,
    queries,
    user$,
    sheets,
    sheetOptions,
    alerts,
    toasts,
    router,
    logger,
    menu,
    open,
    press,
    confirmDelete,
  };
  return h;
}

describe('CloudProjectActionsComponent for a Space project', () => {
  it('shows the menu to the owner once the brief arrives, never constructing the emptiness check', async () => {
    const h = await spaceHarness({ role: 'owner' });
    expect(h.menu()).not.toBeNull();
    expect(
      h.fixture.nativeElement.querySelector(
        '[data-testid="project-archived-badge"]',
      ),
    ).toBeNull();
    expect(await h.open()).toEqual([
      'Archive project',
      'Delete project',
      'Cancel',
    ]);
    expect(h.sheetOptions[0].header).toBe('Sales');
    expect(h.sheetOptions[0].subHeader).toContain(
      "hides it from every member's lists",
    );
    expect(h.queries.getQueriesFolder).not.toHaveBeenCalled();
  });

  it('shows no menu to a contributor, or with no brief', async () => {
    for (const brief of [{ role: 'contributor' }, {}, undefined]) {
      TestBed.resetTestingModule();
      const h = await spaceHarness(brief);
      expect(h.menu()).toBeNull();
    }
  });

  it('archives with the Space method, then shows the badge and Unarchive', async () => {
    const h = await spaceHarness({ role: 'owner' });
    await h.open();
    h.press(h.sheets[0], 'Archive project');
    expect(h.projects.setSpaceProjectArchived).toHaveBeenCalledWith(
      'S1',
      'p1',
      true,
    );
    expect(h.projects.setCloudProjectArchived).not.toHaveBeenCalled();
    await vi.waitFor(() =>
      expect(h.toasts.create).toHaveBeenCalledWith(
        expect.objectContaining({
          message:
            'Project archived. It is listed under Archived in your projects.',
        }),
      ),
    );
    h.user$.next(spaceUser({ role: 'owner', archived: true }));
    await h.fixture.whenStable();
    expect(
      h.fixture.nativeElement.querySelector(
        '[data-testid="project-archived-badge"]',
      ),
    ).not.toBeNull();
    expect((await h.open())[0]).toBe('Unarchive project');
    h.press(h.sheets.at(-1) ?? [], 'Unarchive project');
    expect(h.projects.setSpaceProjectArchived).toHaveBeenLastCalledWith(
      'S1',
      'p1',
      false,
    );
  });

  it('logs a failed Space archive', async () => {
    const h = await spaceHarness({ role: 'owner' });
    const failure = new HttpErrorResponse({ status: 500 });
    h.projects.setSpaceProjectArchived.mockReturnValue(
      throwError(() => failure),
    );
    await h.fixture.componentInstance.setArchived(true);
    expect(h.logger.logError).toHaveBeenCalledWith(
      failure,
      'Failed to archive the project',
    );
  });

  it('refuses Delete until the typed title matches exactly', async () => {
    const h = await spaceHarness({ role: 'owner' });
    const pressDelete = await h.confirmDelete();
    const alert = h.alerts[0];
    expect(alert.header).toBe('Delete "Sales"?');
    expect(alert.message).toContain('all its data for every member');
    expect(alert.message).toContain('cannot be undone');
    expect(alert.inputs?.[0].name).toBe('title');
    for (const typed of ['', 'sales', 'Sales ', 'Sales (brief)']) {
      expect(pressDelete(typed)).toBe(false);
    }
    expect(h.projects.deleteSpaceProject).not.toHaveBeenCalled();
    expect(pressDelete('Sales')).toBe(true);
    expect(h.projects.deleteSpaceProject).toHaveBeenCalledWith(
      'S1',
      'p1',
      'Sales',
    );
    expect(h.projects.deleteCloudProject).not.toHaveBeenCalled();
    await vi.waitFor(() =>
      expect(h.router.navigateByUrl).toHaveBeenCalledWith('/', {
        replaceUrl: true,
      }),
    );
    expect(h.toasts.create).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Project deleted.' }),
    );
  });

  it('says so on a title mismatch from the server and stays', async () => {
    const h = await spaceHarness({ role: 'owner' });
    h.projects.deleteSpaceProject.mockReturnValue(
      throwError(
        () =>
          new HttpErrorResponse({
            status: 400,
            error: { error: { code: 'confirm_title_mismatch' } },
          }),
      ),
    );
    await h.fixture.componentInstance.deleteSpace('Sales');
    await vi.waitFor(() =>
      expect(h.toasts.create).toHaveBeenCalledWith(
        expect.objectContaining({
          message:
            'The title did not match the project title. Nothing was deleted.',
        }),
      ),
    );
    expect(h.router.navigateByUrl).not.toHaveBeenCalled();
    expect(h.logger.logError).not.toHaveBeenCalled();
  });

  it('takes a 404 as already deleted: says so and leaves for home', async () => {
    const h = await spaceHarness({ role: 'owner' });
    h.projects.deleteSpaceProject.mockReturnValue(
      throwError(() => new HttpErrorResponse({ status: 404 })),
    );
    await h.fixture.componentInstance.deleteSpace('Sales');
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

  it('logs any other delete failure and stays on the page', async () => {
    const h = await spaceHarness({ role: 'owner' });
    const failure = new HttpErrorResponse({ status: 500 });
    h.projects.deleteSpaceProject.mockReturnValue(throwError(() => failure));
    await h.fixture.componentInstance.deleteSpace('Sales');
    expect(h.logger.logError).toHaveBeenCalledWith(
      failure,
      'Failed to delete the project',
    );
    expect(h.router.navigateByUrl).not.toHaveBeenCalled();
  });

  it('never calls the Space endpoints for a contributor', async () => {
    const h = await spaceHarness({ role: 'contributor' });
    await h.fixture.componentInstance.setArchived(true);
    await h.fixture.componentInstance.deleteSpace('Sales');
    expect(h.projects.setSpaceProjectArchived).not.toHaveBeenCalled();
    expect(h.projects.deleteSpaceProject).not.toHaveBeenCalled();
  });

  it('shows no menu for an owner brief of another Space with the same project id', async () => {
    const h = await spaceHarness({ role: 'owner' }, 'S2');
    expect(h.menu()).toBeNull();
  });

  it('shows the Archived badge to a contributor, without the menu', async () => {
    const h = await spaceHarness({ role: 'contributor', archived: true });
    expect(h.menu()).toBeNull();
    expect(
      h.fixture.nativeElement.querySelector(
        '[data-testid="project-archived-badge"]',
      ),
    ).not.toBeNull();
  });

  it("asks for the brief's title only while the page has none", async () => {
    const h = await spaceHarness({ role: 'owner' });
    h.fixture.componentRef.setInput('projectTitle', '');
    await h.fixture.whenStable();
    const pressDelete = await h.confirmDelete();
    expect(h.alerts[0].header).toBe('Delete "Sales (brief)"?');
    expect(pressDelete('Sales')).toBe(false);
    expect(pressDelete('Sales (brief)')).toBe(true);
    expect(h.projects.deleteSpaceProject).toHaveBeenCalledWith(
      'S1',
      'p1',
      'Sales (brief)',
    );
  });

  it('says only the owner can delete on 403 not_owner, without logging', async () => {
    const h = await spaceHarness({ role: 'owner' });
    h.projects.deleteSpaceProject.mockReturnValue(
      throwError(
        () =>
          new HttpErrorResponse({
            status: 403,
            error: { error: { code: 'not_owner' } },
          }),
      ),
    );
    await h.fixture.componentInstance.deleteSpace('Sales');
    await vi.waitFor(() =>
      expect(h.toasts.create).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'Only the project owner can archive or delete this project.',
        }),
      ),
    );
    expect(h.logger.logError).not.toHaveBeenCalled();
    expect(h.router.navigateByUrl).not.toHaveBeenCalled();
  });

  it('says only the owner can archive on 403 not_owner, without logging', async () => {
    const h = await spaceHarness({ role: 'owner' });
    h.projects.setSpaceProjectArchived.mockReturnValue(
      throwError(
        () =>
          new HttpErrorResponse({
            status: 403,
            error: { error: { code: 'not_owner' } },
          }),
      ),
    );
    await h.fixture.componentInstance.setArchived(true);
    await vi.waitFor(() =>
      expect(h.toasts.create).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'Only the project owner can archive or delete this project.',
        }),
      ),
    );
    expect(h.logger.logError).not.toHaveBeenCalled();
  });
});
