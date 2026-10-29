import { HttpErrorResponse } from '@angular/common/http';
import { CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import type { Board } from '@datatug/board-models';
import { of, Subject, throwError } from 'rxjs';
import { ProjectAssetsApiService, type BoardAssetWrite } from '../../../services/project/project-assets-api.service';
import { AddToDashboardComponent } from './add-to-dashboard.component';
import { addSavedQueryWidget, newDashboardBoard } from './add-to-dashboard';

// REQ add-to-dashboard / AC add-to-dashboard.
const ref = { storeId: 'firestore', spaceID: 'space1', projectId: 'project1' };
const sales: Board = { id: 'board-sales', title: 'Sales', rows: [] };

describe('addSavedQueryWidget', () => {
  it('binds a table widget to the saved query id only', () => {
    const board = addSavedQueryWidget(newDashboardBoard('board-1', ' Sales '), { id: 'Customers', title: 'Customers' }, { kind: 'table' }, 'card-1');
    expect(board).toEqual({ id: 'board-1', title: 'Sales', rows: [{ cards: [{ id: 'card-1', title: 'Customers',
      widget: { name: 'SQL', data: { sql: { queryId: 'Customers' } } } }] }] });
    expect(JSON.stringify(board)).not.toMatch(/SELECT|rows":\[\[/u);
  });

  it('builds a bar chart bound to the saved query and appends it to an existing board', () => {
    const existing = addSavedQueryWidget(sales, { id: 'Customers' }, { kind: 'table' }, 'card-1');
    const board = addSavedQueryWidget(existing, { id: 'Customers', title: 'Customers' },
      { kind: 'chart', categoryColumn: 'Country', valueColumn: 'CustomerId' }, 'card-2');
    expect(board.rows).toHaveLength(2);
    expect(board.rows?.[1].cards?.[0].widget).toEqual({ name: 'chart', data: { title: 'Customers',
      sources: [{ id: 'q', queryId: 'Customers' }], chart: { type: 'bar', categoryColumn: 'Country', valueColumn: 'CustomerId' },
      defaultView: 'chart' } });
  });

  it('refuses a blank title and an unmapped chart', () => {
    expect(() => newDashboardBoard('board-1', '  ')).toThrow('Enter a title for the new dashboard.');
    expect(() => addSavedQueryWidget(sales, { id: 'Customers' }, { kind: 'chart', categoryColumn: '', valueColumn: 'x' }, 'card-1'))
      .toThrow('Choose the category and value columns for the chart.');
  });
});

describe('AddToDashboardComponent', () => {
  let fixture: ComponentFixture<AddToDashboardComponent>;
  let saveBoard: ReturnType<typeof vi.fn>;
  let readBoard: ReturnType<typeof vi.fn>;
  let navigate: ReturnType<typeof vi.fn>;
  beforeEach(async () => {
    saveBoard = vi.fn((_ref: unknown, _env: string, write: BoardAssetWrite) =>
      of({ boardId: write.board.id, revision: 'r2', receipt: write.operationId }));
    readBoard = vi.fn(() => of({ board: sales, revision: 'r1' }));
    navigate = vi.fn(async () => true);
    await TestBed.configureTestingModule({
      imports: [AddToDashboardComponent],
      providers: [
        { provide: ProjectAssetsApiService, useValue: { boards: () => of([{ id: 'board-sales', title: 'Sales' }]), board: readBoard, saveBoard } },
        { provide: Router, useValue: { navigateByUrl: navigate } },
      ],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
    })
      // Ionic's segment and radio elements recurse in happy-dom's node removal; these specs drive the sheet's logic.
      .overrideComponent(AddToDashboardComponent, { set: { imports: [], template: '' } })
      .compileComponents();
    fixture = TestBed.createComponent(AddToDashboardComponent);
    fixture.componentRef.setInput('projectRef', ref);
    fixture.componentRef.setInput('environment', 'dev');
    fixture.componentRef.setInput('query', { id: 'Customers', title: 'Customers' });
    fixture.componentRef.setInput('columns', ['CustomerId', 'Country']);
    fixture.detectChanges();
    await fixture.whenStable();
  });

  it('creates a new dashboard with ifNoneMatch in dev and opens it', async () => {
    const component = fixture.componentInstance;
    expect(component.boards()).toEqual([{ id: 'board-sales', title: 'Sales' }]);
    expect(component.canConfirm()).toBe(false);
    component.newTitle.set('Sales');
    await component.confirm();
    expect(saveBoard).toHaveBeenCalledTimes(1);
    const [savedRef, environment, write] = saveBoard.mock.calls[0] as [unknown, string, BoardAssetWrite];
    expect(savedRef).toEqual(ref);
    expect(environment).toBe('dev');
    expect(write.ifNoneMatch).toBe(true);
    expect(write.ifMatch).toBeUndefined();
    expect(write.board.title).toBe('Sales');
    expect(write.board.rows?.[0].cards?.[0].widget).toEqual({ name: 'SQL', data: { sql: { queryId: 'Customers' } } });
    expect(navigate).toHaveBeenCalledWith(`/space/space1/store/firestore/project/project1/board/${write.board.id}?environment=dev&env=dev`);
  });

  it("ignores the title input's bubbling ionChange, so typing a title keeps New dashboard chosen", () => {
    const component = fixture.componentInstance;
    const group = document.createElement('ion-radio-group');
    const input = document.createElement('ion-input');
    group.appendChild(input);
    group.addEventListener('ionChange', (event) => component.onTargetChange(event));
    component.newTitle.set('Sales');
    input.dispatchEvent(new CustomEvent('ionChange', { bubbles: true, detail: { value: 'Sales' } }));
    expect(component.target()).toBe('new');
    expect(component.canConfirm()).toBe(true);
    group.dispatchEvent(new CustomEvent('ionChange', { detail: { value: 'board-sales' } }));
    expect(component.target()).toBe('board-sales');
  });

  it('adds a chart to an existing board with ifMatch on the revision read in the sheet', async () => {
    const component = fixture.componentInstance;
    component.chooseTarget('board-sales');
    await vi.waitFor(() => expect(component.loaded()).toEqual({ board: sales, revision: 'r1' }));
    component.chooseKind('chart');
    expect([component.categoryColumn(), component.valueColumn()]).toEqual(['CustomerId', 'Country']);
    await component.confirm();
    const write = saveBoard.mock.calls[0][2] as BoardAssetWrite;
    expect(write.ifMatch).toBe('r1');
    expect(write.ifNoneMatch).toBeUndefined();
    expect(write.board.rows?.[0].cards?.[0].widget?.name).toBe('chart');
  });

  it('re-reads the board on 409 and asks again, never overwriting', async () => {
    const component = fixture.componentInstance;
    component.chooseTarget('board-sales');
    await vi.waitFor(() => expect(component.loaded()?.revision).toBe('r1'));
    saveBoard.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 409 })));
    const changed: Board = { ...sales, title: 'Sales (edited)' };
    readBoard.mockReturnValueOnce(of({ board: changed, revision: 'r3' })).mockReturnValueOnce(of({ board: changed, revision: 'r3' }));
    await component.confirm();
    expect(saveBoard).toHaveBeenCalledTimes(1);
    expect(navigate).not.toHaveBeenCalled();
    expect(component.error()).toContain('changed since you opened it');
    expect(component.loaded()).toEqual({ board: changed, revision: 'r3' });
    await component.confirm();
    expect((saveBoard.mock.calls[1][2] as BoardAssetWrite).ifMatch).toBe('r3');
    expect((saveBoard.mock.calls[1][2] as BoardAssetWrite).board.title).toBe('Sales (edited)');
  });

  it('keeps the operation of a failed write for its retry, and mints a new board id after a 409 on create', async () => {
    const component = fixture.componentInstance;
    component.newTitle.set('Sales');
    saveBoard.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 500 })));
    await component.confirm();
    expect(component.error()).toContain('could not be saved');
    saveBoard.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 409 })));
    readBoard.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 404 })));
    await component.confirm();
    const [first, second] = saveBoard.mock.calls.map((call) => call[2] as BoardAssetWrite);
    expect(second.operationId).toBe(first.operationId);
    expect(component.error()).toContain('already exists');
    await component.confirm();
    const third = saveBoard.mock.calls[2][2] as BoardAssetWrite;
    expect(third.board.id).not.toBe(first.board.id);
  });

  it('offers no chart without result columns and reports an unreadable board', async () => {
    fixture.componentRef.setInput('columns', []);
    const component = fixture.componentInstance;
    component.chooseKind('chart');
    expect(component.kind()).toBe('table');
    readBoard.mockReturnValueOnce(throwError(() => new Error('nope')));
    component.chooseTarget('board-sales');
    await vi.waitFor(() => expect(component.error()).toContain('could not be read'));
    expect(component.canConfirm()).toBe(false);
  });

  it('still offers a new dashboard when the board list cannot load', async () => {
    const boards$ = new Subject<never>();
    TestBed.inject(ProjectAssetsApiService).boards = () => boards$.asObservable();
    fixture.componentRef.setInput('environment', 'qa');
    fixture.detectChanges();
    boards$.error(new Error('offline'));
    await vi.waitFor(() => expect(fixture.componentInstance.boardsError()).toContain('could not be loaded'));
  });

  it('treats a 409 on a replayed write whose board already holds this card as saved', async () => {
    const component = fixture.componentInstance;
    component.newTitle.set('Sales');
    saveBoard.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 0 })));
    await component.confirm();
    const first = saveBoard.mock.calls[0][2] as BoardAssetWrite;
    saveBoard.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 409 })));
    readBoard.mockReturnValueOnce(of({ board: first.board, revision: 'r1' }));
    await component.confirm();
    expect((saveBoard.mock.calls[1][2] as BoardAssetWrite).operationId).toBe(first.operationId);
    expect(navigate).toHaveBeenCalledWith(`/space/space1/store/firestore/project/project1/board/${first.board.id}?environment=dev&env=dev`);
  });

  it('shows the server reason when the save is refused', async () => {
    const component = fixture.componentInstance;
    component.newTitle.set('Sales');
    saveBoard.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 403, error: { error: 'Only owners and contributors can save boards' } })));
    await component.confirm();
    expect(component.error()).toBe('The dashboard was not saved: Only owners and contributors can save boards.');
    expect(navigate).not.toHaveBeenCalled();
  });
});
