import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { RouterTestingHarness } from '@angular/router/testing';
import { By } from '@angular/platform-browser';
import {
  provideRouter,
  Router,
  convertToParamMap,
  type ActivatedRoute,
  type Routes,
} from '@angular/router';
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
import { WALKTHROUGH_TAB_STORE, WalkthroughRouteCoordinator } from './walkthrough-route-coordinator';
import {
  WalkthroughStateStore,
  type WalkthroughTrainingPins,
  type WalkthroughTrainingState,
} from './walkthrough-state';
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
} from './walkthrough-narrative.spec-helper';
import { WalkthroughSourceReaderService } from './walkthrough-source-reader.service';
import type { WalkthroughTrainingSourceReady } from './walkthrough-training-source-loader';
import type { AdmittedTrainingPackage } from './walkthrough-package-contract';
import {
  admitCorpusPackage,
  corpusPackageFiles,
  corpusPackageReference,
} from './walkthrough-training-case.spec-helper';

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
  // The committed Core corpus Case `full` is the actual populated package:
  // Case `retry-case`, Incident `retry-incident`, three typed evidence assets
  // and a real challenge. Nothing about those records is re-authored here.
  const corpusFiles = corpusPackageFiles('full');
  const packageRef = corpusPackageReference(corpusFiles);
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
        eventIds: ['follow-await', 'follow-case-open', 'follow-line'],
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
        id: 'follow-case-open',
        chapterId: 'follow',
        type: 'detective.open',
        payload: { manifestCaseId: 'retry-case' },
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
          {
            id: 'follow-case',
            kind: 'standard',
            title: 'Open the supplied Case',
            why: 'Inspect the supplied Incident, findings and evidence.',
            target: {
              kind: 'training-case',
              manifestCaseId: 'retry-case',
              trainingPackage: {
                id: packageRef.id,
                revision: Number(packageRef.revision),
                path: packageRef.path,
                sha256: packageRef.sha256,
                bytes: Number(packageRef.bytes),
              },
            },
            done: { kind: 'acknowledged' },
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
    readonly admittedPackage: AdmittedTrainingPackage;
  } => {
    const source: WalkthroughSourceContext = {
      project: { ownerOpaque: 'project-one' },
      contentPin: { kind: 'git', commit },
      declarationSha256: sha256Hex(declaration),
    };
    const corpus = admitCorpusPackage('full', {
      project: source.project,
      contentPin: source.contentPin,
      declarationSha256: source.declarationSha256,
      narrativeSha256: sha256Hex(sidecar),
    });
    const binding: WalkthroughOwnerBindingKey = {
      project: source.project,
      contentPin: source.contentPin,
      declarationSha256: source.declarationSha256,
      package: packageRef,
    };
    const owner = new FakeNarrativeOwner(binding);
    owner.ref = corpus.reference;
    owner.packageAssets = corpus.pkg.assets.map((asset) => ({
      ...asset.reference,
    }));
    owner.packageCases = corpus.pkg.cases.map((item) => item.id);
    owner.admittedAssets = new Set([
      ...admittedAssets,
      ...corpus.pkg.assets.map(
        (asset) =>
          `${asset.reference.path}\u0000${asset.reference.sha256}\u0000${asset.reference.bytes}`,
      ),
    ]);
    owner.narrative = {
      binding,
      assets: corpus.pkg.assets.map((asset) => ({
        assetId: asset.id,
        kind: asset.kind,
        reference: { ...asset.reference },
        bytes: asset.reference.bytes,
      })),
      cases: corpus.pkg.cases.map((item) => item.id),
      incidents: corpus.pkg.incidents.map((item) => item.id),
      checks: corpus.pkg.checks.map((item) => item.id),
      queries: corpus.pkg.queries.map((item) => item.id),
      proposals: corpus.pkg.proposals.map((item) => item.id),
      presentationTargets: corpus.pkg.presentationTargets.map((item) => item.id),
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
      admittedPackage: corpus.pkg,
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
        admittedPackage: admitted.admittedPackage,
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

/**
 * The matched route of a challenge query page: a project address with no
 * walkthrough parameters, exactly what the root host and query page bind.
 */
function coldChallengeRoute(): ActivatedRoute {
  const params = { storeId: PROJECT.storeId, projectId: PROJECT.projectId };
  const snapshot = {
    params,
    paramMap: convertToParamMap(params),
    queryParamMap: convertToParamMap({}),
    data: { challenge: true },
  };
  return {
    snapshot: { ...snapshot, pathFromRoot: [snapshot] },
  } as unknown as ActivatedRoute;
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
    caseId?: string,
  ): Promise<{
    harness: RouterTestingHarness;
    state: WalkthroughPageComponent['state'];
  }> {
    const harness = await RouterTestingHarness.create();
    const target =
      caseId === undefined
        ? url(chapterId)
        : `${url(chapterId)}&case=${encodeURIComponent(caseId)}`;
    await harness.navigateByUrl(target, WalkthroughPageComponent);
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

  function pins(commit = COMMIT_A): WalkthroughTrainingPins {
    return {
      contentPin: { kind: 'git', commit },
      declarationSha256: fixture.bundle.declarationSha256,
      narrativeSha256: fixture.bundle.narrativeSha256,
      trainingPackageSha256: fixture.bundle.trainingPackageSha256,
    };
  }

  function acceptedSolve(
    assisted: boolean | undefined,
    attemptId: string,
  ): WalkthroughTrainingState['completions'][number] {
    return {
      chapterId: 'intro',
      challengeStepId: 'solve',
      challengeId: 'retry-query',
      challengeRevision: '1',
      checkpointId: 'result',
      attemptId,
      submissionGeneration: '1',
      outcome: 'passed',
      complete: true,
      ...(assisted === undefined ? {} : { assisted }),
    };
  }

  function trainingRecord(
    completions: WalkthroughTrainingState['completions'],
    commit = COMMIT_A,
  ): WalkthroughTrainingState {
    return {
      namespace: 'datatug-walkthrough/2',
      version: 1,
      declaringProject: PROJECT,
      walkthroughId: 'replay',
      pins: pins(commit),
      authorityGeneration: '1',
      completions,
    };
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

  it('a cold challenge target joins the one real pointer admission before declaring its exact bytes', async () => {
    // Establish the real `/2` session and the tab pointer a reload keeps.
    const established = await open('intro');
    expect(established.state.training()).toBeDefined();
    expect(store.readActivePointer().status).toBe('found');

    // A cold reload constructs a fresh root owner over the same tab store; its
    // training admission has not started yet when the challenge page asks.
    TestBed.resetTestingModule();
    configureTestBed();
    const cold = TestBed.inject(WalkthroughRouteCoordinator);
    const route = coldChallengeRoute();
    const pin = {
      challengeId: 'retry-query',
      revision: 1,
      commit: COMMIT_A,
    } as const;
    expect(cold.declaredChallengeAssets(PROJECT, pin)).toBeUndefined();

    // Gate the one cold declaration read so the wait and the join are observable.
    let release!: (value: unknown) => void;
    read.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const readsBefore = read.mock.calls.length;
    let settled = false;
    const pending = cold.declaredChallengeAssetsForRoute(
      route,
      PROJECT,
      pin,
      new AbortController().signal,
    );
    void pending.then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      },
    );
    // The root host's own re-entry of the same route joins the exact in-flight
    // admission instead of starting a second read.
    const joined = cold.enterRoute(route);
    await Promise.resolve();
    expect(settled).toBe(false);
    expect(read.mock.calls.length).toBe(readsBefore + 1);

    release({
      kind: 'read',
      declaringProject: PROJECT,
      path: DECLARATION_PATH,
      bytes: fixture.declaration,
      commit: COMMIT_A,
      host: 'raw.githubusercontent.com',
      byteLength: fixture.declaration.byteLength,
    });
    await Promise.all([pending, joined]);
    expect(read.mock.calls.length).toBe(readsBefore + 1);
    expect(cold.training()).toBeDefined();
    // This fixture's challenge step declares no package asset map, so the
    // honest answer is "no training bytes": the ordinary canonical challenge
    // path stays available.
    await expect(pending).resolves.toBeUndefined();
  });

  it('keeps an ordinary /1 source failure on the canonical challenge path', async () => {
    // A legitimate ordinary `/1` pointer is retained by this tab.
    read.mockImplementation(async () => ({
      kind: 'read',
      declaringProject: PROJECT,
      path: DECLARATION_PATH,
      bytes: declarationV1(),
      commit: COMMIT_A,
      host: 'raw.githubusercontent.com',
      byteLength: declarationV1().byteLength,
    }));
    await open('intro');
    expect(store.readActivePointer().status).toBe('found');

    // On a cold challenge open that ordinary source now fails. It must stay a
    // non-training context: the standalone challenge keeps canonical bytes and
    // never turns into a hard training error.
    read.mockImplementation(async () => ({
      kind: 'unavailable',
      reason: 'source-unavailable',
      message: 'The walkthrough source is no longer available.',
    }));
    TestBed.resetTestingModule();
    configureTestBed();
    const cold = TestBed.inject(WalkthroughRouteCoordinator);
    const answer = await cold.declaredChallengeAssetsForRoute(
      coldChallengeRoute(),
      PROJECT,
      { challengeId: 'retry-query', revision: 1, commit: COMMIT_A },
      new AbortController().signal,
    );
    expect(answer).toBeUndefined();
    expect(cold.training()).toBeUndefined();
    expect(cold.failure()?.kind).toBe('source');
    expect(cold.phase()).toBe('error');
  });

  it('fences a cold challenge wait when the challenge open is aborted', async () => {
    await open('intro');
    expect(store.readActivePointer().status).toBe('found');
    TestBed.resetTestingModule();
    configureTestBed();
    const cold = TestBed.inject(WalkthroughRouteCoordinator);
    const controller = new AbortController();
    const pending = cold.declaredChallengeAssetsForRoute(
      coldChallengeRoute(),
      PROJECT,
      { challengeId: 'retry-query', revision: 1, commit: COMMIT_A },
      controller.signal,
    );
    controller.abort();
    await expect(pending).rejects.toThrow('cancelled');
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

  it('never turns a finished Watch into Play validation', async () => {
    const { harness, state } = await open('intro');
    state.runShellCommand({ kind: 'next' });
    await settle(harness);
    const firstIndex = state.dialogue()?.firstIndex ?? 0;
    const lastIndex = state.dialogue()?.lastIndex ?? 0;

    state.runDialogueCommand({ kind: 'reduced-motion', enabled: true });
    state.runDialogueCommand({ kind: 'mode', mode: 'watch' });
    state.runDialogueCommand({ kind: 'seek', index: firstIndex });
    state.runDialogueCommand({ kind: 'play' });
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(state.dialogue()?.status).toBe('ended');
    });
    // Watch showed the labelled reference outcome and credited nothing.
    expect(solveStep(state)?.status).toBe('pending');
    expect(discussionStep(state)?.status).toBe('pending');

    // Switching back to Play and replaying from the start must stop at the
    // unresolved mapped checkpoint, without any native validation.
    state.runDialogueCommand({ kind: 'mode', mode: 'play' });
    state.runDialogueCommand({ kind: 'seek', index: firstIndex });
    state.runDialogueCommand({ kind: 'play' });
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(state.dialogue()?.waiting).toBe(true);
    });
    expect(state.dialogue()?.cursor).toBe(firstIndex);
    expect(state.dialogue()?.wait?.stepId).toBe('solve');
    expect(solveStep(state)?.status).toBe('pending');
    expect(discussionStep(state)?.status).toBe('pending');

    // Seeking past the checkpoint inside Play is a preview: the next Play tick
    // still clamps to the unresolved barrier instead of completing.
    state.runDialogueCommand({ kind: 'seek', index: lastIndex });
    state.runDialogueCommand({ kind: 'play' });
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(state.dialogue()?.waiting).toBe(true);
    });
    expect(state.dialogue()?.cursor).toBe(firstIndex);
    expect(discussionStep(state)?.status).toBe('pending');
  });

  it('stops a mid-Watch switch to Play at the unresolved checkpoint', async () => {
    const { harness, state } = await open('intro');
    state.runShellCommand({ kind: 'next' });
    await settle(harness);
    const firstIndex = state.dialogue()?.firstIndex ?? 0;

    state.runDialogueCommand({ kind: 'reduced-motion', enabled: true });
    state.runDialogueCommand({ kind: 'mode', mode: 'watch' });
    state.runDialogueCommand({ kind: 'seek', index: firstIndex });
    state.runDialogueCommand({ kind: 'play' });
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(
        state
          .dialogue()
          ?.items.some(
            (item) =>
              item.kind === 'message' &&
              item.text === 'Chapter one context line.',
          ),
      ).toBe(true);
    });

    // The real native attempt arrives while the reference view is playing. It
    // must survive the Play lifetime rebuild instead of being discarded.
    state.acceptChallengeAttemptContext({
      challengeId: 'retry-query',
      revision: 1,
      commit: COMMIT_A,
      attemptId: 'attempt-after-watch',
      nextSubmissionGeneration: 1,
      definitionDigest: 'digest-after-watch',
    });

    // The reference projection is past the barrier; Play must re-open it.
    state.runDialogueCommand({ kind: 'mode', mode: 'play' });
    state.runDialogueCommand({ kind: 'play' });
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(state.dialogue()?.waiting).toBe(true);
    });
    expect(state.dialogue()?.cursor).toBe(firstIndex);
    expect(solveStep(state)?.status).toBe('pending');
    expect(discussionStep(state)?.status).toBe('pending');

    // A genuine accepted native pass still resumes this exact wait.
    state.acceptChallengeValidation({
      challengeId: 'retry-query',
      revision: 1,
      commit: COMMIT_A,
      attemptId: 'attempt-after-watch',
      submissionGeneration: 1,
      definitionDigest: 'digest-after-watch',
      outcome: 'passed',
      complete: true,
      assisted: false,
    });
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(state.dialogue()?.status).toBe('ended');
    });
    expect(solveStep(state)?.status).toBe('complete');
    expect(discussionStep(state)?.status).toBe('complete');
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

  it('offers the current chapter Case from a Guided detective marker and keeps the same guide', async () => {
    const { harness, state } = await open('follow');
    state.runShellCommand({ kind: 'next' });
    await settle(harness);
    state.runDialogueCommand({
      kind: 'seek',
      index: state.dialogue()?.lastIndex ?? 0,
    });
    await settle(harness);

    const marker = state.dialogue()?.items.find(
      (item) => item.kind === 'marker' && item.action?.kind === 'view-case',
    );
    expect(marker).toBeDefined();
    if (
      marker === undefined ||
      marker.kind !== 'marker' ||
      marker.action?.kind !== 'view-case'
    ) {
      return;
    }
    const caseLink = marker.action;
    expect(caseLink.stepId).toBe('follow-case');
    expect(caseLink.href).toContain('/walkthrough/replay/follow');
    expect(caseLink.href).toContain('case=retry-case');
    const cursorBefore = state.dialogue()?.cursor;

    await harness.navigateByUrl(caseLink.href);
    await harness.fixture.whenStable();
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(state.caseView()?.id).toBe('retry-case');
    });
    // Opening the Case is presentation only: it neither completes the Case
    // step nor moves the dialogue that was waiting in the guide.
    expect(state.dialogue()?.cursor).toBe(cursorBefore);
    expect(state.dialogue()?.segmentId).toBe('follow-talk');
    expect(
      state.steps().find((row) => row.step.id === 'follow-case')?.status,
    ).toBe('pending');

    // The panel's real Back to guide address closes the Case and returns to the
    // same waiting guide.
    await harness.navigateByUrl(state.caseGuideHref());
    await harness.fixture.whenStable();
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(state.caseView()).toBeUndefined();
    });
    expect(state.dialogue()?.segmentId).toBe('follow-talk');
    expect(state.dialogue()?.cursor).toBe(cursorBefore);
    expect(
      state.steps().find((row) => row.step.id === 'follow-case')?.status,
    ).toBe('pending');
  });

  it('shows only declared prerequisite context on direct entry and keeps the earlier chapter not started', async () => {
    const { harness, state } = await open('follow');
    state.runShellCommand({ kind: 'next' });
    await settle(harness);
    expect(state.cursorStepId()).toBe('follow-discussion');
    // A dialogue step's authored `none` target is presented here; it is not a
    // missing page and must not raise the generic notice.
    expect(state.shellView()?.notice).toBeNull();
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
    expect(state.trainingSummary()?.solvedChallengeChapters).toBe(0);
    expect(state.trainingSummary()?.assistance).toBe('none');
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

  it('defaults reduced motion from the operating system when nothing is stored', async () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn((query: string) => ({
        matches: query === '(prefers-reduced-motion: reduce)',
        media: query,
      })),
    );
    try {
      const { state } = await open('intro');
      expect(state.reducedMotion()).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('paces the authored typing rate and shows settled text when seeking', async () => {
    const { harness, state } = await open('intro');
    state.acceptChallengeAttemptContext({
      challengeId: 'retry-query',
      revision: 1,
      commit: COMMIT_A,
      attemptId: 'attempt-typing',
      nextSubmissionGeneration: 1,
      definitionDigest: 'digest-typing',
    });
    state.acceptChallengeValidation({
      challengeId: 'retry-query',
      revision: 1,
      commit: COMMIT_A,
      attemptId: 'attempt-typing',
      submissionGeneration: 1,
      definitionDigest: 'digest-typing',
      outcome: 'passed',
      complete: true,
      assisted: false,
    });
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(solveStep(state)?.status).toBe('complete');
    });
    state.runShellCommand({ kind: 'next' });
    await settle(harness);
    // This proof is about motion; an explicit choice also pins the OS default.
    state.runDialogueCommand({ kind: 'reduced-motion', enabled: false });
    await settle(harness);
    state.runDialogueCommand({ kind: 'play' });
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(state.dialogue()?.typing).toBeDefined();
    });
    const message = state
      .dialogue()
      ?.items.find(
        (item) =>
          item.kind === 'message' &&
          item.text === 'Chapter one context line.',
      );
    const typing = state.dialogue()?.typing;
    expect(message).toBeDefined();
    const characters = Array.from(
      message?.kind === 'message' ? message.text : '',
    ).length;
    expect(typing?.characterCount).toBe(characters);
    // The authored default preset is natural · 30 cps at the 1× speed stop.
    expect(typing?.durationMs).toBe(Math.ceil((characters * 1000) / 30));
    expect(state.dialogue()?.typingPreset).toBe('authored');

    // Pause freezes the same transient reveal; the settled content is intact.
    state.runDialogueCommand({ kind: 'pause' });
    expect(state.dialogue()?.status).toBe('paused');
    expect(state.dialogue()?.typing?.itemId).toBe(typing?.itemId);
    expect(
      state
        .dialogue()
        ?.items.some(
          (item) =>
            item.kind === 'message' &&
            item.text === 'Chapter one context line.',
        ),
    ).toBe(true);

    // A seek is a direct reconstruction: no animation, full settled text.
    state.runDialogueCommand({
      kind: 'seek',
      index: (state.dialogue()?.firstIndex ?? 0) + 1,
    });
    await settle(harness);
    expect(state.dialogue()?.typing).toBeUndefined();
    expect(
      state
        .dialogue()
        ?.items.find(
          (item) =>
            item.kind === 'message' &&
            item.text === 'Chapter one context line.',
        ),
    ).toBeDefined();
  });

  it('honours the remaining step delay on pause/resume and presentation reprojection', async () => {
    const { harness, state } = await open('intro');
    state.acceptChallengeAttemptContext({
      challengeId: 'retry-query',
      revision: 1,
      commit: COMMIT_A,
      attemptId: 'attempt-pause-remainder',
      nextSubmissionGeneration: 1,
      definitionDigest: 'digest-pause-remainder',
    });
    state.acceptChallengeValidation({
      challengeId: 'retry-query',
      revision: 1,
      commit: COMMIT_A,
      attemptId: 'attempt-pause-remainder',
      submissionGeneration: 1,
      definitionDigest: 'digest-pause-remainder',
      outcome: 'passed',
      complete: true,
      assisted: false,
    });
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(solveStep(state)?.status).toBe('complete');
    });
    state.runShellCommand({ kind: 'next' });
    await settle(harness);
    state.runDialogueCommand({ kind: 'reduced-motion', enabled: false });
    await settle(harness);

    // Let the real driver land on a typed message first; from then on the
    // coordinator's driver, not the component's reveal timer, owns the
    // interval. A controlled clock proves pause/resume and a speed change do
    // not skip the authored typing/pause time.
    state.runDialogueCommand({ kind: 'play' });
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(state.dialogue()?.typing).toBeDefined();
    });
    const typing = state.dialogue()?.typing;
    const typingCursor = state.dialogue()?.cursor;

    state.runDialogueCommand({ kind: 'pause' });
    expect(state.dialogue()?.status).toBe('paused');

    vi.useFakeTimers();
    try {
      state.runDialogueCommand({ kind: 'play' });
      await vi.advanceTimersByTimeAsync(80);
      harness.detectChanges();
      expect(state.dialogue()?.cursor).toBe(typingCursor);
      expect(state.dialogue()?.typing?.itemId).toBe(typing?.itemId);

      // Reprojection replaces the timing fields; it must wait the recomputed
      // current step, never advance on its own.
      state.runDialogueCommand({ kind: 'speed', speed: 2 });
      await vi.advanceTimersByTimeAsync(0);
      harness.detectChanges();
      expect(state.dialogue()?.cursor).toBe(typingCursor);

      await vi.advanceTimersByTimeAsync(5000);
      harness.detectChanges();
      expect(state.dialogue()?.cursor).not.toBe(typingCursor);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the typing preset as a private presentation preference', async () => {
    const { harness, state } = await open('intro');
    state.runShellCommand({ kind: 'next' });
    await settle(harness);
    expect(state.typingPreset()).toBe('authored');
    state.runDialogueCommand({ kind: 'typing', preset: 'fast' });
    await settle(harness);
    expect(state.typingPreset()).toBe('fast');

    const opened = store.openTraining({
      declaringProject: PROJECT,
      walkthroughId: 'replay',
      pins: pins(),
    });
    expect(opened.state.presentation?.typingPreset).toBe('fast');

    await state.load();
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(state.phase()).toBe('ready');
    });
    expect(state.typingPreset()).toBe('fast');
  });

  it('reports zero genuine progress on a mid-story entry and offers earlier chapters', async () => {
    const { harness, state } = await open('follow');
    const summary = state.trainingSummary();
    expect(summary).toBeDefined();
    expect(summary?.solvedChallengeChapters).toBe(0);
    expect(summary?.challengeChapterCount).toBe(1);
    expect(summary?.acceptedCheckpoints).toBe(0);
    expect(summary?.mappedCheckpoints).toBe(1);
    expect(summary?.assistance).toBe('none');
    expect(summary?.storyComplete).toBe(false);
    expect(summary?.completionLabel).toContain('0 of 1 challenge chapters solved');
    expect(summary?.incompleteEarlier.map((row) => row.chapterId)).toEqual([
      'intro',
    ]);
    const completion = state.shellView()?.completion;
    expect(completion?.endOffer).toBe(true);
    expect(completion?.complete).toBe(false);
    expect(completion?.incomplete[0]?.href).toContain(
      '/walkthrough/replay/intro',
    );
    expect(completion?.incomplete[0]?.statusLabel).toBe('Not started');
    await settle(harness);
  });

  it('never counts a skipped step as a solved challenge chapter', async () => {
    const { harness, state } = await open('intro');
    state.runShellCommand({ kind: 'skip' });
    await settle(harness);
    expect(solveStep(state)?.status).toBe('skipped');
    expect(discussionStep(state)?.status).toBe('pending');
    const summary = state.trainingSummary();
    expect(summary?.solvedChallengeChapters).toBe(0);
    expect(summary?.acceptedCheckpoints).toBe(0);
    expect(summary?.assistance).toBe('none');
    expect(summary?.storyComplete).toBe(false);
    expect(summary?.completionLabel).toContain('Progress only');
  });

  it('counts only genuine accepted native passes and retains their assistance', async () => {
    const { harness, state } = await open('intro');
    state.runShellCommand({ kind: 'next' });
    await settle(harness);
    state.runDialogueCommand({ kind: 'reduced-motion', enabled: true });
    state.acceptChallengeAttemptContext({
      challengeId: 'retry-query',
      revision: 1,
      commit: COMMIT_A,
      attemptId: 'attempt-summary',
      nextSubmissionGeneration: 1,
      definitionDigest: 'digest-summary',
    });
    state.runDialogueCommand({ kind: 'play' });
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(state.dialogue()?.waiting).toBe(true);
    });
    // A preview seek before the pass adds nothing; Play clamps back to the
    // still-unresolved checkpoint.
    state.runDialogueCommand({
      kind: 'seek',
      index: state.dialogue()?.lastIndex ?? 0,
    });
    expect(state.trainingSummary()?.solvedChallengeChapters).toBe(0);
    expect(state.trainingSummary()?.assistance).toBe('none');
    state.runDialogueCommand({ kind: 'play' });
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(state.dialogue()?.waiting).toBe(true);
    });

    state.acceptChallengeValidation({
      challengeId: 'retry-query',
      revision: 1,
      commit: COMMIT_A,
      attemptId: 'attempt-summary',
      submissionGeneration: 1,
      definitionDigest: 'digest-summary',
      outcome: 'passed',
      complete: true,
      assisted: true,
    });
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(state.dialogue()?.status).toBe('ended');
    });
    const summary = state.trainingSummary();
    expect(summary?.solvedChallengeChapters).toBe(1);
    expect(summary?.acceptedCheckpoints).toBe(1);
    expect(summary?.completionCount).toBe(1);
    expect(summary?.assistance).toBe('assisted');
    expect(summary?.assistedCompletions).toBe(1);
    expect(summary?.storyComplete).toBe(false);
    expect(summary?.assistanceLabel).toContain('Assisted');

    // The bounded private `/2` record carries the genuine assistance metadata.
    const opened = store.openTraining({
      declaringProject: PROJECT,
      walkthroughId: 'replay',
      pins: pins(),
    });
    expect(opened.state.completions).toHaveLength(1);
    expect(opened.state.completions[0]?.assisted).toBe(true);

    await state.load();
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(state.phase()).toBe('ready');
    });
    expect(state.trainingSummary()?.solvedChallengeChapters).toBe(1);
    expect(state.trainingSummary()?.assistance).toBe('assisted');

    // Replay story resets presentation and the /1 cursor but keeps the accepted
    // attempt evidence, so the summary still counts exactly one genuine pass.
    await state.restart();
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(state.phase()).toBe('ready');
    });
    expect(state.trainingSummary()?.solvedChallengeChapters).toBe(1);
    expect(state.trainingSummary()?.assistance).toBe('assisted');
  });

  it('labels a legacy accepted record with missing assistance as unknown', async () => {
    store.writeTraining(trainingRecord([acceptedSolve(undefined, 'legacy-1')]));
    const { harness, state } = await open('intro');
    const summary = state.trainingSummary();
    expect(summary?.solvedChallengeChapters).toBe(1);
    expect(summary?.assistance).toBe('unknown');
    expect(summary?.unknownAssistedCompletions).toBe(1);
    expect(summary?.assistanceLabel).toContain('unknown assistance');
    expect(summary?.assistanceLabel).not.toContain('Unassisted');
    // A legacy record without presentation preferences keeps the authored pace.
    expect(state.typingPreset()).toBe('authored');
    await settle(harness);
  });

  it('claims the story complete only when every declared step and checkpoint is accepted', async () => {
    const allSteps = fixture.bundle.declaration.chapters.flatMap((chapter) =>
      chapter.steps.map((step) => step.id),
    );
    // `/2` progress is self-pinned: the exact four training pins are the record
    // identity, so this fixture's genuine progress must be written under them.
    const progress = store.openProgress({
      declaringProject: PROJECT,
      walkthroughId: 'replay',
      revision: fixture.bundle.declaration.revision,
      stepIds: allSteps,
      format: '2',
      pins: pins(),
    });
    const write = progress.applyBatch(progress.batchBaseline.token, {
      completed: allSteps,
      captures: [],
    });
    expect(write.applied).toBe(true);
    store.writeTraining(trainingRecord([acceptedSolve(false, 'accepted-all')]));

    const { harness, state } = await open('follow');
    const summary = state.trainingSummary();
    expect(summary?.solvedChallengeChapters).toBe(1);
    expect(summary?.acceptedCheckpoints).toBe(1);
    expect(summary?.assistance).toBe('unassisted');
    expect(summary?.storyComplete).toBe(true);
    expect(summary?.completionLabel).toContain('Story complete');
    const completion = state.shellView()?.completion;
    expect(completion?.complete).toBe(true);
    expect(completion?.incomplete).toEqual([]);
    await settle(harness);
  });

  async function openCaseFromGuide(): Promise<{
    harness: RouterTestingHarness;
    state: WalkthroughPageComponent['state'];
  }> {
    const opened = await open('follow');
    opened.state.runShellCommand({ kind: 'next' });
    await settle(opened.harness);
    expect(opened.state.cursorStepId()).toBe('follow-discussion');
    opened.state.runShellCommand({ kind: 'next' });
    await settle(opened.harness);
    expect(opened.state.cursorStepId()).toBe('follow-case');
    opened.state.runShellCommand({ kind: 'show-target' });
    await vi.waitFor(() => {
      opened.harness.detectChanges();
      expect(opened.state.caseView()?.id).toBe('retry-case');
      expect(TestBed.inject(Router).url).toContain('case=retry-case');
    });
    return opened;
  }

  function caseViewElement(harness: RouterTestingHarness): HTMLElement | null {
    return (harness.fixture.nativeElement as HTMLElement).querySelector(
      '[data-testid="training-case-view"]',
    );
  }

  it('opens the admitted Case from the chapter guide without completing or reading again', async () => {
    const { harness, state } = await open('follow');
    const readsBefore = readTraining.mock.calls.length;
    state.runShellCommand({ kind: 'next' });
    await settle(harness);
    state.runShellCommand({ kind: 'next' });
    await settle(harness);
    expect(state.cursorStepId()).toBe('follow-case');
    expect(state.caseView()).toBeUndefined();

    state.runShellCommand({ kind: 'show-target' });
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(state.caseView()?.id).toBe('retry-case');
      expect(TestBed.inject(Router).url).toContain('case=retry-case');
    });

    expect(TestBed.inject(Router).url).toContain('case=retry-case');
    expect(readTraining).toHaveBeenCalledTimes(readsBefore);
    const element = harness.fixture.nativeElement as HTMLElement;
    const panel = caseViewElement(harness);
    expect(panel).not.toBeNull();
    expect(
      panel?.querySelector('[data-testid="training-case-title"]')?.textContent,
    ).toContain('Retry case');
    expect(element.textContent).toContain('Retry storm');
    expect(element.textContent).toContain('Retries cluster by status.');
    expect(element.textContent).toContain(
      'Retry storm notes: requests repeat per status.',
    );
    expect(element.textContent).toContain('11045');
    expect(element.textContent).toContain('NULL');
    expect(element.textContent).toContain('First retry.');
    expect(element.textContent).toContain('Fictional analyst 😀');
    expect(element.textContent).not.toContain('retry-body');
    expect(element.textContent).not.toContain('retry-manifest');
    expect(element.textContent).not.toContain('retry-fixture');
    expect(element.textContent).not.toContain('SELECT');
    // Viewing is presentation only: every step stays pending and the cursor
    // does not move, while the guide/chapter links remain real.
    expect(state.steps().every((row) => row.status === 'pending')).toBe(true);
    expect(state.steps().find((row) => row.step.id === 'follow-case')?.status).toBe(
      'pending',
    );
    expect(state.terminal()).toBeUndefined();
    expect(
      element.querySelector('[data-testid="walkthrough-chapter"]'),
    ).not.toBeNull();
  });

  it('restores the same pinned Case on a cold deep link without awarding anything', async () => {
    const { harness, state } = await open('follow', 'retry-case');
    expect(readTraining).toHaveBeenCalledTimes(1);
    expect(state.caseView()?.id).toBe('retry-case');
    expect(TestBed.inject(Router).url).toContain('case=retry-case');
    expect(caseViewElement(harness)).not.toBeNull();
    expect(state.steps().every((row) => row.status === 'pending')).toBe(true);
    expect(state.cursorStepId()).toBe('follow-look');
    expect(state.terminal()).toBeUndefined();
  });

  it('refuses a missing Case visibly without a Work fallback', async () => {
    const missing = await open('follow', 'missing-case');
    expect(missing.state.caseRefusal()).toMatchObject({
      kind: 'missing',
      caseId: 'missing-case',
    });
    expect(caseViewElement(missing.harness)).toBeNull();
    const refusal = (
      missing.harness.fixture.nativeElement as HTMLElement
    ).querySelector('[data-testid="training-case-refusal"]');
    expect(refusal).not.toBeNull();
    expect(refusal?.textContent).toContain(
      'not declared by the training package',
    );
    expect(
      (missing.harness.fixture.nativeElement as HTMLElement).querySelector(
        '[data-testid="walkthrough-chapter"]',
      ),
    ).not.toBeNull();
    const back = refusal?.querySelector('a');
    expect(back?.textContent).toContain('Back to guide');
    expect(back?.getAttribute('href') ?? '').not.toContain('case=');
  });

  it('refuses a Case bound to a different chapter visibly', async () => {
    const foreign = await open('intro', 'retry-case');
    await vi.waitFor(() => {
      foreign.harness.detectChanges();
      expect(foreign.state.caseRefusal()?.kind).toBe('foreign');
    });
    expect(caseViewElement(foreign.harness)).toBeNull();
    expect(
      (foreign.harness.fixture.nativeElement as HTMLElement).querySelector(
        '[data-testid="training-case-refusal"]',
      )?.textContent,
    ).toContain('different chapter');
  });

  it('closes the Case back to the same guide and keeps the existing challenge flow real', async () => {
    const { harness, state } = await openCaseFromGuide();
    const element = harness.fixture.nativeElement as HTMLElement;
    const back = element.querySelector(
      '[data-testid="training-case-back"]',
    ) as HTMLAnchorElement | null;
    expect(back).not.toBeNull();
    expect(back?.tagName).toBe('A');
    const guideHref = back?.getAttribute('href') ?? '';
    expect(guideHref).toContain('/walkthrough/replay/follow');
    expect(guideHref).not.toContain('case=');
    expect(guideHref).toBe(state.caseGuideHref());
    back?.click();
    await settle(harness);
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(state.caseView()).toBeUndefined();
    });
    expect(caseViewElement(harness)).toBeNull();
    expect(TestBed.inject(Router).url).not.toContain('case=');
    expect(state.chapterId()).toBe('follow');
    expect(state.cursorStepId()).toBe('follow-case');
    expect(state.steps().find((row) => row.step.id === 'follow-case')?.status).toBe(
      'pending',
    );
    const chapterHeading = element.querySelector(
      '[data-testid="walkthrough-chapter-heading"]',
    ) as HTMLElement | null;
    expect(chapterHeading).not.toBeNull();
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(document.activeElement).toBe(chapterHeading);
    });
    // The real challenge step of the earlier chapter is untouched.
    expect(
      state.declaration()?.chapters
        .find((chapter) => chapter.id === 'intro')
        ?.steps.find((step) => step.id === 'solve')?.target.kind,
    ).toBe('challenge');
  });

  it('clears the displayed Case on an identity change and re-admits only the pinned declaration', async () => {
    const { harness, state } = await openCaseFromGuide();
    state.setIdentity('user:case-authority-change');
    expect(state.caseView()).toBeUndefined();
    harness.detectChanges();
    expect(caseViewElement(harness)).toBeNull();
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(state.phase()).toBe('ready');
    });
    // The same address is re-read under the new authority: the Case must be the
    // newly validated admitted projection, never the old displayed object.
    expect(state.caseView()?.id).toBe('retry-case');
    expect(state.steps().every((row) => row.status === 'pending')).toBe(true);
  });

  it('clears the displayed Case on a source pin change before re-validating it', async () => {
    const { harness, state } = await openCaseFromGuide();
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
    const pending = state.load();
    expect(state.caseView()).toBeUndefined();
    harness.detectChanges();
    expect(caseViewElement(harness)).toBeNull();
    await pending;
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(state.phase()).toBe('ready');
    });
    expect(state.caseView()?.id).toBe('retry-case');
    expect(state.steps().every((row) => row.status === 'pending')).toBe(true);
  });

  it('clears the displayed Case on a chapter change', async () => {
    const { harness, state } = await openCaseFromGuide();
    state.openChapter('intro');
    await settle(harness);
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(state.chapterId()).toBe('intro');
      expect(state.phase()).toBe('ready');
    });
    expect(state.caseView()).toBeUndefined();
    expect(state.caseRefusal()).toBeUndefined();
    expect(caseViewElement(harness)).toBeNull();
  });

  it('clears the displayed Case on destroy', async () => {
    const { harness, state } = await openCaseFromGuide();
    expect(state.caseView()).toBeDefined();
    state.destroy();
    expect(state.caseView()).toBeUndefined();
    harness.detectChanges();
    expect(caseViewElement(harness)).toBeNull();
  });
});
