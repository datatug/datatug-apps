import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { BehaviorSubject, Subject, of } from 'rxjs';
import { RandomIdService } from '@sneat/random';
import { ProjectDatabaseComponent } from './project-database.component';
import { ProjectService } from '../../services/project/project.service';
import { DatatugNavContextService } from '../../services/nav/datatug-nav-context.service';
import { DatatugNavService } from '../../services/nav/datatug-nav.service';
import { QueryEditorStateService } from '../../queries/query-editor-state-service';
import type { IProjectSummary } from '../../models/definition/project';

async function setup(getSummary: ReturnType<typeof vi.fn>) {
  const params = new BehaviorSubject(convertToParamMap({ databaseId: 'one' }));
  TestBed.configureTestingModule({ providers: [
    { provide: ActivatedRoute, useValue: { paramMap: params, snapshot: { paramMap: params.value } } },
    { provide: DatatugNavContextService, useValue: { currentProject: of({ ref: { storeId: 'github.com', projectId: 'repo@owner@folder' } }) } },
    { provide: ProjectService, useValue: { getSummary } },
    { provide: QueryEditorStateService, useValue: {} },
    { provide: DatatugNavService, useValue: {} },
    { provide: RandomIdService, useValue: {} },
  ] });
  TestBed.overrideComponent(ProjectDatabaseComponent, { set: { imports: [], template: '' } });
  const fixture = TestBed.createComponent(ProjectDatabaseComponent);
  await fixture.whenStable();
  return { fixture, params, component: fixture.componentInstance };
}
describe('project database load lifetime', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('settles an unavailable project instead of waiting indefinitely', async () => {
    const { component } = await setup(vi.fn(() => of(undefined)));
    expect(component.loading()).toBe(false);
    expect(component.error()).toContain('Project details are unavailable');
  });
  it('cancels a superseded summary and never opens its database using the new controller', async () => {
    const requests: Subject<IProjectSummary | undefined>[] = [];
    const fetcher = vi.fn<typeof fetch>(async () => Response.json({ id: 'two', capabilities: { tugql: true }, collections: [] }));
    vi.stubGlobal('fetch', fetcher);
    const { fixture, params, component } = await setup(vi.fn(() => { const request = new Subject<IProjectSummary | undefined>(); requests.push(request); return request; }));
    params.next(convertToParamMap({ databaseId: 'two' }));
    await fixture.whenStable();
    expect(requests[0].observed).toBe(false);
    const summary: IProjectSummary = { id: 'p', title: 'Project', access: 'public', databases: ['one','two'].map(id => ({ id, connectionId: id, ovdb: { baseUrl: 'https://public.example', databaseId: id } })) };
    requests[0].next(summary);
    requests[1].next(summary);
    await fixture.whenStable();
    expect(fetcher).toHaveBeenCalledOnce();
    expect(fetcher.mock.calls[0][0]).toBe('https://public.example/v1/databases/two');
    await vi.waitFor(() => expect(component.connection()?.databaseId).toBe('two'));
  });
});
