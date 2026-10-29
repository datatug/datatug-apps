import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PopoverController } from '@ionic/angular';
import { provideIonicAngular } from '@ionic/angular/provide';
import { describe, expect, it, vi } from 'vitest';
import type { ChallengeManifest } from './challenge-contract';
import { ChallengePageCoordinator } from './challenge-page-coordinator';
import { ChallengeGuidedPanelComponent } from './challenge-guided-panel.component';
import { readPublicManifestBytes } from './challenge-parity.spec-helper';

function manifest(): ChallengeManifest {
  return JSON.parse(
    new TextDecoder().decode(readPublicManifestBytes()),
  ) as ChallengeManifest;
}

function coordinatorStub() {
  return {
    phase: signal<'idle' | 'loading' | 'ready' | 'error'>('loading'),
    manifest: signal<ChallengeManifest | undefined>(undefined),
    pin: signal({ challengeId: 'delete-duplicates', revision: 1, commit: 'a'.repeat(40) }),
    error: signal<string | undefined>(undefined),
    storageWarning: signal<string | undefined>(undefined),
    evictionNotice: signal<string | undefined>(undefined),
    notice: signal<string | undefined>(undefined),
    timingResumed: signal(false),
    mode: signal<'timed' | 'untimed' | undefined>(undefined),
    started: signal(false),
    paused: signal(false),
    pauseReasons: signal<readonly string[]>([]),
    elapsedMillis: signal(0),
    frozenSolveMillis: signal<number | undefined>(undefined),
    hintsRevealed: signal(0),
    revealed: signal(false),
    retries: signal(0),
    completed: signal(false),
    submitting: signal(false),
    running: signal(false),
    ready: signal(false),
    canSolve: signal(false),
    editorLocked: signal(true),
    lockReason: signal<string | undefined>('Start the timed attempt.'),
    hints: signal<readonly { id: string; text: string }[]>([]),
    hasMoreHints: signal(true),
    completedAttempts: signal<readonly unknown[]>([]),
    submission: signal<unknown>(undefined),
    feedback: signal<readonly unknown[]>([]),
    structuredSelections: signal({}),
    checkQuerySelections: signal({}),
    checkExpectations: signal({}),
    trainingAuthoredCheck: signal(false),
    sqlDrafts: signal<Record<string, string>>({}),
    selectedSqlPartId: signal<string | undefined>(undefined),
    announcement: signal<string | undefined>(undefined),
    ensureOpen: vi.fn(async () => undefined),
    resetWithConfirmation: vi.fn(async () => true),
    submit: vi.fn(async () => undefined),
    startTimed: vi.fn(),
    continueUntimed: vi.fn(),
    pauseTimed: vi.fn(),
    resumeTimed: vi.fn(),
    requestHint: vi.fn(),
    revealReference: vi.fn(),
    cancelSubmission: vi.fn(),
    cancelExploration: vi.fn(),
    setStructuredSelection: vi.fn(),
    setCheckQuery: vi.fn(),
    setCheckExpectation: vi.fn(),
    selectSqlPart: vi.fn(),
    selectCheckPart: vi.fn(),
    referenceFor: vi.fn(() => 'DELETE FROM customers;'),
  };
}

type PopoverDismiss = (
  data?: unknown,
  role?: string,
  id?: string,
) => Promise<boolean>;

function create(popover?: { readonly dismiss: PopoverDismiss }) {
  const coordinator = coordinatorStub();
  const popoverController = popover ?? {
    dismiss: vi.fn(async () => true),
  };
  TestBed.configureTestingModule({
    imports: [ChallengeGuidedPanelComponent],
    providers: [
      provideZonelessChangeDetection(),
      provideIonicAngular(),
      { provide: PopoverController, useValue: popoverController },
      { provide: ChallengePageCoordinator, useValue: coordinator },
    ],
  });
  const fixture = TestBed.createComponent(ChallengeGuidedPanelComponent);
  fixture.detectChanges();
  return { fixture, coordinator, popoverController };
}

