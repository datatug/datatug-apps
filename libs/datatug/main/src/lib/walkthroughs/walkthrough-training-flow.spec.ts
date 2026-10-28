import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { RouterTestingHarness } from '@angular/router/testing';
import { By } from '@angular/platform-browser';
import { provideRouter, type Routes } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { SneatAuthStateService, type ISneatAuthState } from '@sneat/auth-core';

import type { IProjectRef } from '../core/project-context';
import { projectPageHref, withQuery } from '../nav/project-page-href';
import { githubProjectMatcher } from '../routes/github-project-routes';
import { GITHUB_AUTHORITY_CHANGED_EVENT } from '../services/repo/github/github-user-token';
import {
  WalkthroughPageComponent,
} from './walkthrough-page.component';
import { WalkthroughReadinessService } from './walkthrough-readiness.service';
import { WALKTHROUGH_TAB_STORE } from './walkthrough-route-coordinator';
import { WalkthroughStateStore } from './walkthrough-state';
import {
  WALKTHROUGH_TRAINING_COPY,
} from './walkthrough-training-copy';
import { parseWalkthroughTrainingDeclaration } from './walkthrough-declaration';
import { sha256Hex } from './walkthrough-digest';
import {
  admitWalkthroughNarrative,
  type WalkthroughAdmittedNarrative,
  type WalkthroughOwnerBindingKey,
} from './walkthrough-closure';
import {
  resolveWalkthroughTraining,
  type WalkthroughAdmittedTraining,
  type WalkthroughSourceContext,
} from './walkthrough-source';
import {
  FakeNarrativeOwner,
  packageReferenceFixture,
} from './walkthrough-narrative.spec-helper';
import { WalkthroughSourceReaderService } from './walkthrough-source-reader.service';
import type { WalkthroughTrainingSourceReady } from './walkthrough-training-source-loader';

@Component({ template: '', standalone: true })
class LoginHarnessComponent {}

const COMMIT_A = 'a'.repeat(40);
const COMMIT_B = 'b'.repeat(40);
const PROJECT: IProjectRef = {
  storeId: 'github.com',
  projectId: 'phantom@datatug',
};
const DECLARATION_PATH = 'walkthroughs/replay/walkthrough.json';
const SIDECAR_PATH = 'walkthroughs/replay/narrative.json';
const CATALOGUE_PATH = 'walkthroughs/replay/messages.en.json';
const encoder = new TextEncoder();

function encode(value: unknown): Uint8Array {
  return encoder.encode(JSON.stringify(value));
}

interface FlowFixture {
  readonly declaration: Uint8Array;
  readonly bundle: WalkthroughAdmittedTraining;
  readonly narrative: WalkthroughAdmittedNarrative;
  result(commit: string): WalkthroughTrainingSourceReady;
}

/**
 * Two chapters so direct entry, prerequisite context and explicit Next are
 * real. Chapter `follow` declares only one earlier message as supplied
 * context; the earlier chapter's await/marker stays out of its slice.
 */
