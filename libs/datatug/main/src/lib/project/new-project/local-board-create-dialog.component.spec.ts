import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { ModalController } from '@ionic/angular';
import { of, Subject, throwError } from 'rxjs';
import { LocalBoardCreateDialogComponent } from './local-board-create-dialog.component';
import { DatatugBoardService } from '../../board/core/datatug-board.service';
import { ProjectContextService } from '../../services/project/project-context.service';
import { IProjBoard } from '../../models/definition/project';

const ref = {storeId: 'localhost:8989', projectId: 'mine'};
describe('local board creation flow', () => {
  const createNewBoard = vi.fn(() => of<IProjBoard>({id: 'new-board'}));
  const dismiss = vi.fn(async () => true), navigateByUrl = vi.fn(async () => true);
  beforeEach(() => {
    vi.clearAllMocks(); createNewBoard.mockReturnValue(of({id: 'new-board'}));
    TestBed.configureTestingModule({imports: [LocalBoardCreateDialogComponent], providers: [
      {provide: DatatugBoardService, useValue: {createNewBoard}}, {provide: ModalController, useValue: {dismiss}},
      {provide: Router, useValue: {navigateByUrl}}, ProjectContextService,
    ]}).overrideComponent(LocalBoardCreateDialogComponent, {set: {template: '', imports: []}});
    TestBed.inject(ProjectContextService).setCurrent(ref);
  });
  function component() { const c = TestBed.createComponent(LocalBoardCreateDialogComponent).componentInstance; c.projectRef = ref; c.name = 'My board'; return c; }
  it('creates then replaces the form with the returned board detail', async () => {
    await component().create();
    expect(createNewBoard).toHaveBeenCalledWith({projectRef: ref, name: 'My board'});
    expect(dismiss).toHaveBeenCalledWith({id: 'new-board'}, 'created');
    expect(navigateByUrl).toHaveBeenCalledWith(expect.stringContaining('/board/new-board'), {replaceUrl: true});
  });
  it('preserves the name on failure and allows retry', async () => {
    createNewBoard.mockReturnValueOnce(throwError(() => new Error('offline')));
    const c = component(); await c.create(); expect(c.name).toBe('My board'); expect(c.error()).toContain('try again'); expect(c.busy()).toBe(false);
    await c.create(); expect(dismiss).toHaveBeenCalledOnce();
  });
  it('closes after success in the original project without navigating a newly selected project', async () => {
    const response = new Subject<IProjBoard>(); createNewBoard.mockReturnValueOnce(response);
    const c = component(), pending = c.create();
    TestBed.inject(ProjectContextService).setCurrent({...ref, projectId: 'other'});
    response.next({id: 'created-in-original'}); response.complete(); await pending;
    expect(dismiss).toHaveBeenCalledWith({id: 'created-in-original'}, 'created');
    expect(navigateByUrl).not.toHaveBeenCalled();
  });
});
