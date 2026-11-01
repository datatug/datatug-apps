import { TestBed } from '@angular/core/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { By } from '@angular/platform-browser';
import {
  ActivatedRoute,
  convertToParamMap,
  provideRouter,
  RouterLink,
  Router,
} from '@angular/router';
import { SneatAuthStateService } from '@sneat/auth-core';
import { AgentContextService } from '@sneat/datatug-semantic';
import { BehaviorSubject, of, Subject } from 'rxjs';
import { IProjectRef } from '../core/project-context';
import { DatatugNavContextService } from '../services/nav/datatug-nav-context.service';
import { DetectiveClientService } from './detective-client.service';
import { DetectiveState } from './models';
import { ScenarioDetailPageComponent } from './scenario-detail-page.component';
import {
  ProjectLifecycleService,
  ProjectLifecycleResult,
} from '../project/lifecycle/project-lifecycle.service';

const state: DetectiveState = {
  checks: [],
  validators: [],
  queryValidators: [],
  cases: [],
  runs: [],
  scenarios: [
    {
      id: 'invoice-review',
      title: 'Review invoice totals',
      description: 'Investigate a mismatched invoice.',
      version: 2,
      inputs: [
        {
          name: 'invoice_id',
          type: 'string',
          cardinality: 'scalar',
          required: true,
        },
      ],
      steps: [{ id: 'find-invoice', kind: 'query', ref: 'invoice-by-id' }],
    },
  ],
  runsHasMore: false,
  capabilities: {
    localOnly: false,
    canRead: true,
    canWrite: false,
    canRun: false,
    maxRows: 500,
    maxFanout: 100,
  },
};

