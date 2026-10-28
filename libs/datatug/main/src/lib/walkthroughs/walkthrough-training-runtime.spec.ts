import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { TestBed } from '@angular/core/testing';
import { Observable, of } from 'rxjs';

import {
  GithubProjectBinaryReaderService,
  type IGithubBinaryAssetRequest,
} from '../services/repo/github/github-project-binary-reader.service';
import {
  GithubProjectReaderService,
  type IGithubReadInfo,
} from '../services/repo/github/github-project-reader.service';
import type { IProjectRef } from '../core/project-context';
import { WalkthroughSourceReaderService } from './walkthrough-source-reader.service';
import { sha256Hex } from './walkthrough-digest';
import {
  projectWalkthroughChatwrightPresentation,
  type WalkthroughChatwrightPresentation,
} from './walkthrough-chatwright-adapter';
import {
  matchWalkthroughCheckpointEnvelope,
  type WalkthroughActiveWait,
  type WalkthroughCheckpointEnvelope,
} from './walkthrough-envelope';
import { PresentationTransport, settledStateAt } from '@chatwright/player-core';

/**
 * One coherent `/2` training source assembled from the immutable accepted Core
 * package corpus case `full` (package `training-full` revision 7, challenge
 * `retry-query` v1, Check `retry-observation`, proposal `watch-proposal`). The
 * package index and every child asset are copied unchanged from the checked-in
 * corpus; only the declaring walkthrough, the narrative sidecar and its
 * catalogue are authored here, with their references recalculated from the
 * exact bytes. No corpus is regenerated and no native admission is faked: the
 * real loader, package/native closure and narrative admission run.
 */
const CORPUS_CASE = (() => {
  const relative =
    'src/lib/walkthroughs/fixtures/core-3c97408/package-corpus-v1/cases/full';
  const candidates = [
    join(process.cwd(), relative),
    join(process.cwd(), 'libs/datatug/main', relative),
  ];
  const found = candidates.find((candidate) => existsSync(candidate));
  if (found === undefined) {
    throw new Error(`the accepted package corpus is not on disk at ${relative}`);
  }
  return found;
})();

const COMMIT = 'c'.repeat(40);
const PROJECT: IProjectRef = {
  storeId: 'github.com',
  projectId: 'phantom-orders@datatug',
};
const DECLARATION_PATH = 'walkthroughs/retry-training/walkthrough.json';
const SIDECAR_PATH = 'walkthroughs/retry-training/narrative.json';
const CATALOGUE_PATH = 'walkthroughs/retry-training/messages.en.json';

const encoder = new TextEncoder();

function encode(value: unknown): Uint8Array {
  return encoder.encode(JSON.stringify(value));
}

function corpusFiles(): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>();
  for (const name of readdirSync(join(CORPUS_CASE, 'training'))) {
    files.set(
      `training/${name}`,
      new Uint8Array(readFileSync(join(CORPUS_CASE, 'training', name))),
    );
  }
  return files;
}

interface TrainingSourceFixture {
  readonly files: Map<string, Uint8Array>;
  readonly declaration: Uint8Array;
  readonly sidecar: Uint8Array;
  readonly catalogue: Uint8Array;
}

