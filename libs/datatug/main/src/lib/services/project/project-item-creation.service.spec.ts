import { DEMO_PROJECT_REF } from '@datatug/project-address';
import { ProjectQueryApiService } from './project-query-api.service';
import { ProjectForkDialogComponent } from '../../project/new-project/project-fork-dialog.component';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { ModalController } from '@ionic/angular';
import { ProjectItemCreationService } from './project-item-creation.service';
import { NewItemDestinationComponent } from '../../project/new-project/new-item-destination.component';
import { LocalBoardCreateDialogComponent } from '../../project/new-project/local-board-create-dialog.component';
import { ProjectContextService } from './project-context.service';
import { AddDbServerComponent } from '../../db/modals/add-db-serve/add-db-server.component';
import { AddDemoDbSheetComponent } from '../../db/modals/add-demodb/add-demodb-sheet.component';

describe('project item creation entry', () => {
  it('uses a private destination for read-only projects and preserves exact hosted project identity', async () => {
    const present = vi.fn().mockResolvedValue(undefined), create = vi.fn().mockResolvedValue({ present });
    const navigateByUrl = vi.fn().mockResolvedValue(true);
    TestBed.configureTestingModule({ providers: [{ provide: ModalController, useValue: { create } }, { provide: Router, useValue: { navigateByUrl } }] });
    const service = TestBed.inject(ProjectItemCreationService);
    const readonly = { storeId: 'github.com', projectId: 'repo@owner@folder' };
    await service.open(readonly, 'board');
    expect(create).toHaveBeenCalledWith({ component: NewItemDestinationComponent, componentProps: { kind: 'board', projectRef: readonly } });
    await service.open(readonly, 'database');
    expect(create).toHaveBeenCalledWith({ component: AddDbServerComponent, componentProps: { projectRef: readonly } });
    await service.open({ storeId: 'firestore', spaceID: 's', projectId: 'p' }, 'meaning');
    expect(navigateByUrl).toHaveBeenCalledWith('/space/s/store/firestore/project/p/meanings/new-entity');
    expect(present).toHaveBeenCalledTimes(2);
  });
  it.each([
    {storeId: 'localhost:8989', projectId: 'mine'},
    {storeId: 'localhost:8989', projectId: 'mine', branch: 'work'},
    {storeId: 'localhost:8989', projectId: 'mine', branch: 'work', projectApi: 'local' as const},
  ])('owns a unique local board modal and blocks backdrop/Escape dismissals while its POST is pending (%j)', async ref => {
    const present = vi.fn(async () => undefined), create = vi.fn(async (options: unknown) => { expect(options).toBeDefined(); return {present}; });
    const router = {url: '/store/localhost:8989/project/mine', navigateByUrl: vi.fn()};
    TestBed.configureTestingModule({providers: [{provide: ModalController, useValue: {create}}, {provide: Router, useValue: router}]});
    TestBed.inject(ProjectContextService).setCurrent(ref);
    await TestBed.inject(ProjectItemCreationService).open(ref, 'board');
    const options = create.mock.calls[0][0] as {id: string; component: unknown; componentProps: {modalId: string; pendingChanged: (value: boolean) => void}; canDismiss: (_: unknown, role?: string) => Promise<boolean>};
    expect(options.component).toBe(LocalBoardCreateDialogComponent);
    expect(options.id).toMatch(/^local-board-create-/); expect(options.componentProps.modalId).toBe(options.id);
    expect(await options.canDismiss(undefined, 'backdrop')).toBe(true);
    options.componentProps.pendingChanged(true);
    expect(await options.canDismiss(undefined, 'backdrop')).toBe(false);
    expect(await options.canDismiss(undefined)).toBe(false);
    expect(await options.canDismiss(undefined, 'created')).toBe(true);
    options.componentProps.pendingChanged(false);
    expect(await options.canDismiss(undefined, 'cancel')).toBe(true); expect(present).toHaveBeenCalledOnce();
  });

  it('offers the demo Fork handoff before any native board capability lookup', async () => {
    const present = vi.fn(async () => undefined), onDidDismiss = vi.fn(async () => ({}));
    const create = vi.fn(async () => ({present, onDidDismiss})), capabilities = vi.fn();
    TestBed.configureTestingModule({providers: [
      {provide: ModalController, useValue: {create}},
      {provide: Router, useValue: {url: '/demo', navigateByUrl: vi.fn()}},
      {provide: ProjectQueryApiService, useValue: {capabilities}},
    ]});
    await TestBed.inject(ProjectItemCreationService).open(DEMO_PROJECT_REF, 'board');
    expect(create).toHaveBeenCalledWith(expect.objectContaining({component: ProjectForkDialogComponent}));
    expect(create).toHaveBeenCalledOnce(); expect(capabilities).not.toHaveBeenCalled();
  });


  it('opens the DemoDB.dev Add database sheet for a DataTug Cloud project, never the SQL Server form', async () => {
    const present = vi.fn().mockResolvedValue(undefined), create = vi.fn().mockResolvedValue({ present });
    TestBed.configureTestingModule({ providers: [{ provide: ModalController, useValue: { create } }, { provide: Router, useValue: { navigateByUrl: vi.fn() } }] });
    const service = TestBed.inject(ProjectItemCreationService);
    const ref = { storeId: 'firestore', spaceID: 's', projectId: 'p' };
    await service.open(ref, 'database', { cloudProject: true });
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ component: AddDemoDbSheetComponent, componentProps: { projectRef: ref } }));
    // A legacy Space project (no dedicatedSpace mark) keeps the previous read-only database dialog.
    await service.open(ref, 'database');
    expect(create).toHaveBeenLastCalledWith({ component: AddDbServerComponent, componentProps: { projectRef: ref } });
    expect(present).toHaveBeenCalledTimes(2);
  });
});