function buildFixture(): FlowFixture {
  const packageRef = packageReferenceFixture();
  const catalogue = encode({
    schemaVersion: 1,
    locale: 'en',
    messages: {
      'intro.line': 'Chapter one context line.',
      'intro.explain': 'Chapter one explanation.',
      'follow.line': 'Chapter two explanation.',
    },
  });
  const sidecar = encode({
    schemaVersion: 1,
    scenarioId: packageRef.id,
    revision: Number(packageRef.revision),
    locale: 'en',
    fallbackLocale: 'en',
    messageCatalogues: [
      {
        locale: 'en',
        path: CATALOGUE_PATH,
        sha256: sha256Hex(catalogue),
        bytes: catalogue.byteLength,
      },
    ],
    chapterRefs: ['intro', 'follow'],
    actors: [{ id: 'guide', name: 'Guide' }],
    assets: [],
    segments: [
      {
        id: 'intro-talk',
        chapterId: 'intro',
        stepId: 'discussion',
        eventIds: ['intro-await', 'intro-line', 'intro-explain'],
        prerequisiteContextEventIds: [],
      },
      {
        id: 'follow-talk',
        chapterId: 'follow',
        stepId: 'follow-discussion',
        eventIds: ['follow-await', 'follow-line'],
        prerequisiteContextEventIds: ['intro-line'],
      },
    ],
    events: [
      {
        id: 'intro-await',
        chapterId: 'intro',
        type: 'challenge.await_validation',
        payload: { stepId: 'solve', checkpointId: 'result' },
      },
      {
        id: 'intro-line',
        chapterId: 'intro',
        type: 'chat.message',
        payload: {
          actorId: 'guide',
          messageKey: 'intro.line',
          attachmentIds: [],
        },
      },
      {
        id: 'intro-explain',
        chapterId: 'intro',
        type: 'chat.message',
        payload: {
          actorId: 'guide',
          messageKey: 'intro.explain',
          attachmentIds: [],
        },
        presentation: { pauseAfterMs: 120 },
      },
      {
        id: 'follow-await',
        chapterId: 'follow',
        type: 'challenge.await_validation',
        payload: { stepId: 'solve', checkpointId: 'result' },
      },
      {
        id: 'follow-line',
        chapterId: 'follow',
        type: 'chat.message',
        payload: {
          actorId: 'guide',
          messageKey: 'follow.line',
          attachmentIds: [],
        },
      },
    ],
  });
  const declaration = encode({
    schema: 'datatug-walkthrough/2',
    id: 'replay',
    version: 1,
    title: 'Guided replay',
    trainingPackage: {
      id: packageRef.id,
      revision: Number(packageRef.revision),
      path: packageRef.path,
      sha256: packageRef.sha256,
      bytes: Number(packageRef.bytes),
    },
    narrative: {
      path: SIDECAR_PATH,
      sha256: sha256Hex(sidecar),
      bytes: sidecar.byteLength,
    },
    chapters: [
      {
        id: 'intro',
        title: 'Intro chapter',
        why: 'Start here.',
        steps: [
          {
            id: 'solve',
            kind: 'challenge',
            title: 'Validate the query',
            why: 'Use the native challenge.',
            target: {
              kind: 'challenge',
              challengeId: 'retry-query',
              revision: 1,
            },
            done: {
              kind: 'challenge-passed',
              checkpoints: [{ id: 'result', completion: 'whole-challenge' }],
            },
          },
          {
            id: 'discussion',
            kind: 'scripted-dialogue',
            segmentId: 'intro-talk',
            title: 'Discuss chapter one',
            why: 'Hear the explanation.',
            modes: ['guided'],
            target: { kind: 'none' },
            done: { kind: 'dialogue-finished' },
          },
        ],
      },
      {
        id: 'follow',
        title: 'Follow chapter',
        why: 'Continue with supplied context.',
        steps: [
          {
            id: 'follow-look',
            title: 'Look at the query',
            why: 'The entry step for Explore.',
            target: { kind: 'query', queryId: 'retry-query' },
            done: { kind: 'query-run' },
          },
          {
            id: 'follow-discussion',
            kind: 'scripted-dialogue',
            segmentId: 'follow-talk',
            title: 'Discuss chapter two',
            why: 'Only declared context is shown.',
            modes: ['guided'],
            target: { kind: 'none' },
            done: { kind: 'dialogue-finished' },
          },
        ],
      },
    ],
    finish: { index: true },
  });
  const parsed = parseWalkthroughTrainingDeclaration('replay', declaration);
  if (!parsed.accepted || parsed.definition === undefined) {
    throw new Error(`fixture declaration refused: ${JSON.stringify(parsed.issues)}`);
  }
  const narrativeRef = {
    path: SIDECAR_PATH,
    sha256: sha256Hex(sidecar),
    bytes: String(sidecar.byteLength),
  };
  const catalogueRef = {
    path: CATALOGUE_PATH,
    sha256: sha256Hex(catalogue),
    bytes: String(catalogue.byteLength),
  };
  const admittedAssets = new Set([
    `${narrativeRef.path}\u0000${narrativeRef.sha256}\u0000${narrativeRef.bytes}`,
    `${catalogueRef.path}\u0000${catalogueRef.sha256}\u0000${catalogueRef.bytes}`,
  ]);
  const build = (
    commit: string,
  ): {
    readonly bundle: WalkthroughAdmittedTraining;
    readonly narrative: WalkthroughAdmittedNarrative;
  } => {
    const source: WalkthroughSourceContext = {
      project: { ownerOpaque: 'project-one' },
      contentPin: { kind: 'git', commit },
      declarationSha256: sha256Hex(declaration),
    };
    const binding: WalkthroughOwnerBindingKey = {
      project: source.project,
      contentPin: source.contentPin,
      declarationSha256: source.declarationSha256,
      package: packageRef,
    };
    const owner = new FakeNarrativeOwner(binding);
    owner.admittedAssets = admittedAssets;
    owner.narrative = {
      binding,
      assets: [],
      cases: [],
      incidents: [],
      checks: [],
      queries: [],
      proposals: [],
      presentationTargets: [],
    };
    const authority = {
      bindProject: () => ({
        identity: source.project,
        canonicalUrl: '',
        public: false,
        commit,
        digestAddressed: false,
      }),
      admitProject: () => source.project,
      equalProject: (
        left: { ownerOpaque: unknown },
        right: { ownerOpaque: unknown },
      ) => left.ownerOpaque === right.ownerOpaque,
    };
    const resolution = resolveWalkthroughTraining(
      parsed.definition,
      source,
      authority,
      owner,
    );
    if (!resolution.admitted) {
      throw new Error(
        `fixture bundle refused: ${JSON.stringify(resolution.issues)}`,
      );
    }
    const admittedNarrative = admitWalkthroughNarrative(
      resolution.bundle,
      authority,
      owner,
      {
        sidecar: { reference: resolution.bundle.narrative, bytes: sidecar },
        catalogues: [{ reference: catalogueRef, bytes: catalogue }],
      },
    );
    if (!admittedNarrative.admitted) {
      throw new Error(
        `fixture narrative refused: ${JSON.stringify(admittedNarrative.issues)}`,
      );
    }
    return {
      bundle: resolution.bundle,
      narrative: admittedNarrative.narrative,
    };
  };
  const byCommit = new Map([
    [COMMIT_A, build(COMMIT_A)],
    [COMMIT_B, build(COMMIT_B)],
  ]);
  const first = byCommit.get(COMMIT_A);
  if (first === undefined) throw new Error('fixture A missing');
  return {
    declaration,
    bundle: first.bundle,
    narrative: first.narrative,
    result: (commit: string): WalkthroughTrainingSourceReady => {
      const admitted = byCommit.get(commit) ?? first;
      return {
        kind: 'ready',
        declaringProject: PROJECT,
        commit,
        walkthroughId: 'replay',
        declarationSha256: sha256Hex(declaration),
        packageId: packageRef.id,
        packageRevision: packageRef.revision,
        packageTextBytes: '0',
        packageBinaryBytes: '0',
        narrativeTextBytes: '0',
        training: admitted.bundle,
        narrative: admitted.narrative,
        packageProjection: {},
      };
    },
  };
}