describe('ScenarioDetailPageComponent', () => {
  const params = new BehaviorSubject(
    convertToParamMap({ scenarioId: 'invoice-review' }),
  );
  const response = new Subject<DetectiveState>();
  const client = { state: vi.fn(() => response.asObservable()) };
  const lifecycle = {
    manage:
      vi.fn<
        (...args: unknown[]) => Promise<ProjectLifecycleResult | undefined>
      >(),
  };
  const project = new BehaviorSubject({
    ref: {
      storeId: 'firestore',
      spaceID: 'space-1',
      projectId: 'project-1',
    } as IProjectRef,
  });

  beforeEach(async () => {
    params.next(convertToParamMap({ scenarioId: 'invoice-review' }));
    project.next({
      ref: {
        storeId: 'firestore',
        spaceID: 'space-1',
        projectId: 'project-1',
      },
    });
    client.state.mockClear();
    lifecycle.manage.mockReset().mockResolvedValue(undefined);
    await TestBed.configureTestingModule({
      imports: [ScenarioDetailPageComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        { provide: DetectiveClientService, useValue: client },
        { provide: ProjectLifecycleService, useValue: lifecycle },
        {
          provide: DatatugNavContextService,
          useValue: {
            currentProject: project,
            currentEnv: of(undefined),
          },
        },
        {
          provide: AgentContextService,
          useValue: {
            contextFor: () => ({ securityContextId: () => 'session-1' }),
          },
        },
        {
          provide: SneatAuthStateService,
          useValue: { authState: of({ user: { uid: 'actor-1' } }) },
        },
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: { paramMap: params.value },
            paramMap: params.asObservable(),
          },
        },
      ],
    }).compileComponents();
  });

  it('opens an archived Scenario by cold URL without losing its saved steps or references', async () => {
    const fixture = TestBed.createComponent(ScenarioDetailPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    response.next({
      ...state,
      scenarios: state.scenarios.map((item) => ({ ...item, archived: true })),
    });
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const page = fixture.componentInstance as unknown as {
      scenario(): DetectiveState['scenarios'][number] | undefined;
    };
    expect(page.scenario()?.archived).toBe(true);
    expect(page.scenario()?.steps).toEqual(state.scenarios[0].steps);
    expect(page.scenario()?.title).toBe('Review invoice totals');
    expect(fixture.nativeElement.textContent).toContain(
      'Existing links and references remain available',
    );
  });
  it('loads a cold URL by Scenario ID and displays the saved manual steps', async () => {
    const fixture = TestBed.createComponent(ScenarioDetailPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(client.state).toHaveBeenCalledOnce();
    response.next(state);
    fixture.detectChanges();
    const page = fixture.componentInstance as unknown as {
      scenario(): DetectiveState['scenarios'][number] | undefined;
    };
    expect(page.scenario()).toEqual(state.scenarios[0]);
    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Investigate a mismatched invoice');
    expect(text).toContain('1 manual step');
    expect(text).toContain('Apply it from a compatible Case');
  });

  it('refreshes a cached Scenario detail on re-entry after its editor saves a newer version', async () => {
    const refreshed = new Subject<DetectiveState>();
    client.state
      .mockImplementationOnce(() => of(state))
      .mockImplementationOnce(() => refreshed);
    const fixture = TestBed.createComponent(ScenarioDetailPageComponent);
    const page = fixture.componentInstance as unknown as {
      ionViewWillEnter?: () => void;
      scenario(): DetectiveState['scenarios'][number] | undefined;
    };
    page.ionViewWillEnter?.();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(page.scenario()?.version).toBe(2);
    // Ionic keeps this detail instance while the existing Scenario editor saves.
    // Returning to the same URL must perform a new owning read, not reuse v2.
    page.ionViewWillEnter?.();
    await fixture.whenStable();
    expect(client.state).toHaveBeenCalledTimes(2);
    expect(page.scenario()).toBeUndefined();
    refreshed.next({
      ...state,
      scenarios: [
        {
          ...state.scenarios[0],
          title: 'Review invoice totals edited',
          version: 3,
        },
      ],
    });
    await fixture.whenStable();
    expect(page.scenario()?.version).toBe(3);
    expect(fixture.nativeElement.querySelector('h1')?.textContent).toContain(
      'Review invoice totals edited',
    );
  });

  it('shows a missing Scenario without treating its ID as a Case', async () => {
    params.next(convertToParamMap({ scenarioId: 'missing' }));
    const fixture = TestBed.createComponent(ScenarioDetailPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    response.next(state);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain(
      'Scenario missing was not found',
    );
    expect(fixture.nativeElement.textContent).toContain('Back to Detective');
  });

  it('opens usage review only for the successfully loaded current Scenario', async () => {
    const fixture = TestBed.createComponent(ScenarioDetailPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    const page = fixture.componentInstance as unknown as {
      manageScenario(): Promise<void>;
    };
    await page.manageScenario();
    expect(lifecycle.manage).not.toHaveBeenCalled();
    response.next({
      ...state,
      scenarios: [...state.scenarios, { ...state.scenarios[0], id: 'other' }],
    });
    await fixture.whenStable();
    const button = fixture.nativeElement.querySelector(
      'ion-button[title="Manage Scenario"]',
    ) as HTMLElement | null;
    expect(button).not.toBeNull();
    button?.click();
    await fixture.whenStable();
    expect(lifecycle.manage).toHaveBeenCalledWith(
      project.value.ref,
      { kind: 'scenario', id: 'invoice-review' },
      'Review invoice totals',
      expect.objectContaining({ scopeCurrent: expect.any(Function) }),
    );
    params.next(convertToParamMap({ scenarioId: 'other' }));
    await page.manageScenario();
    expect(lifecycle.manage).toHaveBeenCalledTimes(1);
  });

  it('retries a failed scoped read and renders the saved Scenario asynchronously', async () => {
    const first = new Subject<DetectiveState>(),
      second = new Subject<DetectiveState>();
    client.state
      .mockImplementationOnce(() => first)
      .mockImplementationOnce(() => second);
    const fixture = TestBed.createComponent(ScenarioDetailPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    first.error(new Error('unavailable'));
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('Retry');
    (fixture.componentInstance as unknown as { retry(): void }).retry();
    await fixture.whenStable();
    expect(client.state).toHaveBeenCalledTimes(2);
    second.next(state);
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain(
      'Review invoice totals',
    );
  });

  it('does not navigate after a modal result belongs to a replaced route', async () => {
    const fixture = TestBed.createComponent(ScenarioDetailPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    response.next(state);
    await fixture.whenStable();
    let finish!: (result: ProjectLifecycleResult) => void;
    lifecycle.manage.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const navigate = vi
      .spyOn(TestBed.inject(Router), 'navigateByUrl')
      .mockResolvedValue(true);
    const page = fixture.componentInstance as unknown as {
      manageScenario(): Promise<void>;
    };
    const pending = page.manageScenario();
    await page.manageScenario();
    expect(lifecycle.manage).toHaveBeenCalledTimes(1);
    params.next(convertToParamMap({ scenarioId: 'other' }));
    finish({ refresh: true, action: 'archive' });
    await pending;
    expect(navigate).not.toHaveBeenCalled();
    const options = lifecycle.manage.mock.calls[0][3] as {
      scopeCurrent(): boolean;
    };
    expect(options.scopeCurrent()).toBe(false);
  });

  it('keeps qualified local context on the Back to Detective link', async () => {
    project.next({
      ref: {
        storeId: 'http-localhost:8989',
        projectId: 'demo',
        projectApi: 'local',
        branch: 'feature/demo',
      },
    });
    params.next(convertToParamMap({ scenarioId: 'missing' }));
    const fixture = TestBed.createComponent(ScenarioDetailPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    response.next(state);
    fixture.detectChanges();
    const back = fixture.debugElement.query(By.directive(RouterLink));
    const tree = back?.injector.get(RouterLink).urlTree;
    expect(tree?.root.children['primary'].segments.at(-1)?.path).toBe(
      'detective',
    );
    expect(tree?.queryParams).toEqual({
      projectApi: 'local',
      branch: 'feature/demo',
    });
  });

  it('ignores an old response after navigating to another Scenario', async () => {
    const oldResponse = new Subject<DetectiveState>();
    const newResponse = new Subject<DetectiveState>();
    client.state
      .mockImplementationOnce(() => oldResponse.asObservable())
      .mockImplementationOnce(() => newResponse.asObservable());
    const fixture = TestBed.createComponent(ScenarioDetailPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    params.next(convertToParamMap({ scenarioId: 'second-review' }));
    fixture.detectChanges();
    await fixture.whenStable();
    expect(client.state).toHaveBeenCalledTimes(2);
    oldResponse.next(state);
    newResponse.next({
      ...state,
      scenarios: [
        { ...state.scenarios[0], id: 'second-review', title: 'Second review' },
      ],
    });
    fixture.detectChanges();
    const page = fixture.componentInstance as unknown as {
      scenario(): DetectiveState['scenarios'][number] | undefined;
    };
    expect(page.scenario()?.title).toBe('Second review');
  });
  it('offers the existing editor from a cold writable Cloud Scenario without granting run permission', async () => {
    const fixture = TestBed.createComponent(ScenarioDetailPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    response.next({
      ...state,
      capabilities: { ...state.capabilities, canWrite: true, canRun: false },
    });
    await fixture.whenStable();
    const edit = fixture.debugElement
      .queryAll(By.directive(RouterLink))
      .find(
        (element) =>
          element.nativeElement.textContent.trim() === 'Edit Scenario',
      );
    expect(edit).toBeDefined();
    const tree = edit?.injector.get(RouterLink).urlTree;
    expect(tree?.queryParams['editScenario']).toBe('invoice-review');
    expect(tree?.root.children['primary'].segments.at(-1)?.path).toBe(
      'detective',
    );
    const page = fixture.componentInstance as unknown as {
      canEdit(): boolean;
      state(): DetectiveState;
    };
    expect(page.canEdit()).toBe(true);
    expect(page.state().capabilities.canRun).toBe(false);
    response.next(state);
    await fixture.whenStable();
    expect(page.canEdit()).toBe(false);
  });
});
