import { describe, expect, it } from 'vitest';
import {
  PresentationTransport,
  settledStateAt,
  type Step,
} from '@chatwright/player-core';

import {
  admitWalkthroughNarrative,
  type WalkthroughAdmittedNarrative,
} from './walkthrough-closure';
import {
  resolveWalkthroughTraining,
  type WalkthroughAdmittedTraining,
  type WalkthroughSourceContext,
} from './walkthrough-source';
import { WALKTHROUGH_SCHEMA_V2 } from './walkthrough-contract';
import { parseWalkthroughTrainingDeclaration } from './walkthrough-declaration';
import { sha256Hex } from './walkthrough-digest';
import {
  admissionInput,
  catalogueBytesFixture,
  catalogueReferenceAt,
  FakeNarrativeOwner,
  fakeAuthority,
  FIXTURE_COMMIT,
  newNarrativeFixture,
  packageReferenceFixture,
  type NarrativeFixture,
} from './walkthrough-narrative.spec-helper';
import {
  projectWalkthroughChatwrightPresentation,
  type WalkthroughChatwrightChatStep,
  type WalkthroughChatwrightInertStep,
  type WalkthroughChatwrightPresentation,
  type WalkthroughChatwrightPresentationOptions,
} from './walkthrough-chatwright-adapter';
import type { WalkthroughAssetReference } from './walkthrough-contract';

interface AdmittedFixture {
  readonly bundle: WalkthroughAdmittedTraining;
  readonly narrative: WalkthroughAdmittedNarrative;
}

function required<T>(value: T | undefined | null, label: string): T {
  if (value === undefined || value === null) {
    throw new Error(`missing ${label}`);
  }
  return value;
}

function admit(
  fixture: NarrativeFixture,
  options: {
    readonly request?: string;
    readonly catalogues?: readonly {
      readonly reference: WalkthroughAssetReference;
      readonly bytes: Uint8Array;
    }[];
  } = {},
): AdmittedFixture {
  const input = {
    sidecar: {
      reference: fixture.bundle.narrative,
      bytes: fixture.sidecarBytes,
    },
    catalogues:
      options.catalogues ??
      admissionInput(fixture, fixture.sidecarBytes, fixture.catalogueBytes)
        .catalogues,
    ...(options.request === undefined ? {} : { request: options.request }),
  };
  const result = admitWalkthroughNarrative(
    fixture.bundle,
    fixture.authority,
    fixture.owner,
    input,
  );
  if (!result.admitted) {
    throw new Error(`fixture was refused: ${JSON.stringify(result.issues)}`);
  }
  return { bundle: fixture.bundle, narrative: result.narrative };
}

function project(
  admitted: AdmittedFixture,
  options: WalkthroughChatwrightPresentationOptions = {},
): WalkthroughChatwrightPresentation {
  return projectWalkthroughChatwrightPresentation(
    admitted.bundle,
    admitted.narrative,
    options,
  );
}

function chatStep(
  presentation: WalkthroughChatwrightPresentation,
  eventId: string,
): WalkthroughChatwrightChatStep | undefined {
  const step = presentation.steps.find(
    (candidate) => candidate.eventId === eventId,
  );
  return step?.type === 'chat.message' ? step : undefined;
}

function inertStep(
  presentation: WalkthroughChatwrightPresentation,
  eventId: string,
): WalkthroughChatwrightInertStep | undefined {
  const step = presentation.steps.find(
    (candidate) => candidate.eventId === eventId,
  );
  return step !== undefined && step.type !== 'chat.message' ? step : undefined;
}

function timelineCopy(presentation: WalkthroughChatwrightPresentation): Step[] {
  return [...presentation.timeline];
}

function catalogueBytes(
  locale: string,
  messages: Readonly<Record<string, string>>,
): Uint8Array {
  return new TextEncoder().encode(
    JSON.stringify({ schemaVersion: 1, locale, messages }),
  );
}

function bilingualCatalogueFixture(frenchHasMessage: boolean): {
  readonly fixture: NarrativeFixture;
  readonly en: Uint8Array;
  readonly fr: Uint8Array;
  readonly catalogues: readonly {
    readonly reference: WalkthroughAssetReference;
    readonly bytes: Uint8Array;
  }[];
} {
  const en = catalogueBytes('en', {
    'retry.explanation': 'Repeated requests need an idempotency key.',
  });
  const fr = catalogueBytes(
    'fr',
    frenchHasMessage
      ? {
          'retry.explanation':
            'Les requetes repetees exigent une cle d idempotence.',
        }
      : { 'retry.other': 'Autre message.' },
  );
  const fixture = newNarrativeFixture([
    {
      locale: 'en',
      path: 'walkthroughs/training-demo/messages.en.json',
      data: en,
    },
    {
      locale: 'fr',
      path: 'walkthroughs/training-demo/messages.fr.json',
      data: fr,
    },
  ]);
  const catalogues = [0, 1].map((index) => ({
    reference: catalogueReferenceAt(fixture.sidecarBytes, index),
    bytes: index === 0 ? en : fr,
  }));
  return { fixture, en, fr, catalogues };
}