function declarationV1(): Uint8Array {
  return encode({
    schema: 'datatug-walkthrough/1',
    id: 'replay',
    version: 1,
    title: 'Ordinary walkthrough',
    chapters: [
      {
        id: 'intro',
        title: 'Intro',
        why: 'Just a step.',
        steps: [
          {
            id: 'look',
            title: 'Look',
            why: 'Look at it.',
            target: { kind: 'query', queryId: 'q1' },
            done: { kind: 'query-run' },
          },
        ],
      },
    ],
    finish: { index: true },
  });
}

const ROUTES: Routes = [
  {
    matcher: githubProjectMatcher,
    children: [
      {
        path: 'walkthrough/:walkthroughId/:chapterId',
        component: WalkthroughPageComponent,
      },
      {
        path: 'walkthrough/:walkthroughId',
        component: WalkthroughPageComponent,
      },
    ],
  },
  { path: 'login', component: LoginHarnessComponent },
];

class MemoryTabStorage {
  readonly #values = new Map<string, string>();
  public getItem(key: string): string | null {
    return this.#values.get(key) ?? null;
  }
  public setItem(key: string, value: string): void {
    this.#values.set(key, value);
  }
  public removeItem(key: string): void {
    this.#values.delete(key);
  }
}

const NOT_AUTHENTICATED: ISneatAuthState = { status: 'notAuthenticated' };

function url(chapterId: string, mode = 'guided'): string {
  return withQuery(
    projectPageHref(PROJECT, ['walkthrough', 'replay', chapterId]),
    `mode=${mode}`,
  );
}

