import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { ModalController } from '@ionic/angular';
import { ProjectItemCreationService } from './project-item-creation.service';
import { NewItemDestinationComponent } from '../../project/new-project/new-item-destination.component';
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
    expect(create).toHaveBeenCalledWith({ component: NewItemDestinationComponent, componentProps: { kind: 'board' } });
    await service.open(readonly, 'database');
    expect(create).toHaveBeenCalledWith({ component: AddDbServerComponent, componentProps: { projectRef: readonly } });
    await service.open({ storeId: 'firestore', spaceID: 's', projectId: 'p' }, 'meaning');
    expect(navigateByUrl).toHaveBeenCalledWith('/space/s/store/firestore/project/p/meanings/new-entity');
    expect(present).toHaveBeenCalledTimes(2);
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
