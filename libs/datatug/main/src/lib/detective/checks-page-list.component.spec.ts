import { TestBed } from '@angular/core/testing';
import {
  ActivatedRoute,
  convertToParamMap,
  provideRouter,
} from '@angular/router';
import { SneatAuthStateService } from '@sneat/auth-core';
import { AgentContextService } from '@sneat/datatug-semantic';
import { BehaviorSubject, of } from 'rxjs';
import { ChecksPageComponent } from './checks-page.component';
import { DetectiveClientService } from './detective-client.service';
import { DatatugNavContextService } from '../services/nav/datatug-nav-context.service';
import { ProjectService } from '../services/project/project.service';
import { QueriesService } from '../queries/queries.service';
import { SessionContextApiService } from '../session-context/session-context-api.service';
import { RetainedEvidenceApiService } from '../evidence/retained-evidence-api.service';
import { CheckDefinition } from './models';

const ref = { storeId: 'firestore', spaceID: 's', projectId: 'p' };
const checks: CheckDefinition[] = [
  {
    id: 'b',
    title: 'Beta',
    version: 1,
    inputs: [],
    createdAt: '2026-02-01T00:00:00Z',
    steps: [
      {
        id: 's1',
        kind: 'query',
        queryId: 'orders',
        validators: [
          {
            id: 'v',
            scope: 'set',
            kind: 'row-count',
            severity: 'error',
            expected: { type: 'integer', value: '5' },
          },
        ],
      },
    ],
  },
  { id: 'a', title: 'Alpha', version: 1, inputs: [], steps: [] },
];

describe('Project Checks list card', () => {
  it('shows what each check runs and expects, filtered and sorted', async () => {
    const query = convertToParamMap({});
    await TestBed.configureTestingModule({
      imports: [ChecksPageComponent],
      providers: [
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: { paramMap: convertToParamMap({}), queryParamMap: query },
            paramMap: of(convertToParamMap({})),
            queryParamMap: of(query),
          },
        },
        {
          provide: DetectiveClientService,
          useValue: {
            state: vi.fn(() =>
              of({
                checks,
                cases: [],
                runs: [],
                validators: [],
                queryValidators: [],
                scenarios: [],
                environments: [],
                capabilities: { canRun: true, canWrite: true },
              }),
            ),
            projectIncidents: vi.fn(() => of({ incidents: [] })),
          },
        },
        { provide: ProjectService, useValue: {} },
        { provide: QueriesService, useValue: { getQuery: vi.fn() } },
        { provide: SessionContextApiService, useValue: {} },
        { provide: RetainedEvidenceApiService, useValue: { read: vi.fn() } },
        {
          provide: DatatugNavContextService,
          useValue: { currentProject: of({ ref }), currentEnv: of(undefined) },
        },
        {
          provide: SneatAuthStateService,
          useValue: {
            authState: new BehaviorSubject({ status: 'authenticated', user: { uid: 'u' } }),
          },
        },
        { provide: AgentContextService, useValue: {} },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(ChecksPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('[data-testid=project-checks-list]')).not.toBeNull();
    const titles = () => [...el.querySelectorAll('[data-testid=project-checks-list] ion-item h2')].map((e) => e.textContent?.trim());
    expect(titles()).toEqual(['Alpha', 'Beta']);
    expect(el.querySelector('[data-testid=check-targets]')?.textContent).toContain('orders');
    expect(el.querySelector('[data-testid=check-expectations]')?.textContent).toContain('row count = 5');
    const page = fixture.componentInstance as unknown as {
      sort: { set(v: string): void };
      direction: { set(v: string): void };
      search: { set(v: string): void };
    };
    page.sort.set('newest');
    page.direction.set('desc');
    fixture.detectChanges();
    expect(titles()).toEqual(['Beta', 'Alpha']);
    page.search.set('orders');
    fixture.detectChanges();
    expect(titles()).toEqual(['Beta']);
    const archivedPage = fixture.componentInstance as unknown as { state: { update(fn: (value: import('./models').DetectiveState | undefined) => import('./models').DetectiveState | undefined): void }; checks(): unknown[]; current(): CheckDefinition | undefined };
    archivedPage.state.update(value => value ? { ...value, checks: value.checks.map(check => ({ ...check, archived: true })) } : value);
    fixture.detectChanges();
    expect(titles()).toEqual([]);
    expect(archivedPage.checks()).toEqual([]);
  });
});
