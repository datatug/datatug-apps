import { TestBed } from '@angular/core/testing';
import { ModalController } from '@ionic/angular';
import { DEMO_PROJECT_REF } from '@datatug/project-address';
import { ProjectMutationService } from './project-mutation.service';
import { ProjectForkDialogComponent } from '../../project/new-project/project-fork-dialog.component';

describe('project mutation handoff', () => {
  const present = vi.fn(async () => undefined);
  const onDidDismiss = vi.fn(async () => ({role: 'cancel'}));
  const create = vi.fn(async () => ({present, onDidDismiss}));
  beforeEach(() => {
    vi.clearAllMocks();
    TestBed.configureTestingModule({providers: [{provide: ModalController, useValue: {create}}]});
  });
  it('lets editable providers apply their own authorization without a fork dialog', async () => {
    const service = TestBed.inject(ProjectMutationService);
    expect(await service.allow({storeId: 'http://localhost:8989', projectId: 'mine'}, 'New card')).toBe(true);
    expect(await service.allow({storeId: 'firestore', spaceID: 's', projectId: 'p'}, 'New board')).toBe(true);
    expect(await service.allow(undefined, 'New card')).toBe(false);
    expect(create).not.toHaveBeenCalled();
  });
  it('never authorizes a demo mutation, even after dialog dismissal', async () => {
    const service = TestBed.inject(ProjectMutationService);
    expect(await service.allow(DEMO_PROJECT_REF, 'Delete query')).toBe(false);
    expect(create).toHaveBeenCalledWith({id: 'project-fork-dialog', component: ProjectForkDialogComponent, componentProps: {projectRef: DEMO_PROJECT_REF, action: 'Delete query'}});
    expect(present).toHaveBeenCalledOnce();
  });
  it('protects the same demo source through aliases, branches and authenticated transports', async () => {
    const service = TestBed.inject(ProjectMutationService);
    expect(service.isDemo({...DEMO_PROJECT_REF, storeId: 'github'})).toBe(true);
    expect(service.isDemo({...DEMO_PROJECT_REF, branch: 'main', projectApi: 'cloud'})).toBe(true);
    expect(service.isDemo({...DEMO_PROJECT_REF, projectId: 'my-copy@owner@demo-project-1'})).toBe(false);
  });
  it('does not stack dialogs when an action is activated repeatedly', async () => {
    let dismiss!: () => void;
    onDidDismiss.mockImplementationOnce(() => new Promise(resolve => {dismiss = () => resolve({role: 'cancel'});}));
    const service = TestBed.inject(ProjectMutationService);
    const first = service.allow(DEMO_PROJECT_REF, 'New board');
    const second = service.allow(DEMO_PROJECT_REF, 'New board');
    await Promise.resolve(); await Promise.resolve();
    dismiss();
    expect(await Promise.all([first, second])).toEqual([false, false]);
    expect(create).toHaveBeenCalledOnce();
    await service.allow(DEMO_PROJECT_REF, 'Edit card');
    expect(create).toHaveBeenCalledTimes(2);
  });
});
