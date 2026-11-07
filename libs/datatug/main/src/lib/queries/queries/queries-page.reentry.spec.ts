import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import {
  ActivatedRoute,
  convertToParamMap,
  provideRouter,
} from '@angular/router';
import { BehaviorSubject, of, Subject } from 'rxjs';
import { QueriesPageComponent } from './queries-page.component';
import { ProjectQueriesPreviewComponent } from '../../pages/signed-in/project/project-queries-preview.component';
import { QueriesService } from '../queries.service';
import { ProjectContextService } from '../../services/project/project-context.service';
import { DatatugNavContextService } from '../../services/nav/datatug-nav-context.service';
import { DatatugNavService } from '../../services/nav/datatug-nav.service';
import { ProjectLifecycleService } from '../../project/lifecycle/project-lifecycle.service';
import { IQueryFolder, QueryType } from '../../models/definition/query-def';
import { IProjectContext } from '../../nav/nav-models';
import { provideMockErrorLogger } from '../../testing/error-logger.spec-helper';
import { QueriesTabComponent } from './queries-tab.component';

const ref = { storeId: 'firestore', spaceID: 'space', projectId: 'copy' };
const item = (id: string) => ({
  id,
  title: id,
  request: { queryType: QueryType.SQL, text: 'select 1' },
});
const before: IQueryFolder = {
  id: '~',
  items: [item('Artists existing')],
  folders: [],
};
const restored: IQueryFolder = {
  ...before,
  items: [...(before.items ?? []), item('Artists restored')],
};

async function render(folderView = false) {
  const initial = new Subject<IQueryFolder>();
  const later = new Subject<IQueryFolder>();
  let sharedReads = 0;
  const getQueriesFolder = vi.fn<QueriesService['getQueriesFolder']>(
    (...args) => {
      if (args[2] === 'personal') return of({ id: '~', items: [] });
      return ++sharedReads === 1 ? initial : later;
    },
  );
  const project = new BehaviorSubject<IProjectContext>({ ref });
  await TestBed.configureTestingModule({
    imports: [QueriesPageComponent],
    providers: [
      provideRouter([]),
      provideMockErrorLogger(),
      {
        provide: ActivatedRoute,
        useValue: {
          queryParamMap: of(
            convertToParamMap(folderView ? { view: 'folders' } : {}),
          ),
          fragment: of(null),
          snapshot: { queryParamMap: convertToParamMap({}) },
        },
      },
      { provide: QueriesService, useValue: { getQueriesFolder } },
      {
        provide: DatatugNavContextService,
        useValue: { currentProject: project },
      },
      { provide: DatatugNavService, useValue: {} },
      { provide: ProjectLifecycleService, useValue: { manage: vi.fn() } },
    ],
  }).compileComponents();
  const context = TestBed.inject(ProjectContextService);
  context.setCurrent(ref);
  const fixture = TestBed.createComponent(QueriesPageComponent);
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.componentInstance.ionViewWillEnter();
  initial.next(before);
  await fixture.whenStable();
  return {
    fixture,
    initial,
    later,
    getQueriesFolder,
    context,
    project,
    reads: () => sharedReads,
  };
}

it('refreshes the retained real All list after an external Restore without changing project or losing filter/sort', async () => {
  const { fixture, later, reads } = await render();
  const preview = fixture.debugElement.query(
    By.directive(ProjectQueriesPreviewComponent),
  ).componentInstance as ProjectQueriesPreviewComponent;
  expect(reads()).toBe(1); // Initial entry must not duplicate the input-driven read.
  preview.filter.set('Artists');
  const state = preview as unknown as {
    sortOrder: { set(value: string): void; (): string };
    sortDirection: { set(value: 'asc' | 'desc'): void; (): string };
    allQueries(): unknown[];
  };
  state.sortOrder.set('name');
  state.sortDirection.set('desc');
  await fixture.whenStable();
  fixture.componentInstance.ionViewDidLeave();
  fixture.componentInstance.ionViewWillEnter();
  await fixture.whenStable();
  expect(reads()).toBe(2);
  later.next(restored); // Real child publication after rendering, without detectChanges.
  await fixture.whenStable();
  expect(fixture.nativeElement.textContent).toContain('Artists restored');
  expect(state.allQueries()).toHaveLength(2);
  expect(preview.filter()).toBe('Artists');
  expect(state.sortOrder()).toBe('name');
  expect(state.sortDirection()).toBe('desc');
});

it('does not reload the previous project while its child input awaits the new context, or publish its late response', async () => {
  const { fixture, initial, later, context, reads } = await render();
  fixture.componentInstance.ionViewDidLeave();
  context.setCurrent({ ...ref, projectId: 'other' });
  fixture.componentInstance.ionViewWillEnter();
  expect(reads()).toBe(1); // No old-ref reentry request before the new input is bound.
  await fixture.whenStable();
  expect(reads()).toBe(2);
  initial.next(restored);
  later.next({ id: '~', items: [item('Other project')] });
  await fixture.whenStable();
  expect(fixture.nativeElement.textContent).toContain('Other project');
  expect(fixture.nativeElement.textContent).not.toContain('Artists restored');
});

it('refreshes the retained real folder list while preserving its folder filter', async () => {
  const { fixture, later, reads } = await render(true);
  const tab = fixture.debugElement.query(By.directive(QueriesTabComponent))
    .componentInstance as QueriesTabComponent;
  tab.filter = 'Artists';
  const path = tab.currentFolder.path;
  fixture.componentInstance.ionViewDidLeave();
  fixture.componentInstance.ionViewWillEnter();
  await fixture.whenStable();
  expect(reads()).toBe(2);
  later.next(restored);
  await fixture.whenStable();
  expect(fixture.nativeElement.textContent).toContain('Artists restored');
  expect(tab.filter).toBe('Artists');
  expect(tab.currentFolder.path).toBe(path);
});