/**
 * One declared dialogue step with every event type, a prerequisite context
 * occurrence, a same-segment branch target and a checkpoint marker after the
 * branch. Uses the accepted builder, parser and closure.
 */
function richFixture(): NarrativeFixture {
  const events = [
    {
      id: 'context-explain',
      chapterId: 'retries',
      type: 'chat.message',
      payload: {
        actorId: 'guide',
        messageKey: 'retry.context',
        attachmentIds: [],
      },
      presentation: {
        delayBeforeMs: 5,
        pauseAfterMs: 7,
        typingSpeed: 50,
        typingIndicator: true,
        transition: 'fade',
      },
    },
    {
      id: 'await-result',
      chapterId: 'retries',
      type: 'challenge.await_validation',
      payload: { stepId: 'solve', checkpointId: 'result' },
    },
    {
      id: 'check-event',
      chapterId: 'retries',
      type: 'check.run',
      payload: {
        checkId: 'owner-check',
        referenceOutcome: 'passed',
        referenceAssisted: false,
      },
    },
    {
      id: 'recommend-event',
      chapterId: 'retries',
      type: 'postmortem.recommend',
      payload: { proposalId: 'patch' },
    },
    {
      id: 'focus-event',
      chapterId: 'retries',
      type: 'camera.focus',
      payload: { targetId: 'case-panel' },
    },
    {
      id: 'detective-event',
      chapterId: 'retries',
      type: 'detective.create',
      payload: { manifestCaseId: 'case-one' },
    },
    {
      id: 'evidence-event',
      chapterId: 'retries',
      type: 'evidence.reveal',
      payload: { assetId: 'photo' },
    },
    {
      id: 'branch-back',
      chapterId: 'retries',
      type: 'branch',
      payload: {
        stepId: 'solve',
        checkpointId: 'result',
        outcome: 'passed',
        assisted: false,
        targetEventId: 'explain',
      },
    },
    {
      id: 'checkpoint-event',
      chapterId: 'retries',
      type: 'checkpoint',
      payload: { stateKey: 'after-await' },
    },
    {
      id: 'explain',
      chapterId: 'retries',
      type: 'chat.message',
      payload: {
        actorId: 'guide',
        messageKey: 'retry.explanation',
        attachmentIds: ['photo'],
      },
      presentation: {
        delayBeforeMs: 10,
        pauseAfterMs: 20,
        typingSpeed: 'fast',
        typingIndicator: true,
        transition: 'fade',
      },
    },
  ]
    .map((event) => JSON.stringify(event))
    .join(',');
  const segments = JSON.stringify({
    id: 'discussion',
    chapterId: 'retries',
    stepId: 'discussion',
    eventIds: [
      'await-result',
      'check-event',
      'recommend-event',
      'focus-event',
      'detective-event',
      'evidence-event',
      'branch-back',
      'checkpoint-event',
      'explain',
    ],
    prerequisiteContextEventIds: ['context-explain'],
  });
  const catalogue = catalogueBytesFixture(
    '"retry.explanation":"Repeated requests need an idempotency key.","retry.context":"Earlier context: the retry storm began."',
  );
  const fixture = newNarrativeFixture(
    [
      {
        locale: 'en',
        path: 'walkthroughs/training-demo/messages.en.json',
        data: catalogue,
      },
    ],
    events,
    segments,
  );
  const binding = fixture.owner.narrative.binding;
  fixture.owner.narrative = {
    ...fixture.owner.narrative,
    checks: ['owner-check'],
    queries: ['queries/retries'],
    proposals: ['patch'],
    presentationTargets: ['case-panel'],
  };
  fixture.owner.checks.set('owner-check', {
    binding,
    checkId: 'owner-check',
    definitionAssetId: 'owner-check-definition',
  });
  fixture.owner.proposals.set('patch', {
    binding,
    proposalId: 'patch',
    kind: 'query',
    definitionId: 'queries/retries',
    evidenceIds: ['evidence'],
    rationale: 'Try the idempotency key.',
  });
  fixture.owner.targets.set('case-panel', {
    binding,
    targetId: 'case-panel',
    kind: 'case',
    refId: 'case-one',
    closure: { kind: 'case', id: 'case-one' },
  });
  return fixture;
}

/**
 * Two declared chapters with two dialogue segments. The second segment pulls
 * one earlier event in as prerequisite context, so direct entry can show the
 * supplied context without the first chapter's other transcript.
 */