describe('ChallengeGuidedPanelComponent', () => {
  it('repaints after a delayed async manifest load without a manual detectChanges', async () => {
    const { fixture, coordinator } = create();
    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('[data-testid="challenge-loading"]')).not.toBeNull();
    expect(element.textContent).not.toContain('Delete duplicate customer rows');

    coordinator.manifest.set(manifest());
    coordinator.phase.set('ready');
    coordinator.ready.set(true);
    await fixture.whenStable();

    expect(element.textContent).toContain('Delete duplicate customer rows while');
    expect(element.querySelector('[data-testid="challenge-visible-schema"]')?.textContent).toContain('customers');
    expect(element.querySelector('[data-testid="challenge-readiness"]')?.textContent).toContain('9 pinned fixtures');
  });

  it('renders a one-part manifest part identity without the Edit control it never declares', async () => {
    const { fixture, coordinator } = create();
    const single = {
      ...manifest(),
      parts: manifest().parts.slice(0, 1),
    };
    expect(single.parts).toHaveLength(1);
    coordinator.manifest.set(single);
    coordinator.phase.set('ready');
    coordinator.ready.set(true);
    coordinator.editorLocked.set(false);
    await fixture.whenStable();
    const element = fixture.nativeElement as HTMLElement;
    expect(
      element.querySelector('[data-testid="challenge-part-delete-duplicates"]'),
    ).not.toBeNull();
    expect(
      element.querySelector(
        '[data-testid="challenge-edit-sql-delete-duplicates"]',
      ),
    ).toBeNull();
  });

  it('offers the Edit control once the manifest declares a second part', async () => {
    const { fixture, coordinator } = create();
    const first = manifest().parts[0];
    if (first === undefined) throw new Error('fixture part missing');
    coordinator.manifest.set({
      ...manifest(),
      parts: [
        first,
        { ...first, id: 'delete-duplicates-again', title: 'Second part' },
      ],
    });
    coordinator.phase.set('ready');
    coordinator.ready.set(true);
    coordinator.editorLocked.set(false);
    coordinator.canSolve.set(true);
    await fixture.whenStable();
    const element = fixture.nativeElement as HTMLElement;
    const edit = element.querySelector(
      '[data-testid="challenge-edit-sql-delete-duplicates"]',
    ) as HTMLButtonElement | null;
    expect(edit).not.toBeNull();
    edit?.click();
    expect(coordinator.selectSqlPart).toHaveBeenCalledWith(
      'delete-duplicates',
    );
  });

  it('cancels only the running work: grading cancellation never disposes the exploration copy', async () => {
    const { fixture, coordinator } = create();
    coordinator.manifest.set(manifest());
    coordinator.phase.set('ready');
    coordinator.ready.set(true);
    coordinator.started.set(true);
    coordinator.mode.set('untimed');
    coordinator.editorLocked.set(false);
    coordinator.submitting.set(true);
    fixture.detectChanges();
    await fixture.whenStable();
    const element = fixture.nativeElement as HTMLElement;
    const gradingCancel = element.querySelector(
      '[data-testid="challenge-cancel"]',
    ) as HTMLButtonElement;
    expect(gradingCancel.textContent).toContain('Cancel grading');
    gradingCancel.click();
    expect(coordinator.cancelSubmission).toHaveBeenCalledTimes(1);
    expect(coordinator.cancelExploration).not.toHaveBeenCalled();

    coordinator.submitting.set(false);
    coordinator.running.set(true);
    fixture.detectChanges();
    await fixture.whenStable();
    const runCancel = element.querySelector(
      '[data-testid="challenge-cancel"]',
    ) as HTMLButtonElement;
    expect(runCancel.textContent).toContain('Cancel run');
    runCancel.click();
    expect(coordinator.cancelExploration).toHaveBeenCalledTimes(1);
    expect(coordinator.cancelSubmission).toHaveBeenCalledTimes(1);
  });

  it('offers Start timed / Continue untimed for an optional challenge and masks the editor', async () => {
    const { fixture, coordinator } = create();
    coordinator.manifest.set(manifest());
    coordinator.phase.set('ready');
    coordinator.ready.set(true);
    coordinator.editorLocked.set(true);
    fixture.detectChanges();
    await fixture.whenStable();
    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('[data-testid="challenge-start-timed"]')).not.toBeNull();
    expect(element.querySelector('[data-testid="challenge-continue-untimed"]')).not.toBeNull();
    expect(element.querySelector('[data-testid="challenge-masked"]')).not.toBeNull();
    (element.querySelector('[data-testid="challenge-start-timed"]') as HTMLButtonElement).click();
    expect(coordinator.startTimed).toHaveBeenCalled();
    (element.querySelector('[data-testid="challenge-continue-untimed"]') as HTMLButtonElement).click();
    expect(coordinator.continueUntimed).toHaveBeenCalled();
  });

  it('shows progressive hints, explicit reference and the assisted badge without completing', async () => {
    const { fixture, coordinator } = create();
    coordinator.manifest.set(manifest());
    coordinator.phase.set('ready');
    coordinator.ready.set(true);
    coordinator.canSolve.set(true);
    coordinator.editorLocked.set(false);
    coordinator.hints.set([manifest().hints[0]]);
    coordinator.hintsRevealed.set(1);
    coordinator.hasMoreHints.set(true);
    coordinator.revealed.set(true);
    fixture.detectChanges();
    await fixture.whenStable();
    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('[data-testid="challenge-hint-hint-1"]')).not.toBeNull();
    expect(element.querySelector('[data-testid="challenge-reference-delete-duplicates"]')).not.toBeNull();
    expect(element.querySelector('[data-testid="challenge-assisted"]')).not.toBeNull();
    expect(coordinator.completed()).toBe(false);
    (element.querySelector('[data-testid="challenge-reveal"]') as HTMLButtonElement).click();
    expect(coordinator.revealReference).toHaveBeenCalled();
  });

  it('renders per-part fixture and invariant feedback, and confirms Reset through the coordinator', async () => {
    const { fixture, coordinator } = create();
    coordinator.manifest.set(manifest());
    coordinator.phase.set('ready');
    coordinator.ready.set(true);
    coordinator.canSolve.set(true);
    coordinator.editorLocked.set(false);
    coordinator.submission.set({
      complete: false,
      cancelled: false,
      errors: [],
    });
    coordinator.feedback.set([
      {
        partId: 'delete-duplicates',
        title: 'Delete duplicates',
        required: true,
        answerKind: 'sql',
        outcome: 'fail',
        executionStatus: 'completed',
        problem: 'invariant',
        message: 'keep-lowest-id failed',
        cases: [
          {
            fixture: 'nonsequential-created-at',
            label: 'Nonsequential ids where created_at disagrees with id',
            outcome: 'fail',
            problem: 'invariant',
            invariantId: 'keep-lowest-id',
            message: 'group keeps id 41 but the lowest is 2',
            examples: ['missing: [2, "a"]', 'unexpected: [41, "b"]'],
          },
        ],
        fields: [],
      },
    ]);
    fixture.detectChanges();
    await fixture.whenStable();
    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('[data-testid="challenge-feedback"]')).not.toBeNull();
    expect(element.querySelectorAll('[data-testid="challenge-case"]').length).toBeGreaterThan(0);
    expect(element.querySelectorAll('[data-testid="challenge-diff-example"]').length).toBe(2);
    expect(element.querySelector('[data-testid="challenge-outcome-delete-duplicates"]')).not.toBeNull();
    (element.querySelector('[data-testid="challenge-reset"]') as HTMLButtonElement).click();
    expect(coordinator.resetWithConfirmation).toHaveBeenCalled();
  });

  it('disables Submit while solving is locked', async () => {
    const { fixture, coordinator } = create();
    coordinator.manifest.set(manifest());
    coordinator.phase.set('ready');
    coordinator.ready.set(true);
    coordinator.canSolve.set(false);
    fixture.detectChanges();
    await fixture.whenStable();
    const submit = (fixture.nativeElement as HTMLElement).querySelector(
      '[data-testid="challenge-submit"]',
    ) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
  });

  it('keeps the ticking digits out of live regions and announces transitions only', async () => {
    const { fixture, coordinator } = create();
    coordinator.manifest.set(manifest());
    coordinator.phase.set('ready');
    coordinator.ready.set(true);
    coordinator.started.set(true);
    coordinator.mode.set('timed');
    coordinator.elapsedMillis.set(1234);
    coordinator.editorLocked.set(false);
    coordinator.announcement.set('Attempt paused.');
    fixture.detectChanges();
    await fixture.whenStable();
    const element = fixture.nativeElement as HTMLElement;
    const digits = element.querySelector('[data-testid="challenge-timer-digits"]');
    expect(digits).not.toBeNull();
    expect(digits?.closest('[role="status"]')).toBeNull();
    expect(
      element.querySelector('[data-testid="challenge-timer"]')?.getAttribute('role'),
    ).toBeNull();
    expect(
      element.querySelector('[data-testid="challenge-announcement"]')?.getAttribute('role'),
    ).toBe('status');
    expect(
      element.querySelector('[data-testid="challenge-announcement"]')?.textContent,
    ).toContain('Attempt paused.');
  });

  it('renders a completed timed attempt frozen at exactly zero as 0.0s', async () => {
    const { fixture, coordinator } = create();
    coordinator.manifest.set(manifest());
    coordinator.phase.set('ready');
    coordinator.ready.set(true);
    coordinator.started.set(true);
    coordinator.mode.set('timed');
    coordinator.completed.set(true);
    coordinator.frozenSolveMillis.set(0);
    fixture.detectChanges();
    await fixture.whenStable();
    const completion = (fixture.nativeElement as HTMLElement).querySelector(
      '[data-testid="challenge-solve-frozen"]',
    );
    expect(completion?.textContent).toContain('Attempt complete');
    expect(completion?.textContent).toContain('0.0s');
    expect(completion?.textContent).toContain('solve time frozen');
    expect(completion?.textContent).not.toMatch(
      /not retained|reload|restored|untimed/iu,
    );
  });

  it('renders an untimed completion without claiming a frozen or restored solve time', async () => {
    const { fixture, coordinator } = create();
    coordinator.manifest.set(manifest());
    coordinator.phase.set('ready');
    coordinator.ready.set(true);
    coordinator.started.set(true);
    coordinator.mode.set('untimed');
    coordinator.completed.set(true);
    fixture.detectChanges();
    await fixture.whenStable();
    const completion = (fixture.nativeElement as HTMLElement).querySelector(
      '[data-testid="challenge-solve-frozen"]',
    );
    expect(completion?.textContent).toContain('Attempt complete');
    expect(completion?.textContent).toContain('untimed');
    expect(completion?.textContent).toContain('no solve time recorded');
    expect(completion?.textContent).not.toMatch(/frozen|reload|restored/iu);
  });

  it('renders a completed timed attempt with no retained duration truthfully', async () => {
    const { fixture, coordinator } = create();
    coordinator.manifest.set(manifest());
    coordinator.phase.set('ready');
    coordinator.ready.set(true);
    coordinator.started.set(true);
    coordinator.mode.set('timed');
    coordinator.completed.set(true);
    fixture.detectChanges();
    await fixture.whenStable();
    const completion = (fixture.nativeElement as HTMLElement).querySelector(
      '[data-testid="challenge-solve-frozen"]',
    );
    expect(completion?.textContent).toContain('Attempt complete');
    expect(completion?.textContent).toContain('not retained');
    expect(completion?.textContent).not.toMatch(/0\.0s|untimed|restarted/iu);
  });

  it('masks the whole solving/evidence surface while timing blocks the attempt', async () => {
    const { fixture, coordinator } = create();
    coordinator.manifest.set(manifest());
    coordinator.phase.set('ready');
    coordinator.ready.set(true);
    coordinator.started.set(false);
    coordinator.editorLocked.set(true);
    fixture.detectChanges();
    await fixture.whenStable();
    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('[data-testid="challenge-parts"]')).toBeNull();
    expect(element.querySelector('[data-testid="challenge-assistance"]')).toBeNull();
    expect(element.querySelector('ion-select')).toBeNull();

    coordinator.editorLocked.set(false);
    coordinator.canSolve.set(true);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(element.querySelector('[data-testid="challenge-parts"]')).not.toBeNull();
  });

  it('shows learner-owned Check expectation controls without revealing the oracle', async () => {
    const { fixture, coordinator } = create();
    const base = manifest();
    const withCheck = {
      ...base,
      parts: [
        {
          id: 'check-part',
          title: 'Check it',
          required: true,
          answerKind: 'check-definition',
          checkDefinition: {
            queryIds: ['query-a'],
            expectation: {
              id: 'oracle',
              scope: 'set',
              kind: 'row-count',
              severity: 'critical',
              expected: { type: 'integer', value: '7' },
            },
            cases: [],
          },
        },
      ],
    } as unknown as ChallengeManifest;
    coordinator.manifest.set(withCheck);
    coordinator.phase.set('ready');
    coordinator.ready.set(true);
    coordinator.started.set(true);
    coordinator.editorLocked.set(false);
    coordinator.canSolve.set(true);
    fixture.detectChanges();
    await fixture.whenStable();
    const element = fixture.nativeElement as HTMLElement;
    expect(element.textContent).not.toContain('Expected row-count');
    expect(element.textContent).not.toContain('severity critical');
    expect(element.querySelector('[data-testid="challenge-check-scope-check-part"]')).not.toBeNull();
    expect(element.querySelector('[data-testid="challenge-check-kind-check-part"]')).not.toBeNull();
    expect(element.querySelector('[data-testid="challenge-check-severity-check-part"]')).not.toBeNull();
    expect(element.querySelector('[data-testid="challenge-check-count-check-part"]')).not.toBeNull();
    const count = element.querySelector(
      '[data-testid="challenge-check-count-check-part"]',
    ) as HTMLInputElement;
    count.value = '2';
    count.dispatchEvent(new Event('input'));
    expect(coordinator.setCheckExpectation).toHaveBeenCalledWith('check-part', {
      expected: { type: 'integer', value: '2' },
    });
  });

  it('renders the /2 declared binding and edits the learner Check draft, never a saved selector', async () => {
    const { fixture, coordinator } = create();
    const base = manifest();
    const withCheck = {
      ...base,
      parts: [
        {
          id: 'check-part',
          title: 'Check it',
          required: true,
          answerKind: 'check-definition',
          checkDefinition: {
            queryIds: ['query-a'],
            expectation: {
              id: 'oracle',
              scope: 'set',
              kind: 'row-count',
              severity: 'critical',
              expected: { type: 'integer', value: '0' },
            },
            cases: [],
          },
        },
      ],
    } as unknown as ChallengeManifest;
    coordinator.manifest.set(withCheck);
    coordinator.phase.set('ready');
    coordinator.ready.set(true);
    coordinator.started.set(true);
    coordinator.editorLocked.set(false);
    coordinator.canSolve.set(true);
    coordinator.trainingAuthoredCheck.set(true);
    coordinator.selectedSqlPartId.set('check-part');
    coordinator.sqlDrafts.set({ 'check-part': 'SELECT order_id FROM payments;' });
    fixture.detectChanges();
    await fixture.whenStable();
    const element = fixture.nativeElement as HTMLElement;
    const binding = element.querySelector(
      '[data-testid="challenge-check-binding-check-part"]',
    );
    expect(binding?.textContent).toContain('query-a');
    expect(binding?.textContent).toContain('saved body is not used');
    expect(
      element.querySelector('[data-testid="challenge-check-query-check-part"]'),
    ).toBeNull();
    const edit = element.querySelector(
      '[data-testid="challenge-edit-check-check-part"]',
    ) as HTMLButtonElement;
    expect(edit).not.toBeNull();
    edit.click();
    expect(coordinator.selectCheckPart).toHaveBeenCalledWith('check-part');
    expect(
      element.querySelector('[data-testid="challenge-sql-draft"]')
        ?.textContent,
    ).toBe('SELECT order_id FROM payments;');
  });

  it('masks its owned evidence popover synchronously and dismisses only that overlay on pause', async () => {
    const dismiss = vi.fn<PopoverController['dismiss']>(async () => true);
    const { fixture, coordinator } = create({ dismiss });
    coordinator.manifest.set(manifest());
    coordinator.phase.set('ready');
    coordinator.ready.set(true);
    coordinator.started.set(true);
    coordinator.mode.set('timed');
    coordinator.canSolve.set(true);
    coordinator.editorLocked.set(false);
    fixture.detectChanges();
    await fixture.whenStable();

    const component = fixture.componentInstance as unknown as {
      readonly overlayId: string;
    };
    const owned = document.createElement('ion-popover');
    owned.id = component.overlayId;
    owned.dataset['testid'] = 'owned-evidence-popover';
    const unrelated = document.createElement('ion-dialog');
    unrelated.id = 'unrelated-settings-dialog';
    unrelated.dataset['testid'] = 'unrelated-dialog';
    document.body.append(owned, unrelated);
    dismiss.mockClear();
    try {
      // Pause is the same masking path as a hidden tab.
      coordinator.paused.set(true);
      coordinator.editorLocked.set(true);
      fixture.detectChanges();
      await fixture.whenStable();

      // The owned element is masked before any async dismissal animation.
      expect(owned.style.visibility).toBe('hidden');
      expect(owned.style.pointerEvents).toBe('none');
      expect(owned.getAttribute('aria-hidden')).toBe('true');
      // An unrelated dialog is neither hidden nor addressed.
      expect(unrelated.style.visibility).toBe('');
      expect(unrelated.getAttribute('aria-hidden')).toBeNull();
      expect(dismiss).toHaveBeenCalledTimes(1);
      expect(dismiss).toHaveBeenCalledWith(
        undefined,
        undefined,
        component.overlayId,
      );
    } finally {
      owned.remove();
      unrelated.remove();
    }
  });

  it('dismisses its owned overlay on teardown without touching other dialogs', async () => {
    const dismiss = vi.fn<PopoverController['dismiss']>(async () => true);
    const { fixture } = create({ dismiss });
    await fixture.whenStable();
    const component = fixture.componentInstance as unknown as {
      readonly overlayId: string;
    };
    dismiss.mockClear();
    fixture.destroy();
    expect(dismiss).toHaveBeenCalledWith(
      undefined,
      undefined,
      component.overlayId,
    );
    expect(
      dismiss.mock.calls.every(
        (call) => call[2] === component.overlayId,
      ),
    ).toBe(true);
  });
});
