import { TestBed } from '@angular/core/testing';
import type { ComponentFixture } from '@angular/core/testing';
import {
  ActivatedRoute,
  convertToParamMap,
  provideRouter,
  Router,
} from '@angular/router';
import { SneatAuthStateService } from '@sneat/auth-core';
import { AgentContextService } from '@sneat/datatug-semantic';
import { BehaviorSubject, Subject, of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { ChecksPageComponent } from './checks-page.component';
import { DetectiveClientService } from './detective-client.service';
import { DatatugNavContextService } from '../services/nav/datatug-nav-context.service';
import { ProjectService } from '../services/project/project.service';
import { QueriesService } from '../queries/queries.service';
import { SessionContextApiService } from '../session-context/session-context-api.service';
import { RetainedEvidenceApiService } from '../evidence/retained-evidence-api.service';
import type {
  CheckDefinition,
  CheckStep,
  DetectiveState,
  PublishedValidator,
  QueryValidators,
  ValidatorDefinition,
} from './models';

const ref = {
  storeId: 'firestore',
  spaceID: 'fixture-space',
  projectId: 'fixture-project',
};

const state: DetectiveState = {
  checks: [],
  validators: [],
  queryValidators: [],
  cases: [],
  runs: [],
  runsHasMore: false,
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

type SaveRequest = { readonly type: string } & Record<string, unknown>;

interface AuthoringPage {
  readonly error: () => string;
  readonly draft: () => CheckDefinition | undefined;
  readonly queryValidatorDraft: () => QueryValidators | undefined;
  readonly validatorDraft: () => PublishedValidator | undefined;
  ionViewWillEnter(): void;
  ionViewWillLeave(): void;
  startNew(): void;
  updateDraft(patch: Partial<CheckDefinition>): void;
  addStep(kind: CheckStep['kind']): void;
  updateStep(index: number, patch: Partial<CheckStep>): void;
  addValidator(stepIndex: number): void;
  updateValidator(
    stepIndex: number,
    index: number,
    patch: Partial<ValidatorDefinition>,
  ): void;
  setExpected(stepIndex: number, index: number, raw: string): void;
  save(): Promise<void>;
  editQueryValidators(): void;
  addQueryValidator(): void;
  updateQueryValidator(
    index: number,
    patch: Partial<ValidatorDefinition>,
  ): void;
  setQueryExpected(index: number, raw: string): void;
  saveQueryValidators(): Promise<void>;
  editPublished(validator: PublishedValidator): void;
  updatePublished(patch: Partial<PublishedValidator>): void;
  updatePublishedDefinition(patch: Partial<ValidatorDefinition>): void;
  setPublishedExpected(raw: string): void;
  savePublished(): Promise<void>;
  startNewPublished(): void;
  run(): Promise<void>;
  runQueryValidators(): Promise<void>;
  refresh(): Promise<void>;
  currentPublished(): PublishedValidator | undefined;
  displayedPublishedValidators(): PublishedValidator[];
}

interface Harness {
  readonly fixture: ComponentFixture<ChecksPageComponent>;
  readonly page: AuthoringPage;
  readonly authState: BehaviorSubject<{
    status: string;
    user: { uid: string };
  }>;
  readonly params: BehaviorSubject<ReturnType<typeof convertToParamMap>>;
  readonly router: Router;
  readonly client: {
    state: ReturnType<typeof vi.fn>;
    action: ReturnType<typeof vi.fn>;
    projectIncidents: ReturnType<typeof vi.fn>;
  };
  /** The exact request the page handed to the project store, if any. */
  lastRequest(): SaveRequest | undefined;
}

function responseFor(request: SaveRequest): Record<string, unknown> {
  switch (request['type']) {
    case 'save-check': {
      const check = request['check'] as CheckDefinition;
      return {
        receipt: 'op-1',
        check: { ...check, version: check.version + 1 },
      };
    }
    case 'save-query-validators':
      return {
        receipt: 'op-1',
        queryValidators: { queryId: 'orders', version: 1, validators: [] },
      };
    case 'save-validator': {
      const validator = request['validator'] as PublishedValidator;
      return {
        receipt: 'op-1',
        validator: { ...validator, version: validator.version + 1 },
      };
    }
    default:
      return { receipt: 'op-1' };
  }
}

describe('Check authoring expected values', () => {
  async function mount(
    validators: PublishedValidator[] = [],
    options: {
      cloud?: boolean;
      canWrite?: boolean;
      canRun?: boolean;
      check?: CheckDefinition;
      params?: Record<string, string>;
    } = {},
  ): Promise<Harness> {
    const authState = new BehaviorSubject({
      status: 'authenticated',
      user: { uid: 'sarah' },
    });
    const params = new BehaviorSubject(
      convertToParamMap(options.params ?? { query: 'orders' }),
    );
    const client = {
      state: vi.fn(() =>
        of({
          ...state,
          validators,
          checks: options.check ? [options.check] : [],
          capabilities: {
            ...state.capabilities,
            canWrite: options.canWrite ?? true,
            canRun: options.canRun ?? true,
          },
        }),
      ),
      action: vi.fn((_context: unknown, request: SaveRequest) =>
        of(responseFor(request)),
      ),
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
              paramMap: convertToParamMap({}),
              queryParamMap: params.value,
            },
            paramMap: new BehaviorSubject(
              convertToParamMap(
                options.check ? { checkId: options.check.id } : {},
              ),
            ),
            queryParamMap: params,
          },
        },
        { provide: DetectiveClientService, useValue: client },
        { provide: ProjectService, useValue: {} },
        {
          provide: QueriesService,
          useValue: { getQuery: vi.fn(() => of(null)) },
        },
        { provide: SessionContextApiService, useValue: {} },
        { provide: RetainedEvidenceApiService, useValue: { read: vi.fn() } },
        {
          provide: DatatugNavContextService,
          useValue: {
            currentProject: of({
              ref,
              summary: {
                id: ref.projectId,
                title: 'Project',
                access: 'private',
                dedicatedSpace: options.cloud === true,
              },
            }),
            currentEnv: of({ id: 'demo' }),
          },
        },
        { provide: SneatAuthStateService, useValue: { authState } },
        { provide: AgentContextService, useValue: {} },
      ],
    }).compileComponents();
    const router = TestBed.inject(Router);
    vi.spyOn(router, 'navigateByUrl').mockResolvedValue(true);
    const fixture = TestBed.createComponent(ChecksPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    return {
      fixture,
      authState,
      params,
      router,
      page: fixture.componentInstance as unknown as AuthoringPage,
      client,
      lastRequest: () =>
        client.action.mock.calls.at(-1)?.[1] as SaveRequest | undefined,
    };
  }

  /** A step-scoped Check draft whose single Validator is ready to author. */
  function draftWithValidator(
    page: AuthoringPage,
    kind: ValidatorDefinition['kind'],
  ): void {
    page.startNew();
    page.updateDraft({ id: 'row-count-check', title: 'Row count' });
    page.addStep('query');
    page.updateStep(0, { queryId: 'orders' });
    page.addValidator(0);
    page.updateValidator(0, 0, { scope: 'set', kind });
  }

  function stepExpected(page: AuthoringPage): ValidatorDefinition['expected'] {
    return page.draft()?.steps[0]?.validators?.[0]?.expected;
  }

  it('saves a Check row-count expectation as an integer TypedValue', async () => {
    const harness = await mount();
    draftWithValidator(harness.page, 'row-count');
    harness.page.setExpected(0, 0, '1');
    expect(harness.page.error()).toBe('');

    await harness.page.save();

    const request = harness.lastRequest();
    expect(request?.['type']).toBe('save-check');
    const check = request?.['check'] as CheckDefinition;
    expect(check.steps[0].validators?.[0].expected).toEqual({
      type: 'integer',
      value: '1',
    });
    // The hosted project store rejects a `number` row count; assert the wire.
    expect(JSON.stringify(request)).toContain(
      '"expected":{"type":"integer","value":"1"}',
    );
    harness.fixture.destroy();
  });

  it('accepts zero and the exact signed 64-bit row-count bound', async () => {
    const harness = await mount();
    draftWithValidator(harness.page, 'row-count');

    harness.page.setExpected(0, 0, '0');
    expect(stepExpected(harness.page)).toEqual({ type: 'integer', value: '0' });

    harness.page.setExpected(0, 0, '9223372036854775807');
    expect(stepExpected(harness.page)).toEqual({
      type: 'integer',
      value: '9223372036854775807',
    });
    expect(harness.page.error()).toBe('');
    harness.fixture.destroy();
  });

  it('rejects a fractional row count and clears the stale one', async () => {
    const harness = await mount();
    draftWithValidator(harness.page, 'row-count');
    harness.page.setExpected(0, 0, '3');
    expect(stepExpected(harness.page)).toEqual({ type: 'integer', value: '3' });

    harness.page.setExpected(0, 0, '1.5');

    // Nothing the field no longer shows may be saved silently.
    expect(stepExpected(harness.page)).toBeUndefined();
    expect(harness.page.error()).toMatch(/whole number/u);
    await harness.page.save();
    expect(harness.client.action).not.toHaveBeenCalled();
    harness.fixture.destroy();
  });

  it('rejects a negative row count', async () => {
    const harness = await mount();
    draftWithValidator(harness.page, 'row-count');
    harness.page.setExpected(0, 0, '2');

    harness.page.setExpected(0, 0, '-1');

    expect(stepExpected(harness.page)).toBeUndefined();
    expect(harness.page.error()).toMatch(/whole number/u);
    harness.fixture.destroy();
  });

  it('rejects a row count above the signed 64-bit bound', async () => {
    const harness = await mount();
    draftWithValidator(harness.page, 'row-count');
    harness.page.setExpected(0, 0, '2');

    harness.page.setExpected(0, 0, '9223372036854775808');

    expect(stepExpected(harness.page)).toBeUndefined();
    expect(harness.page.error()).toMatch(/at most 9223372036854775807/u);
    harness.fixture.destroy();
  });

  it('rejects a missing row count before the save request', async () => {
    const harness = await mount();
    draftWithValidator(harness.page, 'row-count');

    harness.page.setExpected(0, 0, '');
    expect(harness.page.error()).toMatch(/expected number of rows/u);

    await harness.page.save();
    expect(harness.client.action).not.toHaveBeenCalled();
    expect(harness.page.error()).toMatch(/expected number of rows/u);
    harness.fixture.destroy();
  });

  it('blocks a Check save whose row count is still a number TypedValue', async () => {
    const harness = await mount();
    draftWithValidator(harness.page, 'row-count');
    harness.page.updateValidator(0, 0, {
      expected: { type: 'number', value: 1 },
    });

    await harness.page.save();

    expect(harness.client.action).not.toHaveBeenCalled();
    expect(harness.page.error()).toMatch(
      /^Validator validator-1: A row-count expectation must be a whole number of rows\.$/u,
    );
    harness.fixture.destroy();
  });

  it('blocks a row-count save that Core would reject for row scope', async () => {
    const harness = await mount();
    harness.page.startNew();
    harness.page.updateDraft({ id: 'row-count-check', title: 'Row count' });
    harness.page.addStep('query');
    harness.page.updateStep(0, { queryId: 'orders' });
    harness.page.addValidator(0);
    harness.page.updateValidator(0, 0, { kind: 'row-count' });
    harness.page.setExpected(0, 0, '1');
    expect(stepExpected(harness.page)).toEqual({ type: 'integer', value: '1' });

    await harness.page.save();

    expect(harness.client.action).not.toHaveBeenCalled();
    expect(harness.page.error()).toMatch(
      /row-count assertion needs set scope/u,
    );
    harness.fixture.destroy();
  });

  it('saves a query-local row-count expectation as an integer TypedValue', async () => {
    const harness = await mount();
    harness.page.editQueryValidators();
    harness.page.addQueryValidator();
    harness.page.updateQueryValidator(0, { scope: 'set', kind: 'row-count' });
    harness.page.setQueryExpected(0, '3');
    expect(harness.page.error()).toBe('');

    await harness.page.saveQueryValidators();

    const request = harness.lastRequest();
    expect(request?.['type']).toBe('save-query-validators');
    const draft = request?.['queryValidators'] as QueryValidators;
    expect(draft.queryId).toBe('orders');
    expect(draft.validators[0].expected).toEqual({
      type: 'integer',
      value: '3',
    });
    expect(JSON.stringify(request)).toContain(
      '"expected":{"type":"integer","value":"3"}',
    );
    harness.fixture.destroy();
  });

  it('rejects an invalid query-local row count before the save request', async () => {
    const harness = await mount();
    harness.page.editQueryValidators();
    harness.page.addQueryValidator();
    harness.page.updateQueryValidator(0, { scope: 'set', kind: 'row-count' });
    harness.page.setQueryExpected(0, '4');
    expect(harness.page.queryValidatorDraft()?.validators[0].expected).toEqual({
      type: 'integer',
      value: '4',
    });

    harness.page.setQueryExpected(0, '2.5');
    expect(harness.page.error()).toMatch(/whole number/u);
    expect(
      harness.page.queryValidatorDraft()?.validators[0].expected,
    ).toBeUndefined();

    await harness.page.saveQueryValidators();
    expect(harness.client.action).not.toHaveBeenCalled();
    harness.fixture.destroy();
  });

  it('rejects a published validator that is not the exact current state definition', async () => {
    const validator: PublishedValidator = {
      id: 'row-count',
      title: 'Row count',
      version: 1,
      validator: {
        id: 'v',
        scope: 'set',
        kind: 'row-count',
        severity: 'error',
      },
    };
    const harness = await mount([validator]);
    harness.page.editPublished(structuredClone(validator));
    expect(harness.page.validatorDraft()).toBeUndefined();
    await harness.page.savePublished();
    expect(harness.client.action).not.toHaveBeenCalled();
    harness.page.editPublished(validator);
    expect(harness.page.validatorDraft()).toEqual(validator);
    harness.fixture.destroy();
  });

  it('saves a published row-count expectation as an integer TypedValue', async () => {
    const publishedValidator: PublishedValidator = {
      id: 'row-count',
      title: 'Row count',
      version: 0,
      validator: {
        id: 'v',
        scope: 'set',
        kind: 'row-count',
        severity: 'error',
      },
    };
    const harness = await mount([publishedValidator]);
    harness.page.editPublished(publishedValidator);
    harness.page.setPublishedExpected('4');
    expect(harness.page.error()).toBe('');

    await harness.page.savePublished();

    const request = harness.lastRequest();
    expect(request?.['type']).toBe('save-validator');
    const published = request?.['validator'] as PublishedValidator;
    expect(published.validator.expected).toEqual({
      type: 'integer',
      value: '4',
    });
    expect(JSON.stringify(request)).toContain(
      '"expected":{"type":"integer","value":"4"}',
    );
    harness.fixture.destroy();
  });

  it('rejects an invalid published row count before the save request', async () => {
    const publishedValidator: PublishedValidator = {
      id: 'row-count',
      title: 'Row count',
      version: 0,
      validator: {
        id: 'v',
        scope: 'set',
        kind: 'row-count',
        severity: 'error',
      },
    };
    const harness = await mount([publishedValidator]);
    harness.page.editPublished(publishedValidator);

    harness.page.setPublishedExpected('4');
    expect(harness.page.validatorDraft()?.validator.expected).toEqual({
      type: 'integer',
      value: '4',
    });

    harness.page.setPublishedExpected('-2');
    expect(harness.page.error()).toMatch(/whole number/u);
    expect(harness.page.validatorDraft()?.validator.expected).toBeUndefined();

    await harness.page.savePublished();
    expect(harness.client.action).not.toHaveBeenCalled();
    harness.fixture.destroy();
  });

  it('keeps number semantics for every non-row-count assertion', async () => {
    const harness = await mount();
    draftWithValidator(harness.page, 'sum-equals');

    harness.page.setExpected(0, 0, '1.5');
    expect(stepExpected(harness.page)).toEqual({ type: 'number', value: 1.5 });

    harness.page.setExpected(0, 0, '0');
    expect(stepExpected(harness.page)).toEqual({ type: 'number', value: 0 });

    // The Step editor still requires a value; the other editors clear it.
    harness.page.setExpected(0, 0, '');
    expect(harness.page.error()).toBe('Enter a finite number.');
    expect(stepExpected(harness.page)).toEqual({ type: 'number', value: 0 });

    harness.page.editQueryValidators();
    harness.page.addQueryValidator();
    harness.page.updateQueryValidator(0, { scope: 'set', kind: 'sum-equals' });
    harness.page.setQueryExpected(0, '2');
    expect(harness.page.queryValidatorDraft()?.validators[0].expected).toEqual({
      type: 'number',
      value: 2,
    });
    harness.page.setQueryExpected(0, '');
    expect(
      harness.page.queryValidatorDraft()?.validators[0].expected,
    ).toBeUndefined();
    harness.fixture.destroy();
  });

  it('converts a reused whole-number expectation when the assertion becomes row-count', async () => {
    const harness = await mount();
    draftWithValidator(harness.page, 'sum-equals');
    harness.page.updateValidator(0, 0, {
      expected: { type: 'number', value: 2 },
    });

    harness.page.updateValidator(0, 0, { kind: 'row-count' });

    expect(stepExpected(harness.page)).toEqual({ type: 'integer', value: '2' });
    await harness.page.save();
    expect(JSON.stringify(harness.lastRequest())).toContain(
      '"expected":{"type":"integer","value":"2"}',
    );
    harness.fixture.destroy();
  });

  it('keeps a reused fractional expectation and refuses to save it as a row count', async () => {
    const harness = await mount();
    draftWithValidator(harness.page, 'sum-equals');
    harness.page.updateValidator(0, 0, {
      expected: { type: 'number', value: 1.5 },
    });

    harness.page.updateValidator(0, 0, { kind: 'row-count' });

    // The value stays visible (no silent data loss) and cannot be saved.
    expect(stepExpected(harness.page)).toEqual({
      type: 'number',
      value: 1.5,
    });
    expect(harness.page.error()).toMatch(/whole number of rows/u);
    await harness.page.save();
    expect(harness.client.action).not.toHaveBeenCalled();
    harness.fixture.destroy();
  });

  it('refuses to convert an unsafe reused expectation when the assertion becomes row-count', async () => {
    const harness = await mount();
    draftWithValidator(harness.page, 'sum-equals');
    // A non-row-count expectation is parsed as an IEEE-754 number, so this
    // entry is already rounded before the assertion changes.
    harness.page.setExpected(0, 0, '9007199254740993');
    expect(stepExpected(harness.page)).toEqual({
      type: 'number',
      value: 9007199254740992,
    });

    harness.page.updateValidator(0, 0, { kind: 'row-count' });

    // The rounded number stays visible but is not turned into the integer
    // string Core accepts, so the wrong count cannot be saved as if it were
    // the one the author entered.
    expect(stepExpected(harness.page)).toEqual({
      type: 'number',
      value: 9007199254740992,
    });
    expect(harness.page.error()).toMatch(/whole number of rows/u);
    await harness.page.save();
    expect(harness.client.action).not.toHaveBeenCalled();

    // Re-entering the count in the row-count field parses the exact decimal
    // digits, so every digit reaches the project store.
    harness.page.setExpected(0, 0, '9007199254740993');
    expect(stepExpected(harness.page)).toEqual({
      type: 'integer',
      value: '9007199254740993',
    });
    expect(harness.page.error()).toBe('');

    await harness.page.save();

    const request = harness.lastRequest();
    expect(request?.['type']).toBe('save-check');
    expect(JSON.stringify(request)).toContain(
      '"expected":{"type":"integer","value":"9007199254740993"}',
    );
    expect(JSON.stringify(request)).not.toContain('9007199254740992');
    harness.fixture.destroy();
  });

  it('refuses to convert an unsafe reused published expectation on a row-count switch', async () => {
    const publishedValidator: PublishedValidator = {
      id: 'row-count',
      title: 'Row count',
      version: 0,
      validator: {
        id: 'v',
        scope: 'set',
        kind: 'sum-equals',
        severity: 'error',
        expected: { type: 'number', value: 9007199254740992 },
      },
    };
    const harness = await mount([publishedValidator]);
    harness.page.editPublished(publishedValidator);

    harness.page.updatePublishedDefinition({ kind: 'row-count' });

    expect(harness.page.validatorDraft()?.validator.expected).toEqual({
      type: 'number',
      value: 9007199254740992,
    });
    expect(harness.page.error()).toMatch(/whole number of rows/u);
    await harness.page.savePublished();
    expect(harness.client.action).not.toHaveBeenCalled();

    harness.page.setPublishedExpected('9007199254740993');
    expect(harness.page.validatorDraft()?.validator.expected).toEqual({
      type: 'integer',
      value: '9007199254740993',
    });

    await harness.page.savePublished();

    const request = harness.lastRequest();
    expect(request?.['type']).toBe('save-validator');
    expect(JSON.stringify(request)).toContain(
      '"expected":{"type":"integer","value":"9007199254740993"}',
    );
    harness.fixture.destroy();
  });

  it('converts a reused published expectation when the assertion becomes row-count', async () => {
    const publishedValidator: PublishedValidator = {
      id: 'row-count',
      title: 'Row count',
      version: 0,
      validator: {
        id: 'v',
        scope: 'set',
        kind: 'sum-equals',
        severity: 'error',
        expected: { type: 'number', value: 6 },
      },
    };
    const harness = await mount([publishedValidator]);
    harness.page.editPublished(publishedValidator);

    harness.page.updatePublishedDefinition({ kind: 'row-count' });

    expect(harness.page.validatorDraft()?.validator.expected).toEqual({
      type: 'integer',
      value: '6',
    });
    await harness.page.savePublished();
    expect(JSON.stringify(harness.lastRequest())).toContain(
      '"expected":{"type":"integer","value":"6"}',
    );
    harness.fixture.destroy();
  });

  it('converts a reused query-local expectation when the assertion becomes row-count', async () => {
    const harness = await mount();
    harness.page.editQueryValidators();
    harness.page.addQueryValidator();
    harness.page.updateQueryValidator(0, {
      scope: 'set',
      kind: 'sum-equals',
      expected: { type: 'number', value: 7 },
    });

    harness.page.updateQueryValidator(0, { kind: 'row-count' });

    expect(harness.page.queryValidatorDraft()?.validators[0].expected).toEqual({
      type: 'integer',
      value: '7',
    });
    harness.fixture.destroy();
  });

  describe('Save Check in the rendered editor', () => {
    function saveButton(
      root: HTMLElement,
    ): HTMLElement & { disabled: boolean } {
      const button = Array.from(root.querySelectorAll('ion-button')).find(
        (node) => node.textContent?.trim() === 'Save Check',
      );
      if (!button) throw new Error('Save Check is not rendered');
      return button as HTMLElement & { disabled: boolean };
    }

    it('stays disabled with the reason beside it until ID, title and a step are valid', async () => {
      const harness = await mount();
      const root = harness.fixture.nativeElement as HTMLElement;
      harness.page.startNew();
      await harness.fixture.whenStable();
      expect(saveButton(root).disabled).toBe(true);
      expect(saveButton(root).previousElementSibling?.textContent).toContain(
        'slug ID',
      );
      harness.page.updateDraft({ id: 'row-count-check', title: 'Row count' });
      await harness.fixture.whenStable();
      expect(saveButton(root).disabled).toBe(true);
      expect(saveButton(root).previousElementSibling?.textContent).toContain(
        'Add at least one step',
      );
      harness.page.addStep('query');
      await harness.fixture.whenStable();
      expect(saveButton(root).disabled).toBe(false);
    });

    it('shows a failed save next to Save Check and scrolls it into view', async () => {
      const harness = await mount();
      const root = harness.fixture.nativeElement as HTMLElement;
      const scroll = vi.fn();
      const original = HTMLElement.prototype.scrollIntoView;
      HTMLElement.prototype.scrollIntoView = scroll;
      try {
        harness.page.startNew();
        harness.page.updateDraft({ id: 'row-count-check', title: 'Row count' });
        harness.page.addStep('query');
        harness.page.updateStep(0, { queryId: 'orders' });
        harness.client.action.mockReturnValueOnce(
          throwError(() => new Error('The store refused this Check.')),
        );
        await harness.fixture.whenStable();
        saveButton(root).click();
        await vi.waitFor(() => expect(harness.page.error()).not.toBe(''));
        await harness.fixture.whenStable();
        const alert = saveButton(root).previousElementSibling as HTMLElement;
        expect(alert.getAttribute('role')).toBe('alert');
        expect(alert.textContent?.trim()).toBe(harness.page.error());
        expect(root.querySelectorAll('[role="alert"]')).toHaveLength(1);
        await vi.waitFor(() => expect(scroll).toHaveBeenCalled());
      } finally {
        HTMLElement.prototype.scrollIntoView = original;
      }
    });
  });
  async function cloudDefinitionEditor(kind: 'check' | 'validator') {
    const h = await mount([], { cloud: true, canRun: false, params: {} });
    if (kind === 'check') {
      h.page.startNew();
      h.page.updateDraft({
        id: 'row-count-check',
        title: 'Original Check',
        version: 0,
        inputs: [],
        steps: [{ id: 'rows', kind: 'query', queryId: 'orders' }],
      });
    } else {
      h.page.startNewPublished();
      h.page.updatePublished({ id: 'row-count', title: 'Original Validator' });
      h.page.updatePublishedDefinition({ field: 'CustomerId' });
    }
    return {
      h,
      draft: () =>
        kind === 'check' ? h.page.draft() : h.page.validatorDraft(),
      update: (patch: { id?: string; title?: string; version?: number }) =>
        kind === 'check'
          ? h.page.updateDraft(patch)
          : h.page.updatePublished(patch),
      save: () => (kind === 'check' ? h.page.save() : h.page.savePublished()),
    };
  }

  for (const kind of ['check', 'validator'] as const) {
    it.each(['leave', 'destroy'] as const)(
      `keeps the ${kind} draft and suppresses a late save exit after %s`,
      async (transition) => {
        const editor = await cloudDefinitionEditor(kind);
        const original = editor.draft();
        const pending = new Subject<Record<string, unknown>>();
        editor.h.client.action.mockReturnValueOnce(pending);
        const saving = editor.save();
        const request = editor.h.lastRequest();
        if (!request) throw new Error('The save was not dispatched.');
        const reads = editor.h.client.state.mock.calls.length;
        if (transition === 'destroy') editor.h.fixture.destroy();
        else {
          editor.h.page.ionViewWillLeave();
        }
        pending.next(responseFor(request));
        pending.complete();
        await saving;
        expect(editor.h.client.state.mock.calls).toHaveLength(reads);
        expect(editor.draft()).toBe(original);
        expect(editor.h.router.navigateByUrl).not.toHaveBeenCalled();
      },
    );

    it.each(['before-reentry', 'after-reentry'] as const)(
      `settles only the accepted ${kind} baseline on explicit cached re-entry when the acknowledgement arrives %s`,
      async (timing) => {
        const editor = await cloudDefinitionEditor(kind);
        const pending = new Subject<Record<string, unknown>>();
        editor.h.client.action.mockReturnValueOnce(pending);
        const saving = editor.save();
        const request = editor.h.lastRequest();
        if (!request) throw new Error('The save was not dispatched.');
        const originalPayload = structuredClone(request);
        editor.update({ title: 'Retained edits across cached return' });
        editor.h.page.ionViewWillLeave();
        if (timing === 'after-reentry') editor.h.page.ionViewWillEnter();
        pending.next(responseFor(request));
        pending.complete();
        await saving;
        expect(editor.h.router.navigateByUrl).not.toHaveBeenCalled();
        if (timing === 'before-reentry') {
          expect(editor.draft()?.version).toBe(0);
          editor.h.page.ionViewWillEnter();
        }
        expect(editor.draft()).toMatchObject({
          title: 'Retained edits across cached return',
          version: 1,
        });
        expect(request).toEqual(originalPayload);
        await editor.save();
        expect(editor.h.lastRequest()?.[kind]).toMatchObject({
          title: 'Retained edits across cached return',
          version: 1,
        });
        expect(editor.h.router.navigateByUrl).toHaveBeenCalled();
      },
    );

    it(`rejects a ${kind} refresh that finishes after the visible visit leaves`, async () => {
      const editor = await cloudDefinitionEditor(kind);
      const original = editor.draft();
      const refresh = new Subject<DetectiveState>();
      editor.h.client.state.mockReturnValueOnce(refresh);
      const saving = editor.save();
      await Promise.resolve();
      editor.h.page.ionViewWillLeave();
      refresh.next({
        ...state,
        capabilities: { ...state.capabilities, canRun: false },
      });
      refresh.complete();
      await saving;
      expect(editor.draft()).toBe(original);
      expect(editor.h.router.navigateByUrl).not.toHaveBeenCalled();
    });

    it(`publishes a deferred ${kind} save within its current visit`, async () => {
      const editor = await cloudDefinitionEditor(kind);
      const pending = new Subject<Record<string, unknown>>();
      editor.h.client.action.mockReturnValueOnce(pending);
      const saving = editor.save();
      const request = editor.h.lastRequest();
      if (!request) throw new Error('The save was not dispatched.');
      pending.next(responseFor(request));
      pending.complete();
      await saving;
      expect(editor.draft()).toBeUndefined();
      const navigation = vi
        .mocked(editor.h.router.navigateByUrl)
        .mock.calls.at(-1);
      expect(String(navigation?.[0])).toContain(
        kind === 'check' ? '/checks/row-count-check' : 'validator=row-count',
      );
      expect(navigation?.[1]).toEqual({ replaceUrl: true });
    });

    it(`retains the confirmed ${kind} baseline when its follow-up read fails`, async () => {
      const editor = await cloudDefinitionEditor(kind);
      editor.h.client.state.mockReturnValueOnce(
        throwError(() => new Error('The refresh was unavailable.')),
      );
      await editor.save();
      expect(editor.draft()?.version).toBe(1);
      expect(editor.h.router.navigateByUrl).not.toHaveBeenCalled();
      await editor.save();
      expect(editor.h.lastRequest()?.[kind]).toMatchObject({ version: 1 });
      expect(editor.h.router.navigateByUrl).toHaveBeenCalled();
    });

    it(`advances only the saved ${kind} baseline while preserving edits typed during a create`, async () => {
      const editor = await cloudDefinitionEditor(kind);
      const pending = new Subject<Record<string, unknown>>();
      editor.h.client.action.mockReturnValueOnce(pending);
      const saving = editor.save();
      const request = editor.h.lastRequest();
      if (!request) throw new Error('The save was not dispatched.');
      const originalPayload = structuredClone(request);
      editor.update({ title: 'Typed while Save was pending' });
      pending.next(responseFor(request));
      pending.complete();
      await saving;
      expect(editor.draft()).toMatchObject({
        title: 'Typed while Save was pending',
        version: 1,
      });
      expect(request).toEqual(originalPayload);
      expect(editor.h.router.navigateByUrl).not.toHaveBeenCalled();
      await editor.save();
      expect(editor.h.lastRequest()?.[kind]).toMatchObject({
        title: 'Typed while Save was pending',
        version: 1,
      });
      expect(editor.h.router.navigateByUrl).toHaveBeenCalled();
    });

    it.each([{ id: 'another-definition' }, { version: 9 }])(
      `does not adopt the old ${kind} acknowledgement into a changed identity or newer baseline: %j`,
      async (patch) => {
        const editor = await cloudDefinitionEditor(kind);
        const pending = new Subject<Record<string, unknown>>();
        editor.h.client.action.mockReturnValueOnce(pending);
        const saving = editor.save();
        const request = editor.h.lastRequest();
        if (!request) throw new Error('The save was not dispatched.');
        editor.update(patch);
        const newer = structuredClone(editor.draft());
        pending.next(responseFor(request));
        pending.complete();
        await saving;
        expect(editor.draft()).toEqual(newer);
        expect(editor.h.router.navigateByUrl).not.toHaveBeenCalled();
      },
    );
  }

  it('authors a Cloud Check with metadata permission while refusing runtime dispatch', async () => {
    const check: CheckDefinition = {
      id: 'row-count-check',
      title: 'Rows',
      version: 1,
      inputs: [],
      steps: [{ id: 'rows', kind: 'query', queryId: 'orders' }],
    };
    const h = await mount([], {
      cloud: true,
      canRun: false,
      check,
      params: {},
    });
    await h.page.run();
    expect(h.client.action).not.toHaveBeenCalled();
    h.page.startNew();
    h.page.updateDraft({ ...check, version: 0 });
    await h.page.save();
    expect(h.lastRequest()).toMatchObject({
      type: 'save-check',
      check: { id: check.id, version: 0 },
    });
    expect(h.client.action.mock.calls[0]?.[0]).toMatchObject({
      kind: 'cloud',
      spaceID: ref.spaceID,
      project: ref.projectId,
      principal: 'sarah',
    });
    expect(h.router.navigateByUrl).toHaveBeenCalledWith(
      expect.stringContaining(`/checks/${check.id}`),
      { replaceUrl: true },
    );
  });

  it('cold-loads the selected Cloud Validator, including archived definitions, and saves its exact version to a canonical URL', async () => {
    const validator: PublishedValidator = {
      id: 'published-row-count',
      title: 'Expected rows',
      version: 2,
      archived: true,
      validator: {
        id: 'count',
        scope: 'set',
        kind: 'row-count',
        severity: 'error',
        expected: { type: 'integer', value: '1' },
      },
    };
    const h = await mount([validator], {
      cloud: true,
      canRun: false,
      params: { validator: validator.id },
    });
    expect(h.page.currentPublished()).toBe(validator);
    expect(h.page.displayedPublishedValidators()).toEqual([validator]);
    const link = [
      ...(h.fixture.nativeElement as HTMLElement).querySelectorAll('a'),
    ].find((link) => link.textContent?.trim() === validator.title);
    if (!link?.getAttribute('href'))
      throw new Error('The selected Validator has no rendered entry link.');
    const target = new URL(
      link.getAttribute('href') || '',
      'https://navigation.test',
    );
    expect(target.pathname).toBe(
      '/space/fixture-space/store/firestore/project/fixture-project/checks',
    );
    expect(target.searchParams.get('validator')).toBe(validator.id);
    h.page.editPublished(validator);
    h.page.setPublishedExpected('2');
    await h.page.savePublished();
    expect(h.lastRequest()).toMatchObject({
      type: 'save-validator',
      validator: { id: validator.id, version: 2 },
    });
    const navigation = vi.mocked(h.router.navigateByUrl).mock.calls.at(-1);
    expect(String(navigation?.[0])).toContain(`validator=${validator.id}`);
    expect(navigation?.[1]).toEqual({ replaceUrl: false });
  });

  it('refuses Cloud definition writes when CanWrite is denied', async () => {
    const h = await mount([], { cloud: true, canWrite: false, canRun: false });
    h.page.startNew();
    h.page.startNewPublished();
    expect(h.page.draft()).toBeUndefined();
    expect(h.page.validatorDraft()).toBeUndefined();
    await h.page.saveQueryValidators();
    expect(h.client.action).not.toHaveBeenCalled();
  });

  it('does not save a Cloud draft under a replacement actor', async () => {
    const h = await mount([], { cloud: true, canRun: false });
    h.page.startNew();
    h.page.updateDraft({
      id: 'row-count-check',
      title: 'Rows',
      inputs: [],
      steps: [{ id: 'rows', kind: 'query', queryId: 'orders' }],
    });
    h.authState.next({
      status: 'authenticated',
      user: { uid: 'another-actor' },
    });
    await h.page.save();
    expect(h.client.action).not.toHaveBeenCalled();
    expect(h.router.navigateByUrl).not.toHaveBeenCalled();
  });

  it('keeps a draft but refuses Save after Cloud metadata write permission is revoked', async () => {
    const h = await mount([], { cloud: true, canRun: false });
    h.page.startNew();
    h.page.updateDraft({
      id: 'row-count-check',
      title: 'Rows',
      inputs: [],
      steps: [{ id: 'rows', kind: 'query', queryId: 'orders' }],
    });
    h.client.state.mockReturnValueOnce(
      of({
        ...state,
        capabilities: { ...state.capabilities, canWrite: false, canRun: false },
      }),
    );
    await h.page.refresh();
    await h.page.save();
    expect(h.page.draft()?.id).toBe('row-count-check');
    expect(h.client.action).not.toHaveBeenCalled();
  });
});