function multiChapterFixture(): AdmittedFixture {
  const en = catalogueBytes('en', {
    'retry.explanation': 'Repeated requests need an idempotency key.',
    'retry.context': 'Earlier context: the retry storm began.',
    'follow.explanation': 'The follow-up confirms the idempotency key.',
  });
  const cataloguePath = 'walkthroughs/training-demo/messages.en.json';
  const narrativeObject = {
    schemaVersion: 1,
    scenarioId: 'training-demo',
    revision: 1,
    locale: 'en',
    fallbackLocale: 'en',
    messageCatalogues: [
      {
        locale: 'en',
        path: cataloguePath,
        sha256: sha256Hex(en),
        bytes: en.byteLength,
      },
    ],
    chapterRefs: ['retries', 'follow-up'],
    actors: [{ id: 'guide', name: 'Guide' }],
    assets: [
      {
        id: 'photo',
        mediaType: 'image/png',
        path: 'training/photo.png',
        sha256: 'b'.repeat(64),
        bytes: 5,
      },
    ],
    segments: [
      {
        id: 'discussion',
        chapterId: 'retries',
        stepId: 'discussion',
        eventIds: ['r-branch', 'r-await', 'r-explain'],
        prerequisiteContextEventIds: [],
      },
      {
        id: 'wrap-up',
        chapterId: 'follow-up',
        stepId: 'wrap-up',
        eventIds: ['f-check', 'f-explain'],
        prerequisiteContextEventIds: ['r-explain'],
      },
    ],
    events: [
      {
        id: 'r-branch',
        chapterId: 'retries',
        type: 'branch',
        payload: {
          stepId: 'solve',
          checkpointId: 'result',
          outcome: 'passed',
          assisted: false,
          targetEventId: 'r-explain',
        },
      },
      {
        id: 'r-await',
        chapterId: 'retries',
        type: 'challenge.await_validation',
        payload: { stepId: 'solve', checkpointId: 'result' },
      },
      {
        id: 'r-explain',
        chapterId: 'retries',
        type: 'chat.message',
        payload: {
          actorId: 'guide',
          messageKey: 'retry.explanation',
          attachmentIds: [],
        },
      },
      {
        id: 'f-check',
        chapterId: 'follow-up',
        type: 'check.run',
        payload: {
          checkId: 'owner-check',
          referenceOutcome: 'passed',
          referenceAssisted: false,
        },
      },
      {
        id: 'f-explain',
        chapterId: 'follow-up',
        type: 'chat.message',
        payload: {
          actorId: 'guide',
          messageKey: 'follow.explanation',
          attachmentIds: [],
        },
      },
    ],
  };
  const narrativeBytes = new TextEncoder().encode(
    JSON.stringify(narrativeObject),
  );
  const packageRef = packageReferenceFixture();
  const declarationBytes = new TextEncoder().encode(
    JSON.stringify({
      schema: WALKTHROUGH_SCHEMA_V2,
      id: 'training-demo',
      version: 1,
      title: 'Two chapter replay',
      trainingPackage: { ...packageRef, revision: 1, bytes: 100 },
      narrative: {
        path: 'walkthroughs/training-demo/narrative.json',
        sha256: sha256Hex(narrativeBytes),
        bytes: narrativeBytes.byteLength,
      },
      chapters: [
        {
          id: 'retries',
          title: 'Retries',
          why: 'Inspect the retry storm.',
          steps: [
            {
              id: 'solve',
              kind: 'challenge',
              title: 'Solve retries',
              why: 'Validate the retry query.',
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
              title: 'Discuss retries',
              why: 'Explain the result.',
              modes: ['guided'],
              target: { kind: 'none' },
              done: { kind: 'dialogue-finished' },
            },
          ],
        },
        {
          id: 'follow-up',
          title: 'Follow up',
          why: 'Confirm the repair.',
          steps: [
            {
              id: 'solve-follow',
              kind: 'challenge',
              title: 'Solve follow-up',
              why: 'Validate the follow-up query.',
              target: {
                kind: 'challenge',
                challengeId: 'retry-query',
                revision: 1,
              },
              done: {
                kind: 'challenge-passed',
                checkpoints: [
                  { id: 'result-follow', completion: 'whole-challenge' },
                ],
              },
            },
            {
              id: 'wrap-up',
              kind: 'scripted-dialogue',
              segmentId: 'wrap-up',
              title: 'Wrap up',
              why: 'Show the supplied context.',
              modes: ['guided'],
              target: { kind: 'none' },
              done: { kind: 'dialogue-finished' },
            },
          ],
        },
      ],
    }),
  );
  const parsed = parseWalkthroughTrainingDeclaration(
    'training-demo',
    declarationBytes,
  );
  if (!parsed.accepted || parsed.definition === undefined) {
    throw new Error(`declaration refused: ${JSON.stringify(parsed.issues)}`);
  }
  const source: WalkthroughSourceContext = {
    project: { ownerOpaque: 'project-one' },
    contentPin: { kind: 'git', commit: FIXTURE_COMMIT },
    declarationSha256: sha256Hex(declarationBytes),
  };
  const binding = {
    project: source.project,
    contentPin: source.contentPin,
    declarationSha256: source.declarationSha256,
    package: packageRef,
  };
  const owner = new FakeNarrativeOwner(binding);
  const narrativeRef = {
    path: 'walkthroughs/training-demo/narrative.json',
    sha256: sha256Hex(narrativeBytes),
    bytes: String(narrativeBytes.byteLength),
  };
  const catalogueRef = {
    path: cataloguePath,
    sha256: sha256Hex(en),
    bytes: String(en.byteLength),
  };
  const photoRef = {
    path: 'training/photo.png',
    sha256: 'b'.repeat(64),
    bytes: '5',
  };
  const checkRef = {
    path: 'training/check.json',
    sha256: 'd'.repeat(64),
    bytes: '20',
  };
  owner.packageAssets = [checkRef];
  owner.packageCases = ['case-one'];
  owner.admittedAssets = new Set(
    [narrativeRef, catalogueRef, photoRef].map(
      (reference) =>
        `${reference.path}\u0000${reference.sha256}\u0000${reference.bytes}`,
    ),
  );
  owner.narrative = {
    ...owner.narrative,
    assets: [
      {
        assetId: 'owner-check-definition',
        kind: 'check-definition',
        reference: checkRef,
        bytes: checkRef.bytes,
      },
    ],
    cases: ['case-one'],
    checks: ['owner-check'],
  };
  owner.checks.set('owner-check', {
    binding,
    checkId: 'owner-check',
    definitionAssetId: 'owner-check-definition',
  });
  const resolution = resolveWalkthroughTraining(
    parsed.definition,
    source,
    fakeAuthority,
    owner,
  );
  if (!resolution.admitted) {
    throw new Error(`bundle refused: ${JSON.stringify(resolution.issues)}`);
  }
  const admitted = admitWalkthroughNarrative(
    resolution.bundle,
    fakeAuthority,
    owner,
    {
      sidecar: {
        reference: resolution.bundle.narrative,
        bytes: narrativeBytes,
      },
      catalogues: [{ reference: catalogueRef, bytes: en }],
    },
  );
  if (!admitted.admitted) {
    throw new Error(`narrative refused: ${JSON.stringify(admitted.issues)}`);
  }
  return { bundle: resolution.bundle, narrative: admitted.narrative };
}

