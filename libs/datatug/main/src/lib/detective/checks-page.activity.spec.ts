import { TestBed } from '@angular/core/testing';
import {
  ActivatedRoute,
  convertToParamMap,
  provideRouter,
} from '@angular/router';
import { SneatAuthStateService } from '@sneat/auth-core';
import { AgentContextService } from '@sneat/datatug-semantic';
import type { WalkthroughActivity } from '@datatug/product-profiles/tab-runtime';
import { BehaviorSubject, of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { ChecksPageComponent } from './checks-page.component';
import { DetectiveClientService } from './detective-client.service';
import { DatatugNavContextService } from '../services/nav/datatug-nav-context.service';
import { ProjectService } from '../services/project/project.service';
import { QueriesService } from '../queries/queries.service';
import { SessionContextApiService } from '../session-context/session-context-api.service';
import { RetainedEvidenceApiService } from '../evidence/retained-evidence-api.service';
import { type CheckDefinition, type CheckRun, type DetectiveState } from './models';
import { ProductActivityService } from '../services/product-activity.service';

const ref = {
  storeId: 'firestore',
  spaceID: 'fixture-space',
  projectId: 'fixture-project',
};

const check: CheckDefinition = {
  id: 'request-received',
  title: 'Request received',
  version: 1,
  updatedAt: '0001-01-01T00:00:00Z',
  inputs: [
    {
      name: 'order_id',
      type: 'integer',
      cardinality: 'scalar',
      required: true,
    },
  ],
  steps: [],
};

const run = (overrides: Partial<CheckRun> = {}): CheckRun => ({
  id: 'run-1',
  kind: 'check',
  definition: check,
  dependencies: [],
  publishedValidators: [],
  queryValidators: [],
  inputNames: ['order_id'],
  steps: [],
  actor: 'sarah',
  checkId: check.id,
  environment: 'demo',
  executionStatus: 'completed',
  outcome: 'pass',
  startedAt: '2026-10-20T00:00:00Z',
  durationMs: 4,
  checkInvocations: 1,
  queryExecutions: 0,
  ...overrides,
});

const state: DetectiveState = {
  checks: [check],
  cases: [],
  runs: [],
  runsHasMore: false,
  validators: [],
  queryValidators: [],
  scenarios: [],
  environments: ['demo'],
  capabilities: {
    localOnly: false,
    canRead: true,
    canRun: true,
    canWrite: true,
    maxRows: 0,
    maxFanout: 0,
  },
};

describe('ChecksPage product activity publications', () => {
  async function runCheck(
    runOverride: Partial<CheckRun>,
  ): Promise<WalkthroughActivity[]> {
    const client = {
      state: vi.fn(() => of(state)),
      action: vi.fn(() => of({ receipt: 'op-1', run: run(runOverride) })),
      projectIncidents: vi.fn(() => of({ incidents: [] })),
    };
    await TestBed.configureTestingModule({
      imports: [ChecksPageComponent],
      providers: [
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: {
              paramMap: convertToParamMap({ checkId: check.id }),
              queryParamMap: convertToParamMap({}),
            },
            paramMap: new BehaviorSubject(
              convertToParamMap({ checkId: check.id }),
            ),
            queryParamMap: of(convertToParamMap({})),
          },
        },
        { provide: DetectiveClientService, useValue: client },
        { provide: ProjectService, useValue: {} },
        { provide: QueriesService, useValue: { getQuery: vi.fn() } },
        { provide: SessionContextApiService, useValue: {} },
        {
          provide: RetainedEvidenceApiService,
          useValue: { read: vi.fn() },
        },
        {
          provide: DatatugNavContextService,
          useValue: {
            currentProject: of({ ref }),
            currentEnv: of({ id: 'demo' }),
          },
        },
        {
          provide: SneatAuthStateService,
          useValue: {
            authState: new BehaviorSubject({
              status: 'authenticated' as const,
              user: { uid: 'sarah' },
            }),
          },
        },
        { provide: AgentContextService, useValue: {} },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(ChecksPageComponent);
    const seen: WalkthroughActivity[] = [];
    TestBed.inject(ProductActivityService).subscribe((activity) =>
      seen.push(activity),
    );
    fixture.detectChanges();
    await fixture.whenStable();
    const input = fixture.nativeElement.querySelector(
      'ion-textarea[aria-label="Order ID"]',
    );
    input.dispatchEvent(
      new CustomEvent('ionInput', { detail: { value: '11045' } }),
    );
    const action = Array.from(
      fixture.nativeElement.querySelectorAll(
        'ion-button',
      ) as NodeListOf<HTMLElement>,
    ).find((button) => button.textContent?.trim() === 'Run Check');
    action?.click();
    await vi.waitFor(() => expect(client.action).toHaveBeenCalledOnce());
    await fixture.whenStable();
    fixture.destroy();
    return seen;
  }

  it('publishes the admitted Check ID and outcome after a completed run', async () => {
    const seen = await runCheck({ checkId: 'actual-admitted-check', outcome: 'pass' });
    expect(seen).toEqual([
      {
        signal: 'route.loaded',
        project: ref,
        routeKind: 'check',
        assetIds: [check.id],
      },
      {
        signal: 'check.completed',
        project: ref,
        checkId: 'actual-admitted-check',
        outcome: 'pass',
      },
    ]);
  });

  it('publishes a fail outcome too', async () => {
    const seen = await runCheck({ checkId: 'actual-admitted-check', outcome: 'fail' });
    expect(seen[seen.length - 1]).toEqual({
      signal: 'check.completed',
      project: ref,
      checkId: 'actual-admitted-check',
      outcome: 'fail',
    });
  });

  it('never turns an unknown outcome or a non-completed run into pass/fail', async () => {
    const unknown = await runCheck({ outcome: 'unknown' });
    expect(unknown.filter((activity) => activity.signal === 'check.completed'))
      .toEqual([]);
    TestBed.resetTestingModule();
    const failed = await runCheck({ executionStatus: 'error', outcome: 'fail' });
    expect(failed.filter((activity) => activity.signal === 'check.completed'))
      .toEqual([]);
  });
});