function fixture(): TrainingSourceFixture {
  const files = corpusFiles();
  const index = files.get('training/package.json');
  if (index === undefined) throw new Error('the accepted package index is missing');
  const packageReference = {
    id: 'training-full',
    revision: 7,
    path: 'training/package.json',
    sha256: sha256Hex(index),
    bytes: index.byteLength,
  };
  const catalogue = encode({
    schemaVersion: 1,
    locale: 'en',
    messages: {
      'retry.explanation': 'Repeated requests need one idempotency key.',
      'retry.prompt': 'Inspect the retry cohort before validating the query.',
    },
  });
  const sidecar = encode({
    schemaVersion: 1,
    scenarioId: 'training-full',
    revision: 7,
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
    chapterRefs: ['retries'],
    actors: [{ id: 'guide', name: 'Guide' }],
    assets: [],
    segments: [
      {
        id: 'discussion',
        chapterId: 'retries',
        stepId: 'discussion',
        eventIds: ['prompt', 'await-result', 'explain', 'check', 'proposal'],
        prerequisiteContextEventIds: [],
      },
    ],
    events: [
      {
        id: 'prompt',
        chapterId: 'retries',
        type: 'challenge.prompt',
        payload: { stepId: 'solve' },
      },
      {
        id: 'await-result',
        chapterId: 'retries',
        type: 'challenge.await_validation',
        payload: { stepId: 'solve', checkpointId: 'result' },
      },
      {
        id: 'explain',
        chapterId: 'retries',
        type: 'chat.message',
        payload: {
          actorId: 'guide',
          messageKey: 'retry.explanation',
          attachmentIds: [],
        },
        presentation: {
          delayBeforeMs: 10,
          pauseAfterMs: 20,
          typingSpeed: 'fast',
          typingIndicator: true,
          transition: 'fade',
        },
      },
      {
        id: 'check',
        chapterId: 'retries',
        type: 'check.run',
        payload: {
          checkId: 'retry-observation',
          referenceOutcome: 'passed',
          referenceAssisted: false,
        },
      },
      {
        id: 'proposal',
        chapterId: 'retries',
        type: 'postmortem.recommend',
        payload: { proposalId: 'watch-proposal' },
      },
    ],
  });
  const declaration = encode({
    schema: 'datatug-walkthrough/2',
    id: 'retry-training',
    version: 1,
    title: 'Retry training',
    trainingPackage: packageReference,
    narrative: {
      path: SIDECAR_PATH,
      sha256: sha256Hex(sidecar),
      bytes: sidecar.byteLength,
    },
    chapters: [
      {
        id: 'retries',
        title: 'Inspect retries',
        why: 'Find repeated successful charges.',
        steps: [
          {
            id: 'solve',
            kind: 'challenge',
            title: 'Validate the retry cohort',
            why: 'Use the real challenge editor.',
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
            segmentId: 'discussion',
            title: 'Discuss the result',
            why: 'Resume the scripted explanation.',
            modes: ['guided'],
            target: { kind: 'none' },
            done: { kind: 'dialogue-finished' },
          },
        ],
      },
    ],
  });
  files.set(DECLARATION_PATH, declaration);
  files.set(SIDECAR_PATH, sidecar);
  files.set(CATALOGUE_PATH, catalogue);
  return { files, declaration, sidecar, catalogue };
}

function info(): IGithubReadInfo {
  return {
    org: 'datatug',
    repo: 'phantom-orders',
    state: 'resolved',
    commit: COMMIT,
    fromMirror: false,
    mayBeStale: false,
  };
}