describe('guided /2 training runtime', () => {
  const read = vi.fn();
  const readTraining = vi.fn();
  const readinessCheck = vi.fn();
  const resolveCopy = vi.fn();
  const requestCopy = vi.fn();
  const authState$ = new BehaviorSubject<ISneatAuthState>(NOT_AUTHENTICATED);
  let store: WalkthroughStateStore;
  let fixture: FlowFixture;

  function configureTestBed(): void {
    TestBed.configureTestingModule({
      providers: [
        provideRouter(ROUTES),
        {
          provide: WalkthroughSourceReaderService,
          useValue: { read, readTraining },
        },
        {
          provide: WalkthroughReadinessService,
          useValue: { check: readinessCheck },
        },
        {
          provide: WALKTHROUGH_TRAINING_COPY,
          useValue: { resolve: resolveCopy, requestCopy },
        },
        { provide: WALKTHROUGH_TAB_STORE, useValue: store },
        { provide: SneatAuthStateService, useValue: { authState: authState$ } },
      ],
    });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    authState$.next(NOT_AUTHENTICATED);
    store = new WalkthroughStateStore(new MemoryTabStorage());
    fixture = buildFixture();
    read.mockImplementation(async () => ({
      kind: 'read',
      declaringProject: PROJECT,
      path: DECLARATION_PATH,
      bytes: fixture.declaration,
      commit: COMMIT_A,
      host: 'raw.githubusercontent.com',
      byteLength: fixture.declaration.byteLength,
    }));
    readTraining.mockImplementation(async () => fixture.result(COMMIT_A));
    readinessCheck.mockResolvedValue({ kind: 'exists' });
    resolveCopy.mockResolvedValue({ kind: 'none' });
    requestCopy.mockResolvedValue({ kind: 'none' });
    configureTestBed();
  });

  async function open(
    chapterId: string,
  ): Promise<{
    harness: RouterTestingHarness;
    state: WalkthroughPageComponent['state'];
  }> {
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url(chapterId), WalkthroughPageComponent);
    await harness.fixture.whenStable();
    const debug = harness.fixture.debugElement.query(
      By.directive(WalkthroughPageComponent),
    );
    const page = debug?.componentInstance as
      | WalkthroughPageComponent
      | undefined;
    if (page === undefined) throw new Error('walkthrough page not rendered');
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(page.state.phase()).toBe('ready');
    });
    return { harness, state: page.state };
  }

  function solveStep(state: WalkthroughPageComponent['state']) {
    return state.steps().find((row) => row.step.id === 'solve');
  }

  function discussionStep(state: WalkthroughPageComponent['state']) {
    return state.steps().find((row) => row.step.id === 'discussion');
  }

  async function settle(harness: RouterTestingHarness): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 0));
    harness.detectChanges();
  }

  function indexUrl(): string {
    return projectPageHref(PROJECT, ['walkthrough', 'replay']);
  }

  /** Navigates this harness to the walkthrough index and returns its state. */
  async function openIndex(
    harness: RouterTestingHarness,
  ): Promise<WalkthroughPageComponent['state']> {
    await harness.navigateByUrl(indexUrl());
    await harness.fixture.whenStable();
    const page = harness.fixture.debugElement.query(
      By.directive(WalkthroughPageComponent),
    )?.componentInstance as WalkthroughPageComponent | undefined;
    if (page === undefined) throw new Error('walkthrough page not rendered');
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(page.state.phase()).toBe('ready');
    });
    return page.state;
  }

  function introRow(state: WalkthroughPageComponent['state']) {
    return state
      .chapters()
      .find((candidate) => candidate.chapter.id === 'intro');
  }

  /**
   * Completes the intro challenge and then lets its scripted dialogue run to
   * the end: both intro step rows are genuinely complete under the current
   * pins, which is the credit a changed pin must not carry over.
   */
  async function completeIntroDialogue(
    harness: RouterTestingHarness,
    state: WalkthroughPageComponent['state'],
  ): Promise<void> {
    state.acceptChallengeAttemptContext({
      challengeId: 'retry-query',
      revision: 1,
      commit: COMMIT_A,
      attemptId: 'attempt-shared-pins',
      nextSubmissionGeneration: 1,
      definitionDigest: 'digest-shared-pins',
    });
    state.acceptChallengeValidation({
      challengeId: 'retry-query',
      revision: 1,
      commit: COMMIT_A,
      attemptId: 'attempt-shared-pins',
      submissionGeneration: 1,
      definitionDigest: 'digest-shared-pins',
      outcome: 'passed',
      complete: true,
      assisted: false,
    });
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(solveStep(state)?.status).toBe('complete');
    });
    state.acceptChallengeAttemptContext(undefined);
    state.runShellCommand({ kind: 'next' });
    await settle(harness);
    state.runDialogueCommand({ kind: 'reduced-motion', enabled: true });
    state.runDialogueCommand({ kind: 'play' });
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(state.dialogue()?.status).toBe('ended');
    });
    expect(discussionStep(state)?.status).toBe('complete');
  }

  /** Re-reads the identical declaration bytes at a different content pin. */
  function flipToCommitB(): void {
    read.mockImplementation(async () => ({
      kind: 'read',
      declaringProject: PROJECT,
      path: DECLARATION_PATH,
      bytes: fixture.declaration,
      commit: COMMIT_B,
      host: 'raw.githubusercontent.com',
      byteLength: fixture.declaration.byteLength,
    }));
    readTraining.mockImplementation(async () => fixture.result(COMMIT_B));
  }

  it('detects /2, loads the training source and never treats it as /1', async () => {
    await open('intro');
    expect(read).toHaveBeenCalled();
    expect(readTraining).toHaveBeenCalledTimes(1);
    expect(readTraining.mock.calls[0]?.[0]).toMatchObject({
      walkthroughId: 'replay',
      project: PROJECT,
    });
  });

  it('keeps /1 declarations on the ordinary path without reading a package', async () => {
    read.mockImplementation(async () => ({
      kind: 'read',
      declaringProject: PROJECT,
      path: DECLARATION_PATH,
      bytes: declarationV1(),
      commit: COMMIT_A,
      host: 'raw.githubusercontent.com',
      byteLength: declarationV1().byteLength,
    }));
    const { harness, state } = await open('intro');
    expect(state.declaration()?.schema).toBe('datatug-walkthrough/1');
    expect(readTraining).not.toHaveBeenCalled();
    await settle(harness);
  });

  it('credits the solved challenge before any dialogue wait and resumes it later', async () => {
    const { harness, state } = await open('intro');
    expect(state.cursorStepId()).toBe('solve');
    state.acceptChallengeAttemptContext({
      challengeId: 'retry-query',
      revision: 1,
      commit: COMMIT_A,
      attemptId: 'attempt-early',
      nextSubmissionGeneration: 1,
      definitionDigest: 'digest-early',
    });
    state.acceptChallengeValidation({
      challengeId: 'retry-query',
      revision: 1,
      commit: COMMIT_A,
      attemptId: 'attempt-early',
      submissionGeneration: 1,
      definitionDigest: 'digest-early',
      outcome: 'passed',
      complete: true,
      assisted: false,
    });
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(solveStep(state)?.status).toBe('complete');
    });
    // The same native attempt delivered again is not new credit.
    state.acceptChallengeValidation({
      challengeId: 'retry-query',
      revision: 1,
      commit: COMMIT_A,
      attemptId: 'attempt-early',
      submissionGeneration: 1,
      definitionDigest: 'digest-early',
      outcome: 'passed',
      complete: true,
      assisted: false,
    });
    await settle(harness);
    expect(solveStep(state)?.status).toBe('complete');

    state.acceptChallengeAttemptContext(undefined);
    state.runShellCommand({ kind: 'next' });
    await settle(harness);
    expect(state.cursorStepId()).toBe('discussion');
    state.runDialogueCommand({ kind: 'reduced-motion', enabled: true });
    state.runDialogueCommand({ kind: 'play' });
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(
        state
          .dialogue()
          ?.items.some(
            (item) =>
              item.kind === 'message' &&
              item.text === 'Chapter one explanation.',
          ),
      ).toBe(true);
    });
    expect(state.dialogue()?.waiting).toBe(false);
    expect(state.chapterId()).toBe('intro');
  });

  it('waits at the challenge barrier, resumes once on an assisted native pass and ignores duplicates', async () => {
    const { harness, state } = await open('intro');
    expect(state.cursorStepId()).toBe('solve');
    expect(state.dialogue()).toBeUndefined();

    state.runShellCommand({ kind: 'next' });
    await settle(harness);
    expect(state.cursorStepId()).toBe('discussion');
    expect(state.dialogue()?.segmentId).toBe('intro-talk');

    state.runDialogueCommand({ kind: 'reduced-motion', enabled: true });
    await settle(harness);
    state.runDialogueCommand({ kind: 'play' });
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(state.dialogue()?.waiting).toBe(true);
    });
    expect(solveStep(state)?.status).toBe('pending');
    expect(state.dialogue()?.wait?.stepId).toBe('solve');

    state.acceptChallengeAttemptContext({
      challengeId: 'retry-query',
      revision: 1,
      commit: COMMIT_A,
      attemptId: 'attempt-1',
      nextSubmissionGeneration: 1,
      definitionDigest: 'digest-1',
    });

    // A failed/incomplete attempt never resumes or credits.
    state.acceptChallengeValidation({
      challengeId: 'retry-query',
      revision: 1,
      commit: COMMIT_A,
      attemptId: 'attempt-1',
      submissionGeneration: 1,
      definitionDigest: 'digest-1',
      outcome: 'failed',
      complete: false,
      assisted: false,
    });
    await settle(harness);
    expect(state.dialogue()?.waiting).toBe(true);
    expect(solveStep(state)?.status).toBe('pending');

    // The native page republishes the attempt with the next generation after a
    // failed submit; the waiter rebinds it.
    state.acceptChallengeAttemptContext({
      challengeId: 'retry-query',
      revision: 1,
      commit: COMMIT_A,
      attemptId: 'attempt-1',
      nextSubmissionGeneration: 2,
      definitionDigest: 'digest-1',
    });

    // A stale generation or another attempt is refused even if it claims pass.
    for (const stale of [
      { submissionGeneration: 1, attemptId: 'attempt-1' },
      { submissionGeneration: 2, attemptId: 'attempt-2' },
    ]) {
      state.acceptChallengeValidation({
        challengeId: 'retry-query',
        revision: 1,
        commit: COMMIT_A,
        attemptId: stale.attemptId,
        submissionGeneration: stale.submissionGeneration,
        definitionDigest: 'digest-1',
        outcome: 'passed',
        complete: true,
        assisted: false,
      });
      await settle(harness);
      expect(state.dialogue()?.waiting).toBe(true);
      expect(solveStep(state)?.status).toBe('pending');
    }

    state.acceptChallengeValidation({
      challengeId: 'retry-query',
      revision: 1,
      commit: COMMIT_A,
      attemptId: 'attempt-1',
      submissionGeneration: 2,
      definitionDigest: 'digest-1',
      outcome: 'passed',
      complete: true,
      assisted: true,
    });
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(solveStep(state)?.status).toBe('complete');
    });
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(
        state
          .dialogue()
          ?.items.some(
            (item) =>
              item.kind === 'message' &&
              item.text === 'Chapter one explanation.',
          ),
      ).toBe(true);
    });

    const itemsBefore =
      state.dialogue()?.items.filter((item) => item.kind === 'message').length ??
      0;
    state.acceptChallengeValidation({
      challengeId: 'retry-query',
      revision: 1,
      commit: COMMIT_A,
      attemptId: 'attempt-1',
      submissionGeneration: 2,
      definitionDigest: 'digest-1',
      outcome: 'passed',
      complete: true,
      assisted: true,
    });
    await settle(harness);
    expect(solveStep(state)?.status).toBe('complete');
    expect(
      state.dialogue()?.items.filter((item) => item.kind === 'message').length,
    ).toBe(itemsBefore);

    await vi.waitFor(() => {
      harness.detectChanges();
      expect(state.dialogue()?.status).toBe('ended');
    });
    expect(discussionStep(state)?.status).toBe('complete');
    // Successful validation never changed the chapter by itself.
    expect(state.chapterId()).toBe('intro');
  });

  it('resumes a retained completion on revisit without a new submission', async () => {
    const { harness, state } = await open('intro');
    state.runShellCommand({ kind: 'next' });
    await settle(harness);
    state.runDialogueCommand({ kind: 'reduced-motion', enabled: true });
    state.acceptChallengeAttemptContext({
      challengeId: 'retry-query',
      revision: 1,
      commit: COMMIT_A,
      attemptId: 'attempt-r',
      nextSubmissionGeneration: 1,
      definitionDigest: 'digest-r',
    });
    state.runDialogueCommand({ kind: 'play' });
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(state.dialogue()?.waiting).toBe(true);
    });
    state.acceptChallengeValidation({
      challengeId: 'retry-query',
      revision: 1,
      commit: COMMIT_A,
      attemptId: 'attempt-r',
      submissionGeneration: 1,
      definitionDigest: 'digest-r',
      outcome: 'passed',
      complete: true,
      assisted: false,
    });
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(solveStep(state)?.status).toBe('complete');
    });

    // A fresh admission builds a new transport; the retained completion, not a
    // live attempt, satisfies the identical barrier without resubmitting.
    await state.load();
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(state.phase()).toBe('ready');
    });
    state.acceptChallengeAttemptContext(undefined);
    state.runDialogueCommand({ kind: 'reduced-motion', enabled: true });
    state.runDialogueCommand({ kind: 'play' });
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(
        state
          .dialogue()
          ?.items.some(
            (item) =>
              item.kind === 'message' &&
              item.text === 'Chapter one explanation.',
          ),
      ).toBe(true);
    });
    expect(solveStep(state)?.status).toBe('complete');
  });

  it('grants no dialogue credit from seek or Watch', async () => {
    const { harness, state } = await open('intro');
    state.runShellCommand({ kind: 'next' });
    await settle(harness);
    const dialogue = state.dialogue();
    expect(dialogue).toBeDefined();
    if (dialogue === undefined) return;

    state.runDialogueCommand({ kind: 'seek', index: dialogue.lastIndex });
    await settle(harness);
    expect(discussionStep(state)?.status).toBe('pending');
    expect(state.dialogue()?.status).not.toBe('ended');

    state.runDialogueCommand({ kind: 'mode', mode: 'watch' });
    state.runDialogueCommand({ kind: 'reduced-motion', enabled: true });
    state.runDialogueCommand({ kind: 'seek', index: dialogue.firstIndex });
    state.runDialogueCommand({ kind: 'play' });
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(state.dialogue()?.status).toBe('ended');
    });
    expect(discussionStep(state)?.status).toBe('pending');
    expect(solveStep(state)?.status).toBe('pending');
  });

  it('pauses without advancing, and explicit Next alone changes chapters', async () => {
    const { harness, state } = await open('intro');
    state.runShellCommand({ kind: 'next' });
    await settle(harness);
    state.runDialogueCommand({ kind: 'reduced-motion', enabled: true });
    state.acceptChallengeAttemptContext({
      challengeId: 'retry-query',
      revision: 1,
      commit: COMMIT_A,
      attemptId: 'attempt-pause',
      nextSubmissionGeneration: 1,
      definitionDigest: 'digest-pause',
    });
    state.runDialogueCommand({ kind: 'play' });
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(state.dialogue()?.waiting).toBe(true);
    });
    state.acceptChallengeValidation({
      challengeId: 'retry-query',
      revision: 1,
      commit: COMMIT_A,
      attemptId: 'attempt-pause',
      submissionGeneration: 1,
      definitionDigest: 'digest-pause',
      outcome: 'passed',
      complete: true,
      assisted: false,
    });
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(solveStep(state)?.status).toBe('complete');
    });
    state.runDialogueCommand({ kind: 'pause' });
    const pausedAt = state.dialogue()?.cursor;
    await new Promise((resolve) => setTimeout(resolve, 200));
    harness.detectChanges();
    expect(state.dialogue()?.cursor).toBe(pausedAt);
    expect(discussionStep(state)?.status).toBe('pending');

    // Play from the paused position completes the dialogue, and only then is an
    // explicit Next allowed to change the chapter.
    state.runDialogueCommand({ kind: 'play' });
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(state.dialogue()?.status).toBe('ended');
    });
    expect(discussionStep(state)?.status).toBe('complete');
    expect(state.chapterId()).toBe('intro');
    state.runShellCommand({ kind: 'next' });
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(state.chapterId()).toBe('follow');
    });
  });

  it('restart clears the story cursor without clearing challenge attempt evidence policy', async () => {
    const { harness, state } = await open('intro');
    state.runShellCommand({ kind: 'next' });
    await settle(harness);
    state.runDialogueCommand({ kind: 'reduced-motion', enabled: true });
    state.runDialogueCommand({ kind: 'seek', index: 0 });
    await settle(harness);
    expect(state.dialogue()?.cursor).toBe(0);

    await state.restart();
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(state.phase()).toBe('ready');
    });
    expect(state.chapterId()).toBe('intro');
    expect(state.cursorStepId()).toBe('solve');
    expect(state.dialogue()).toBeUndefined();
    expect(solveStep(state)?.status).toBe('pending');
    expect(discussionStep(state)?.status).toBe('pending');
  });

  it('shows only declared prerequisite context on direct entry and keeps the earlier chapter not started', async () => {
    const { harness, state } = await open('follow');
    state.runShellCommand({ kind: 'next' });
    await settle(harness);
    expect(state.cursorStepId()).toBe('follow-discussion');
    const dialogue = state.dialogue();
    expect(dialogue?.segmentId).toBe('follow-talk');
    const messages = dialogue?.items.filter((item) => item.kind === 'message') ?? [];
    expect(
      messages.some(
        (item) =>
          item.kind === 'message' &&
          item.text === 'Chapter one context line.' &&
          item.prerequisite,
      ),
    ).toBe(true);
    expect(
      messages.some(
        (item) =>
          item.kind === 'message' &&
          item.text === 'Chapter one explanation.',
      ),
    ).toBe(false);
    await state.load({ project: PROJECT, walkthroughId: 'replay', chapterId: '' });
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(state.chapters()).toHaveLength(2);
    });
    const intro = state.chapters().find(
      (chapter) => chapter.chapter.id === 'intro',
    );
    expect(intro?.status).toBe('not-started');
    expect(intro?.completedStepCount).toBe(0);
    await settle(harness);
  });

  it('invalidates challenge credit when the content pin changes', async () => {
    const { harness, state } = await open('intro');
    state.runShellCommand({ kind: 'next' });
    await settle(harness);
    state.runDialogueCommand({ kind: 'reduced-motion', enabled: true });
    state.acceptChallengeAttemptContext({
      challengeId: 'retry-query',
      revision: 1,
      commit: COMMIT_A,
      attemptId: 'attempt-pin',
      nextSubmissionGeneration: 1,
      definitionDigest: 'digest-pin',
    });
    state.runDialogueCommand({ kind: 'play' });
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(state.dialogue()?.waiting).toBe(true);
    });
    state.acceptChallengeValidation({
      challengeId: 'retry-query',
      revision: 1,
      commit: COMMIT_A,
      attemptId: 'attempt-pin',
      submissionGeneration: 1,
      definitionDigest: 'digest-pin',
      outcome: 'passed',
      complete: true,
      assisted: false,
    });
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(solveStep(state)?.status).toBe('complete');
    });

    // The same declaration bytes are read at a different commit: the tab's /2
    // record belongs to the old content pin, so no challenge credit survives.
    read.mockImplementation(async () => ({
      kind: 'read',
      declaringProject: PROJECT,
      path: DECLARATION_PATH,
      bytes: fixture.declaration,
      commit: COMMIT_B,
      host: 'raw.githubusercontent.com',
      byteLength: fixture.declaration.byteLength,
    }));
    readTraining.mockImplementation(async () => fixture.result(COMMIT_B));
    await state.load();
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(state.phase()).toBe('ready');
    });
    expect(solveStep(state)?.status).toBe('pending');
    // The previous narrative position belongs to the old pin: any re-admitted
    // dialogue starts at its declared beginning with no settled transcript.
    expect(
      state
        .dialogue()
        ?.items.some((item) => item.kind === 'message') ?? false,
    ).toBe(false);
  });

  it('invalidates a completed dialogue step when the content pin changes', async () => {
    const { harness, state } = await open('intro');
    state.acceptChallengeAttemptContext({
      challengeId: 'retry-query',
      revision: 1,
      commit: COMMIT_A,
      attemptId: 'attempt-dialogue-pin',
      nextSubmissionGeneration: 1,
      definitionDigest: 'digest-dialogue-pin',
    });
    state.acceptChallengeValidation({
      challengeId: 'retry-query',
      revision: 1,
      commit: COMMIT_A,
      attemptId: 'attempt-dialogue-pin',
      submissionGeneration: 1,
      definitionDigest: 'digest-dialogue-pin',
      outcome: 'passed',
      complete: true,
      assisted: false,
    });
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(solveStep(state)?.status).toBe('complete');
    });
    state.acceptChallengeAttemptContext(undefined);
    state.runShellCommand({ kind: 'next' });
    await settle(harness);
    state.runDialogueCommand({ kind: 'reduced-motion', enabled: true });
    state.runDialogueCommand({ kind: 'play' });
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(state.dialogue()?.status).toBe('ended');
    });
    expect(discussionStep(state)?.status).toBe('complete');

    // Only the content pin changes: every authored step ID stays identical.
    read.mockImplementation(async () => ({
      kind: 'read',
      declaringProject: PROJECT,
      path: DECLARATION_PATH,
      bytes: fixture.declaration,
      commit: COMMIT_B,
      host: 'raw.githubusercontent.com',
      byteLength: fixture.declaration.byteLength,
    }));
    readTraining.mockImplementation(async () => fixture.result(COMMIT_B));
    await state.load();
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(state.phase()).toBe('ready');
    });
    // A same-ID dialogue completion from the old pin is not newer narration's
    // finished state.
    expect(solveStep(state)?.status).toBe('pending');
    expect(discussionStep(state)?.status).toBe('pending');
  });

  it('restores genuine /2 chapter credit on the index under identical pins', async () => {
    const { harness, state } = await open('intro');
    await completeIntroDialogue(harness, state);

    const indexState = await openIndex(harness);
    expect(introRow(indexState)).toMatchObject({
      status: 'complete',
      completedStepCount: 2,
    });
  });

  it('does not restore dialogue credit on the index when the content pin changes', async () => {
    const { harness, state } = await open('intro');
    await completeIntroDialogue(harness, state);

    // Only the content pin changes: every authored step ID stays identical and
    // the `/2` session record is still present.
    flipToCommitB();
    const indexState = await openIndex(harness);
    // The index renders chapter rows without opening a training session, so
    // the progress record itself must belong to the current pins.
    expect(introRow(indexState)).toMatchObject({
      status: 'not-started',
      completedStepCount: 0,
    });
  });

  it('does not restore dialogue credit on the index when the /2 session record is absent', async () => {
    const { harness, state } = await open('intro');
    await completeIntroDialogue(harness, state);
    // The session and progress are separate bounded records: an evicted,
    // never-written or too-large session record must not unlock old credit.
    store.clearTraining(PROJECT, 'replay');

    flipToCommitB();
    const indexState = await openIndex(harness);
    expect(introRow(indexState)).toMatchObject({
      status: 'not-started',
      completedStepCount: 0,
    });
  });

  it('does not restore dialogue credit in the chapter when the /2 session record is absent', async () => {
    const { harness, state } = await open('intro');
    await completeIntroDialogue(harness, state);
    store.clearTraining(PROJECT, 'replay');

    flipToCommitB();
    await state.load();
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(state.phase()).toBe('ready');
    });
    // A fresh training session must not leave the old pin's completed
    // dialogue step or skips in the older progress record.
    expect(solveStep(state)?.status).toBe('pending');
    expect(discussionStep(state)?.status).toBe('pending');
  });

  it('clears private presentation and challenge credit on an authority change', async () => {
    const { harness, state } = await open('intro');
    state.runShellCommand({ kind: 'next' });
    await settle(harness);
    state.runDialogueCommand({ kind: 'reduced-motion', enabled: true });
    state.acceptChallengeAttemptContext({
      challengeId: 'retry-query',
      revision: 1,
      commit: COMMIT_A,
      attemptId: 'attempt-auth',
      nextSubmissionGeneration: 1,
      definitionDigest: 'digest-auth',
    });
    state.runDialogueCommand({ kind: 'play' });
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(state.dialogue()?.waiting).toBe(true);
    });
    state.acceptChallengeValidation({
      challengeId: 'retry-query',
      revision: 1,
      commit: COMMIT_A,
      attemptId: 'attempt-auth',
      submissionGeneration: 1,
      definitionDigest: 'digest-auth',
      outcome: 'passed',
      complete: true,
      assisted: false,
    });
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(solveStep(state)?.status).toBe('complete');
    });

    state.setIdentity('user:someone');
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(state.phase()).toBe('ready');
    });
    expect(solveStep(state)?.status).toBe('pending');
    // The presentation may be re-admitted for the new authority, but no
    // accepted-attempt evidence or previous transcript survives the clear.
    expect(
      state
        .dialogue()
        ?.items.some((item) => item.kind === 'message') ?? false,
    ).toBe(false);

    // A same-uid credential authority change is a separate fence with the same
    // effect: no accepted attempt evidence or presentation survives.
    globalThis.dispatchEvent(new Event(GITHUB_AUTHORITY_CHANGED_EVENT));
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(state.phase()).toBe('ready');
    });
    expect(solveStep(state)?.status).toBe('pending');
  });
});
