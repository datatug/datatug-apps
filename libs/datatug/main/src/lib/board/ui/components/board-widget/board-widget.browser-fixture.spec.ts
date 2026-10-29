import { CUSTOM_ELEMENTS_SCHEMA, PLATFORM_ID, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { SneatAuthStateService } from '@sneat/auth-core';
import { BehaviorSubject, of } from 'rxjs';
import { BoardPresentationSelection } from '../../../core/board-presentation-selection';
import { TutorialBoardRuntime } from '../../../core/tutorial-board-runtime';
import { DatatugNavContextService } from '../../../../services/nav/datatug-nav-context.service';
import { QueriesService } from '../../../../queries/queries.service';
import { QueryDispatchService } from '../../../../queries/query-dispatch.service';
import type { QueryConnectionDescriptor, QueryDispatchRequest } from '../../../../queries/query-dispatch';
import { QueryType } from '../../../../models/definition/query-def';
import { BoardWidgetComponent } from './board-widget.component';

// REQ browser-execution-target (board widgets) / AC add-to-dashboard: on a DataTug Cloud board, a widget whose saved
// TugQL query targets a pinned browser SQLite fixture runs in browser-sqlite by itself, with no hosted applied context.
const ref = { storeId: 'firestore', spaceID: 'space1', projectId: 'project1' };
const chinook: QueryConnectionDescriptor = { id: 'chinook-sqlite', storage: 'sqlite', environments: ['dev'],
  fixtureSha256: 'a'.repeat(64), browserFixture: { url: '/assets/showcase/chinook.sqlite', bytes: 1007616 } };
const customers = { id: 'Customers', title: 'Customers', connectionId: 'chinook-sqlite',
  request: { queryType: QueryType.TugQL, text: 'from:\n  name: "Customer"\nlimit: 100\n' } };
const widget = { name: 'SQL', data: { sql: { queryId: 'Customers' } } };
const board = { id: 'board-sales', title: 'Sales', rows: [{ cards: [{ id: 'card-1', title: 'Customers', widget }] }] };
const rows = {
  runtime: 'browser-sqlite' as const, complete: true, hasMore: false, truncated: false,
  recordset: { columns: [{ name: 'CustomerId', type: 'integer' }], rows: [[{ type: 'integer' as const, value: '1' }]] },
  limitations: [], bindingsApplied: [], provenance: { source: 'chinook', queryId: 'Customers', mode: 'snapshot' as const, observedAt: '2026-10-29T00:00:00Z' },
};

describe('BoardWidgetComponent on a DataTug Cloud board with a pinned browser fixture', () => {
  let fixture: ComponentFixture<BoardWidgetComponent>;
  let run: ReturnType<typeof vi.fn<(request: QueryDispatchRequest) => Promise<typeof rows>>>;
  let catalog: ReturnType<typeof vi.fn>;
  beforeEach(async () => {
    run = vi.fn<(request: QueryDispatchRequest) => Promise<typeof rows>>(async () => rows);
    catalog = vi.fn(async () => [chinook]);
    await TestBed.configureTestingModule({
      imports: [BoardWidgetComponent],
      providers: [
        TutorialBoardRuntime, BoardPresentationSelection, provideRouter([]),
        { provide: PLATFORM_ID, useValue: 'server' },
        { provide: DatatugNavContextService, useValue: { currentProject: new BehaviorSubject(undefined), currentEnv: of(undefined) } },
        { provide: SneatAuthStateService, useValue: { authState: of({ status: 'authenticated', user: { uid: 'owner' } }) } },
        { provide: QueriesService, useValue: { getQuery: () => of(customers) } },
        { provide: QueryDispatchService, useValue: {
          executeHeld: async (request: QueryDispatchRequest) => ({ result: await run(request) }),
          runtimeRevision: signal(0).asReadonly(),
          availableWorkingCopies: async () => [],
          connectionCatalog: catalog,
        } },
      ],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
    }).compileComponents();
    fixture = TestBed.createComponent(BoardWidgetComponent);
    fixture.componentRef.setInput('projectRef', ref);
    fixture.componentRef.setInput('boardId', board.id);
    fixture.componentRef.setInput('cardId', 'card-1');
    fixture.componentRef.setInput('widgetDef', widget);
    fixture.componentRef.setInput('readBoardForRun', () => of(board));
    fixture.componentRef.setInput('boardContext', { mode: 'view', parameters: {}, environment: 'dev', executionTarget: { kind: 'hosted-cloud' } });
  });

  it('runs the widget by itself in browser-sqlite, without hosted applied context', async () => {
    fixture.detectChanges();
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    const request = run.mock.calls[0][0] as QueryDispatchRequest;
    expect(request.target).toEqual({ kind: 'browser-sqlite' });
    expect(request.operationId).toBeUndefined();
    expect(request.principal).toBeUndefined();
    expect(request.evidence).toBeUndefined();
    await vi.waitFor(() => expect(fixture.componentInstance.result()?.recordset.rows).toHaveLength(1));
    expect(fixture.componentInstance.projectRuntimeLabel()).toBe('Browser SQLite (pinned snapshot)');
    expect(catalog).toHaveBeenCalledWith(expect.objectContaining({ projectRef: ref }));
  });

  it('ignores the hosted board\'s applied evidence selection instead of refusing to run', async () => {
    fixture.componentRef.setInput('boardContext', { mode: 'view', parameters: {}, environment: 'dev',
      executionTarget: { kind: 'hosted-cloud' }, evidenceSelection: { environment: 'prod' } });
    fixture.detectChanges();
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    expect(run.mock.calls[0][0].evidence).toBeUndefined();
    expect(fixture.componentInstance.runError()).toBeUndefined();
  });

  it('keeps the hosted target and waits for an explicit Run when the connection has no pinned fixture', async () => {
    catalog.mockResolvedValue([{ ...chinook, browserFixture: undefined }]);
    fixture.detectChanges();
    await vi.waitFor(() => expect(catalog).toHaveBeenCalled());
    await fixture.whenStable();
    expect(fixture.componentInstance.browserFixtureTarget()).toBe(false);
    expect(fixture.componentInstance.effectiveExecutionTarget()).toEqual({ kind: 'hosted-cloud' });
    expect(run).not.toHaveBeenCalled();
    expect(fixture.componentInstance.projectRuntimeLabel()).toBe('Shared cloud');
  });

  it('fails closed when the catalog cannot be read: Run checks again and never uses the hosted target', async () => {
    catalog.mockRejectedValue(new Error('offline'));
    fixture.detectChanges();
    await vi.waitFor(() => expect(fixture.componentInstance.browserFixtureTargetFailed()).toBe(true));
    await fixture.componentInstance.run();
    expect(run).not.toHaveBeenCalled();
    expect(fixture.componentInstance.runError()).toBe('This widget’s database could not be checked. Try Run again.');
    catalog.mockResolvedValue([chinook]);
    await fixture.componentInstance.run();
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    expect(run.mock.calls[0][0].target).toEqual({ kind: 'browser-sqlite' });
  });

  it('does not consult the catalog outside a hosted Cloud board', async () => {
    fixture.componentRef.setInput('boardContext', { mode: 'view', parameters: {}, environment: 'dev' });
    fixture.detectChanges();
    await fixture.whenStable();
    expect(catalog).not.toHaveBeenCalled();
    expect(fixture.componentInstance.browserFixtureTarget()).toBe(false);
  });
});