describe('walkthrough Chatwright presentation adapter', () => {
  it('projects the declared segment order, including prerequisite context and every inert marker', () => {
    const admitted = admit(richFixture());
    const presentation = project(admitted);

    expect(presentation.steps.map((step) => step.eventId)).toEqual([
      'context-explain',
      'await-result',
      'check-event',
      'recommend-event',
      'focus-event',
      'detective-event',
      'evidence-event',
      'branch-back',
      'checkpoint-event',
      'explain',
    ]);
    expect(presentation.steps.map((step) => step.timelineIndex)).toEqual([
      0, 1, 2, 3, 4, 5, 6, 7, 8, 9,
    ]);
    expect(presentation.timeline.map((step) => step.kind)).toEqual(
      Array.from({ length: 10 }, () => 'journal'),
    );
    expect(new Set(presentation.timeline.map((step) => step.at))).toEqual(
      new Set(['2000-01-01T00:00:00.000Z']),
    );
    expect(presentation.run.parts?.map((part) => part.id)).toEqual(['retries']);
    expect(
      presentation.timelineChapters.map((chapter) => chapter.partId),
    ).toEqual(['retries']);
    expect(presentation.presentationPlan.segments).toEqual([
      { id: 'discussion', startIndex: 0, endIndex: 9 },
    ]);
    expect(presentation.presentationPlan.barriers).toEqual([
      { id: 'discussion:await-result', segmentId: 'discussion', atIndex: 1 },
    ]);

    const context = required(
      chatStep(presentation, 'context-explain'),
      'context chat step',
    );
    expect(context.prerequisite).toBe(true);
    expect(context.chapterId).toBe('retries');
    expect(context.sourceChapterId).toBe('retries');
    expect(context.text).toBe('Earlier context: the retry storm began.');

    const chat = required(
      chatStep(presentation, 'explain'),
      'explain chat step',
    );
    expect(chat.prerequisite).toBe(false);
    expect(chat.actor).toEqual({ id: 'guide', name: 'Guide' });
    expect(chat.attachmentIds).toEqual(['photo']);
    expect(chat.internalMessageId).toBe(10);
    expect(chat.chatwrightMessageKey).toBe(`1:${chat.internalMessageId}`);
    expect(presentation.assets.map((asset) => asset.id)).toEqual(['photo']);

    const awaitStep = required(
      inertStep(presentation, 'await-result'),
      'await marker',
    );
    expect(awaitStep.marker).toEqual({
      kind: 'challenge.await_validation',
      stepId: 'solve',
      checkpointId: 'result',
      barrierId: 'discussion:await-result',
    });

    const check = required(
      inertStep(presentation, 'check-event'),
      'check marker',
    );
    expect(check.marker).toEqual({
      kind: 'check.run',
      check: {
        checkId: 'owner-check',
        definitionAssetId: 'owner-check-definition',
        referenceOutcome: 'passed',
        referenceAssisted: false,
      },
    });

    const proposal = required(
      inertStep(presentation, 'recommend-event'),
      'proposal marker',
    );
    expect(proposal.marker).toEqual({
      kind: 'postmortem.recommend',
      proposal: {
        proposalId: 'patch',
        kind: 'query',
        definitionId: 'queries/retries',
        evidenceIds: ['evidence'],
        rationale: 'Try the idempotency key.',
      },
    });

    const target = required(
      inertStep(presentation, 'focus-event'),
      'target marker',
    );
    expect(target.marker).toEqual({
      kind: 'camera.focus',
      targetId: 'case-panel',
      target: {
        targetId: 'case-panel',
        kind: 'case',
        refId: 'case-one',
        closure: {
          kind: 'case',
          id: 'case-one',
          check: null,
          proposal: null,
        },
      },
    });

    expect(inertStep(presentation, 'detective-event')?.marker).toEqual({
      kind: 'detective.create',
      manifestCaseId: 'case-one',
    });
    expect(inertStep(presentation, 'evidence-event')?.marker).toEqual({
      kind: 'evidence.reveal',
      assetId: 'photo',
    });
    expect(inertStep(presentation, 'checkpoint-event')?.marker).toEqual({
      kind: 'checkpoint',
      stateKey: 'after-await',
    });

    const branch = required(
      inertStep(presentation, 'branch-back'),
      'branch marker',
    );
    expect(branch.marker).toEqual({
      kind: 'branch',
      branch: {
        stepId: 'solve',
        checkpointId: 'result',
        outcome: 'passed',
        assisted: false,
        targetEventId: 'explain',
        targetTimelineIndex: 9,
        applied: false,
      },
    });
    expect(branch.timelineIndex + 1).not.toBe(9);
    expect(presentation.steps[8]?.eventId).toBe('checkpoint-event');
  });

  it('uses resolved fallback text before calculating typing timing', () => {
    const { fixture, catalogues } = bilingualCatalogueFixture(false);
    const admitted = admit(fixture, { request: 'fr', catalogues });
    const presentation = project(admitted);

    const explain = required(chatStep(presentation, 'explain'), 'explain step');
    expect(explain.text).toBe('Repeated requests need an idempotency key.');
    expect(explain.locale).toBe('en');
    expect(explain.fromFallback).toBe(true);
    expect(explain.presentation.typingSpeedPreset).toBe('fast');
    expect(explain.presentation.typingCharsPerSecond).toBe(80);
    expect(explain.presentation.typingDurationMs).toBe(
      Math.ceil((Array.from(explain.text).length * 1000) / 80),
    );
    expect(presentation.locale.selectedLocale).toBe('fr');
    expect(presentation.locale.fallbackLocale).toBe('en');
  });

  it('resolves defaults, presets, numeric CPS, global speeds and reduced motion', () => {
    const admitted = admit(richFixture());
    const normal = project(admitted);
    const awaitStep = required(
      inertStep(normal, 'await-result'),
      'await marker',
    );
    expect(awaitStep.presentation).toEqual({
      speed: 1,
      reducedMotion: false,
      delayBeforeMs: 0,
      typingDurationMs: 0,
      pauseAfterMs: 0,
      typingSpeedPreset: 'natural',
      typingCharsPerSecond: 30,
      typingIndicator: false,
      transition: 'none',
      cameraTargetId: '',
    });

    const context = required(
      chatStep(normal, 'context-explain'),
      'context step',
    );
    expect(context.presentation.typingSpeedPreset).toBe('');
    expect(context.presentation.typingCharsPerSecond).toBe(50);
    expect(context.presentation.delayBeforeMs).toBe(5);
    expect(context.presentation.pauseAfterMs).toBe(7);
    expect(context.presentation.typingDurationMs).toBe(
      Math.ceil((Array.from(context.text).length * 1000) / 50),
    );

    const explain = required(chatStep(normal, 'explain'), 'explain step');
    const baseTyping = Math.ceil((Array.from(explain.text).length * 1000) / 80);
    expect(explain.presentation.typingDurationMs).toBe(baseTyping);
    expect(explain.presentation.delayBeforeMs).toBe(10);
    expect(explain.presentation.pauseAfterMs).toBe(20);

    const fast = project(admitted, { speed: 2 });
    const fastExplain = required(chatStep(fast, 'explain'), 'fast explain');
    expect(fastExplain.presentation.delayBeforeMs).toBe(5);
    expect(fastExplain.presentation.pauseAfterMs).toBe(10);
    expect(fastExplain.presentation.typingDurationMs).toBe(
      Math.round(baseTyping / 2),
    );

    const slow = project(admitted, { speed: 0.5 });
    const slowExplain = required(chatStep(slow, 'explain'), 'slow explain');
    expect(slowExplain.presentation.delayBeforeMs).toBe(20);
    expect(slowExplain.presentation.pauseAfterMs).toBe(40);
    expect(slowExplain.presentation.typingDurationMs).toBe(baseTyping * 2);

    const fastest = project(admitted, { speed: 4 });
    expect(
      required(chatStep(fastest, 'explain'), 'fastest explain').presentation,
    ).toMatchObject({
      delayBeforeMs: 3,
      pauseAfterMs: 5,
      typingDurationMs: Math.round(baseTyping / 4),
    });

    const reduced = project(admitted, { reducedMotion: true });
    const reducedExplain = required(
      chatStep(reduced, 'explain'),
      'reduced explain',
    );
    expect(reducedExplain.text).toBe(explain.text);
    expect(reducedExplain.presentation).toMatchObject({
      reducedMotion: true,
      typingDurationMs: 0,
      typingIndicator: false,
      transition: 'none',
      delayBeforeMs: 10,
      pauseAfterMs: 20,
    });
  });

  it('lets an explicit typing preset override the authored rate without changing content', () => {
    const admitted = admit(richFixture());
    const normal = project(admitted);
    const explain = required(chatStep(normal, 'explain'), 'explain step');

    const fast = project(admitted, { typingPreset: 'fast' });
    const fastExplain = required(chatStep(fast, 'explain'), 'fast explain');
    expect(fastExplain.text).toBe(explain.text);
    expect(fastExplain.presentation.typingSpeedPreset).toBe('fast');
    expect(fastExplain.presentation.typingCharsPerSecond).toBe(80);
    expect(fastExplain.presentation.typingDurationMs).toBe(
      Math.ceil((Array.from(fastExplain.text).length * 1000) / 80),
    );
    // An authored numeric rate is overridden too; only the pace changes.
    const fastContext = required(
      chatStep(fast, 'context-explain'),
      'fast context',
    );
    expect(fastContext.presentation.typingSpeedPreset).toBe('fast');
    expect(fastContext.presentation.typingCharsPerSecond).toBe(80);
    expect(fastContext.presentation.typingDurationMs).toBe(
      Math.ceil((Array.from(fastContext.text).length * 1000) / 80),
    );

    const deliberate = project(admitted, { typingPreset: 'deliberate' });
    const deliberateExplain = required(
      chatStep(deliberate, 'explain'),
      'deliberate explain',
    );
    expect(deliberateExplain.presentation.typingCharsPerSecond).toBe(15);
    expect(deliberateExplain.presentation.typingDurationMs).toBe(
      Math.ceil((Array.from(deliberateExplain.text).length * 1000) / 15),
    );

    const reduced = project(admitted, {
      typingPreset: 'fast',
      reducedMotion: true,
    });
    expect(
      required(chatStep(reduced, 'explain'), 'reduced explain').presentation,
    ).toMatchObject({ typingDurationMs: 0, transition: 'none' });
  });

  it('is deterministic for the same pins and locale, and retained projection survives input mutation', () => {
    const admitted = admit(richFixture());
    const first = project(admitted);
    const second = project(admitted);
    expect(second).toEqual(first);
    expect(second.eventIndexes).toEqual(first.eventIndexes);

    const explain = required(chatStep(first, 'explain'), 'explain step');
    const originalText = explain.text;
    const originalTyped = explain.presentation.typingDurationMs;
    const originalActor = explain.actor.name;

    const sidecarEvent = required(
      admitted.narrative.sidecar.events.find((event) => event.id === 'explain'),
      'sidecar explain event',
    );
    const resolvedEvent = required(
      admitted.narrative.events.find((event) => event.id === 'explain'),
      'resolved explain event',
    );
    const actor = required(admitted.narrative.sidecar.actors[0], 'actor');
    const asset = required(admitted.narrative.sidecar.assets[0], 'asset');
    const segment = required(admitted.narrative.sidecar.segments[0], 'segment');
    const chapter = required(
      admitted.bundle.declaration.chapters[0],
      'chapter',
    );

    Reflect.set(sidecarEvent, 'presentation', {
      delayBeforeMs: 999,
      pauseAfterMs: 999,
      typingSpeedPreset: 'deliberate',
      typingCharsPerSecond: 0,
      typingIndicator: false,
      transition: 'none',
      cameraTargetId: '',
    });
    Reflect.set(resolvedEvent, 'message', {
      key: 'retry.explanation',
      text: 'Mutated text.',
      locale: 'xx',
      fromFallback: true,
    });
    Reflect.set(actor, 'name', 'Mutated actor');
    Reflect.set(asset, 'mediaType', 'text/plain');
    Reflect.set(segment, 'eventIds', ['mutated']);
    Reflect.set(chapter, 'title', 'Mutated chapter');
    Reflect.set(admitted.bundle, 'walkthroughId', 'mutated');

    expect(explain.text).toBe(originalText);
    expect(explain.presentation.typingDurationMs).toBe(originalTyped);
    expect(explain.actor.name).toBe(originalActor);
    expect(first.assets[0]?.mediaType).toBe('image/png');
    expect(first.segments[0]?.eventIds).toHaveLength(9);
    expect(first.chapterOrder[0]?.title).toBe('Inspect retries');
    expect(Object.isFrozen(first)).toBe(true);
    expect(Object.isFrozen(first.timeline[0])).toBe(true);
    expect(Object.isFrozen(first.steps[0])).toBe(true);
  });

  it('keeps event and grading identities stable when the pinned locale changes', () => {
    const { fixture, catalogues } = bilingualCatalogueFixture(true);
    const english = project(admit(fixture, { request: 'en', catalogues }));
    const french = project(admit(fixture, { request: 'fr', catalogues }));

    expect(french.steps.map((step) => step.eventId)).toEqual(
      english.steps.map((step) => step.eventId),
    );
    expect(french.steps.map((step) => step.internalMessageId)).toEqual(
      english.steps.map((step) => step.internalMessageId),
    );
    expect(french.segments.map((segment) => segment.id)).toEqual(
      english.segments.map((segment) => segment.id),
    );
    expect(french.presentationPlan).toEqual(english.presentationPlan);

    const englishExplain = required(
      chatStep(english, 'explain'),
      'english explain',
    );
    const frenchExplain = required(
      chatStep(french, 'explain'),
      'french explain',
    );
    expect(frenchExplain.text).not.toBe(englishExplain.text);
    expect(frenchExplain.locale).toBe('fr');
    expect(frenchExplain.fromFallback).toBe(false);
    expect(frenchExplain.presentation.typingDurationMs).toBe(
      Math.ceil((Array.from(frenchExplain.text).length * 1000) / 80),
    );
  });

  it('stops at the caller-gated wait and segment end, and never lets a preview bypass the wait', () => {
    const presentation = project(admit(richFixture()));
    const transport = new PresentationTransport(
      presentation.timeline.length,
      presentation.presentationPlan,
    );

    expect(transport.advance()).toMatchObject({
      cursor: 0,
      status: 'running',
      segmentId: 'discussion',
    });
    const waiting = transport.advance();
    expect(waiting).toMatchObject({
      cursor: 1,
      status: 'waiting',
      segmentId: 'discussion',
      canAdvance: false,
    });
    const ticket = required(waiting.wait, 'wait ticket');
    expect(transport.advance()).toEqual(waiting);
    expect(
      transport.releaseWait({
        id: ticket.id,
        barrierId: ticket.barrierId,
        segmentId: ticket.segmentId,
        atIndex: ticket.atIndex,
      }),
    ).toBe(false);
    expect(transport.releaseWait(ticket)).toBe(true);
    expect(transport.releaseWait(ticket)).toBe(false);
    expect(transport.state).toMatchObject({
      cursor: 1,
      status: 'idle',
      wait: null,
    });

    let state = transport.advance();
    expect(state).toMatchObject({ cursor: 2, status: 'running' });
    for (let index = 3; index <= 9; index++) {
      state = transport.advance();
      expect(state.cursor).toBe(index);
    }
    expect(state).toMatchObject({ status: 'running', canAdvance: true });
    expect(transport.advance()).toMatchObject({
      cursor: 9,
      status: 'segment-end',
      canAdvance: false,
    });
    expect(transport.advance()).toMatchObject({ status: 'segment-end' });
    expect(transport.enterSegment('discussion')).toMatchObject({
      cursor: 0,
      status: 'idle',
      canAdvance: true,
    });

    const preview = new PresentationTransport(
      presentation.timeline.length,
      presentation.presentationPlan,
    );
    expect(preview.seek(9)).toMatchObject({
      cursor: 9,
      status: 'preview',
      wait: null,
    });
    expect(preview.advance()).toMatchObject({
      cursor: 1,
      status: 'waiting',
    });
  });

  it('settled transcript is the same after sequential advance and direct seek', () => {
    const presentation = project(admit(richFixture()));
    const timeline = timelineCopy(presentation);
    const sequential = new PresentationTransport(
      timeline.length,
      presentation.presentationPlan,
    );
    const visited: number[] = [];
    for (let guard = 0; guard < 100; guard++) {
      const state = sequential.advance();
      if (state.wait !== null) {
        visited.push(state.cursor);
        sequential.releaseWait(state.wait);
        continue;
      }
      if (state.cursor >= 0 && visited[visited.length - 1] !== state.cursor) {
        visited.push(state.cursor);
      }
      if (state.status === 'segment-end' || state.status === 'ended') break;
    }
    expect(visited).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);

    for (const index of visited) {
      const seekTransport = new PresentationTransport(
        timeline.length,
        presentation.presentationPlan,
      );
      const seekState = seekTransport.seek(index);
      expect(seekState.cursor).toBe(index);
      expect(settledStateAt(timeline, seekState.cursor)).toEqual(
        settledStateAt(timeline, index),
      );
    }
  });

  it('never selects a branch or exposes executable completion', () => {
    const presentation = project(admit(richFixture()));
    expect(
      Object.values(presentation).some((value) => typeof value === 'function'),
    ).toBe(false);

    const branch = required(
      inertStep(presentation, 'branch-back'),
      'branch marker',
    );
    expect(branch.marker.kind).toBe('branch');
    if (branch.marker.kind === 'branch') {
      expect(branch.marker.branch.applied).toBe(false);
      expect(branch.marker.branch.targetTimelineIndex).toBe(9);
    }
    expect(presentation.steps[branch.timelineIndex + 1]?.eventId).toBe(
      'checkpoint-event',
    );

    const check = required(
      inertStep(presentation, 'check-event'),
      'check marker',
    );
    expect(check.marker.kind).toBe('check.run');
    if (check.marker.kind === 'check.run') {
      expect(Object.keys(check.marker.check).sort()).toEqual([
        'checkId',
        'definitionAssetId',
        'referenceAssisted',
        'referenceOutcome',
      ]);
    }
    expect(
      presentation.steps.some(
        (step) => step.type === 'chat.message' && step.text === 'Mutated text.',
      ),
    ).toBe(false);
  });

  it('keeps plain message text as data rather than interpreting markup', () => {
    const htmlCatalogue = catalogueBytesFixture(
      '"retry.explanation":"<b>not html</b>"',
    );
    const fixture = newNarrativeFixture([
      {
        locale: 'en',
        path: 'walkthroughs/training-demo/messages.en.json',
        data: htmlCatalogue,
      },
    ]);
    const presentation = project(admit(fixture));
    const settled = settledStateAt(
      timelineCopy(presentation),
      presentation.timeline.length - 1,
    );
    const item = required(
      settled.chats[0]?.items.find((candidate) => candidate.kind === 'message'),
      'settled message',
    );
    expect(item.kind).toBe('message');
    if (item.kind === 'message') {
      expect(item.message.text).toBe('<b>not html</b>');
    }
  });

  it('plans explicit chapter segments and shows only supplied context on direct chapter entry', () => {
    const presentation = project(multiChapterFixture());

    expect(presentation.steps.map((step) => step.eventId)).toEqual([
      'r-branch',
      'r-await',
      'r-explain',
      'r-explain',
      'f-check',
      'f-explain',
    ]);
    expect(presentation.segments.map((segment) => segment.id)).toEqual([
      'discussion',
      'wrap-up',
    ]);
    expect(presentation.presentationPlan.segments).toEqual([
      { id: 'discussion', startIndex: 0, endIndex: 2 },
      { id: 'wrap-up', startIndex: 3, endIndex: 5 },
    ]);
    expect(presentation.presentationPlan.barriers).toEqual([
      { id: 'discussion:r-await', segmentId: 'discussion', atIndex: 1 },
    ]);
    expect(presentation.eventIndexes).toEqual([
      { eventId: 'r-branch', timelineIndexes: [0] },
      { eventId: 'r-await', timelineIndexes: [1] },
      { eventId: 'r-explain', timelineIndexes: [2, 3] },
      { eventId: 'f-check', timelineIndexes: [4] },
      { eventId: 'f-explain', timelineIndexes: [5] },
    ]);

    const wrap = required(
      presentation.segments.find((segment) => segment.id === 'wrap-up'),
      'wrap-up segment',
    );
    expect(wrap.timelineStartIndex).toBe(3);
    expect(wrap.timelineEndIndex).toBe(5);

    const transport = new PresentationTransport(
      presentation.timeline.length,
      presentation.presentationPlan,
    );
    expect(transport.enterSegment('wrap-up')).toMatchObject({
      cursor: 3,
      status: 'idle',
      segmentId: 'wrap-up',
    });

    const context = presentation.steps[3];
    expect(context).toMatchObject({
      eventId: 'r-explain',
      chapterId: 'follow-up',
      sourceChapterId: 'retries',
      prerequisite: true,
      stepId: 'wrap-up',
      segmentId: 'wrap-up',
    });

    const timeline = timelineCopy(presentation);
    const contextOnly = settledStateAt(timeline.slice(3, 4), 3);
    const firstItem = required(contextOnly.chats[0]?.items[0], 'context item');
    expect(firstItem.kind).toBe('message');
    if (firstItem.kind === 'message') {
      expect(firstItem.message.text).toBe(
        'Repeated requests need an idempotency key.',
      );
    }
    expect(contextOnly.chats[0]?.items).toHaveLength(1);

    const withCheck = settledStateAt(timeline.slice(3, 5), 4);
    expect(withCheck.chats[0]?.items).toHaveLength(2);
    expect(withCheck.chats[0]?.items[1]?.kind).toBe('note');
    if (withCheck.chats[0]?.items[1]?.kind === 'note') {
      expect(withCheck.chats[0].items[1].note.method).toBe('check.run');
    }

    expect(transport.advance()).toMatchObject({ cursor: 4, status: 'running' });
    expect(transport.advance()).toMatchObject({ cursor: 5, status: 'running' });
    expect(transport.advance()).toMatchObject({
      cursor: 5,
      status: 'segment-end',
    });
    expect(transport.enterSegment('discussion')).toMatchObject({
      cursor: 0,
      status: 'idle',
    });
  });
});