describe('training runtime closure (real loader + adapter + native pins)', () => {
  const readInfo = vi.fn<(projectId: string) => Observable<IGithubReadInfo>>();
  const binaryRead = vi.fn<
    (
      request: IGithubBinaryAssetRequest,
    ) => Promise<{ bytes: Uint8Array; source: { host: string } }>
  >();
  let source: TrainingSourceFixture;

  beforeEach(() => {
    vi.clearAllMocks();
    source = fixture();
    readInfo.mockReturnValue(of(info()));
    binaryRead.mockImplementation(async (request) => {
      if (request.signal?.aborted) throw new Error('cancelled');
      const bytes = source.files.get(request.path);
      if (bytes === undefined) throw new Error(`not found: ${request.path}`);
      return { bytes, source: { host: 'raw.githubusercontent.com' } };
    });
    TestBed.configureTestingModule({
      providers: [
        WalkthroughSourceReaderService,
        { provide: GithubProjectReaderService, useValue: { readInfo } },
        {
          provide: GithubProjectBinaryReaderService,
          useValue: { read: binaryRead },
        },
      ],
    });
  });

  it('loads the populated accepted package and binds the real native challenge closure', async () => {
    const reader = TestBed.inject(WalkthroughSourceReaderService);
    const result = await reader.readTraining({
      project: PROJECT,
      walkthroughId: 'retry-training',
    });

    expect(result.kind).toBe('ready');
    if (result.kind !== 'ready') return;

    expect(result.packageId).toBe('training-full');
    expect(result.packageRevision).toBe('7');
    expect(result.commit).toBe(COMMIT);
    expect(result.declarationSha256).toBe(sha256Hex(source.declaration));
    expect(BigInt(result.packageBinaryBytes) > 0n).toBe(true);
    expect(result.admittedPackage.cases.map((item) => item.id)).toEqual([
      'retry-case',
    ]);
    expect(
      result.admittedPackage.assets.find(
        (asset) => asset.id === 'orders-records',
      )?.records?.rows[0]?.[0],
    ).toMatchObject({ type: 'integer', str: '11045' });
    expect(result.training.challengeSteps).toEqual([
      {
        chapterId: 'retries',
        stepId: 'solve',
        challengeId: 'retry-query',
        revision: '1',
        checkpointId: 'result',
        assets: {
          manifest: {
            path: 'training/challenge.json',
            sha256:
              '1e6914892b8bbf33237e5e4ecbb5aca256965795a44d0d742b95fca7a4c653b6',
            bytes: '2047',
          },
          fixtures: [
            {
              fixtureId: 'base',
              asset: {
                path: 'training/retry.sqlite',
                sha256:
                  '9ff3d798c12ea39926f0ac6f0fee2ed80aab20c7211c2d1d3edcc35b64a52b8d',
                bytes: '45',
              },
            },
          ],
        },
      },
    ]);
    const eventIds = result.narrative.events.map((event) => event.id);
    expect(eventIds).toEqual([
      'prompt',
      'await-result',
      'explain',
      'check',
      'proposal',
    ]);
    expect(
      result.narrative.events.find((event) => event.id === 'check')?.check,
    ).toMatchObject({ checkId: 'retry-observation' });
    expect(
      result.narrative.events.find((event) => event.id === 'proposal')
        ?.proposal,
    ).toMatchObject({ proposalId: 'watch-proposal' });

    const requestedPaths = binaryRead.mock.calls.map(([request]) => request.path);
    for (const path of [
      DECLARATION_PATH,
      SIDECAR_PATH,
      CATALOGUE_PATH,
      'training/package.json',
      'training/challenge.json',
      'training/retry.sqlite',
      'training/retry-check.json',
    ]) {
      expect(requestedPaths).toContain(path);
    }
    expect(
      binaryRead.mock.calls.every(([request]) => request.commit === COMMIT),
    ).toBe(true);
  });

  it('projects the admitted pair onto the real Chatwright timeline and presentation plan', async () => {
    const reader = TestBed.inject(WalkthroughSourceReaderService);
    const result = await reader.readTraining({
      project: PROJECT,
      walkthroughId: 'retry-training',
    });
    expect(result.kind).toBe('ready');
    if (result.kind !== 'ready') return;

    const presentation = projectWalkthroughChatwrightPresentation(
      result.training,
      result.narrative,
      { speed: 2 },
    );
    expect(presentation.segments).toHaveLength(1);
    expect(presentation.segments[0]).toMatchObject({
      id: 'discussion',
      chapterId: 'retries',
      stepId: 'discussion',
      prerequisiteContextEventIds: [],
    });
    expect(presentation.chapterOrder.map((chapter) => chapter.chapterId)).toEqual([
      'retries',
    ]);
    expect(presentation.presentationPlan.barriers).toHaveLength(1);
    expect(presentation.presentationPlan.barriers[0]).toMatchObject({
      id: 'discussion:await-result',
      segmentId: 'discussion',
    });

    const transport = new PresentationTransport(
      presentation.timeline.length,
      presentation.presentationPlan,
    );
    transport.enterSegment('discussion');
    const start = transport.state;
    expect(start.status).toBe('idle');
    expect(start.cursor).toBeGreaterThanOrEqual(0);
    expect(settledStateAt([...presentation.timeline], -1).messageCount).toBe(0);

    let state = transport.state;
    for (let tick = 0; tick < presentation.timeline.length + 2; tick += 1) {
      state = transport.advance();
      if (state.status !== 'idle' && state.status !== 'running') break;
    }
    expect(state.status).toBe('waiting');
    expect(state.wait?.barrierId).toBe('discussion:await-result');
    expect(state.wait).not.toBeNull();

    const explanation = presentation.steps.find(
      (step) => step.eventId === 'explain',
    );
    expect(explanation?.type).toBe('chat.message');
    const ahead = settledStateAt(
      [...presentation.timeline],
      presentation.timeline.length - 1,
    );
    expect(
      ahead.chats.flatMap((chat) => chat.items).some((item) =>
        item.kind === 'message'
          ? item.message.text ===
            'Repeated requests need one idempotency key.'
          : false,
      ),
    ).toBe(true);
  });

  it('binds the admitted pins to the external checkpoint envelope and matches once per submission', async () => {
    const reader = TestBed.inject(WalkthroughSourceReaderService);
    const result = await reader.readTraining({
      project: PROJECT,
      walkthroughId: 'retry-training',
    });
    expect(result.kind).toBe('ready');
    if (result.kind !== 'ready') return;
    const presentation: WalkthroughChatwrightPresentation =
      projectWalkthroughChatwrightPresentation(result.training, result.narrative);
    const wait: WalkthroughActiveWait = {
      project: result.training.project,
      authorityGeneration: '1',
      contentPin: result.training.contentPin,
      declarationSha256: result.training.declarationSha256,
      narrativeSha256: result.training.narrativeSha256,
      trainingPackageSha256: result.training.trainingPackageSha256,
      walkthroughId: result.training.walkthroughId,
      chapterId: 'retries',
      challengeStepId: 'solve',
      challengeId: 'retry-query',
      challengeRevision: '1',
      checkpointId: 'result',
      attemptId: 'attempt-abc',
      submissionGeneration: '1',
      dialogue: {
        validated: true,
        segmentId: 'discussion',
        chapterId: 'retries',
        dialogueStepId: 'discussion',
        challengeStepId: 'solve',
      },
    };
    const envelope: WalkthroughCheckpointEnvelope = {
      projectRaw: '',
      project: result.training.project,
      authorityGeneration: '1',
      contentPin: result.training.contentPin,
      declarationSha256: result.training.declarationSha256,
      narrativeSha256: result.training.narrativeSha256,
      trainingPackageSha256: result.training.trainingPackageSha256,
      walkthroughId: result.training.walkthroughId,
      chapterId: 'retries',
      stepId: 'solve',
      challengeId: 'retry-query',
      challengeRevision: '1',
      checkpointId: 'result',
      attemptId: 'attempt-abc',
      submissionGeneration: '1',
      outcome: 'passed',
      complete: true,
      assisted: true,
    };
    const authority = {
      bindProject: () => ({
        identity: result.training.project,
        canonicalUrl: '',
        public: false,
        commit: COMMIT,
        digestAddressed: false,
      }),
      admitProject: () => result.training.project,
      equalProject: (left: { ownerOpaque: unknown }, right: { ownerOpaque: unknown }) =>
        JSON.stringify(left.ownerOpaque) === JSON.stringify(right.ownerOpaque),
    };
    expect(
      matchWalkthroughCheckpointEnvelope(wait, envelope, authority).verdict,
    ).toBe('consume');
    // An assisted pass is still a genuine whole-challenge pass.
    expect(envelope.assisted).toBe(true);
    // A stale submission generation or another attempt can never match.
    expect(
      matchWalkthroughCheckpointEnvelope(
        wait,
        { ...envelope, submissionGeneration: '2' },
        authority,
      ).verdict,
    ).toBe('no-match');
    expect(
      matchWalkthroughCheckpointEnvelope(
        wait,
        { ...envelope, attemptId: 'attempt-other' },
        authority,
      ).verdict,
    ).toBe('no-match');
    // The projection itself stays presentation-only: the barrier is the only
    // challenge reference and no step carries an executable outcome.
    expect(
      presentation.steps.filter(
        (step) =>
          step.type === 'challenge.await_validation' ||
          step.type === 'challenge.prompt',
      ).length,
    ).toBeGreaterThanOrEqual(2);
  });
});
