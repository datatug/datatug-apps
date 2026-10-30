/**
 * Pure DataTug narrative -> Chatwright presentation projection.
 *
 * This module is deliberately presentation-only. It consumes objects that the
 * accepted closure already admitted (`WalkthroughAdmittedTraining` and
 * `WalkthroughAdmittedNarrative`) and turns their already-resolved messages,
 * catalogues, bindings and segment order into:
 *
 *   - a synthetic Chatwright `BundleRun` and its `buildTimeline` result, so
 *     settled state and animation primitives come from the real installed
 *     `@chatwright/player-core` package (never a second fold or cursor);
 *   - a caller-usable `PresentationPlan` whose segments are the declared
 *     dialogue steps and whose barriers are inert `challenge.await_validation`
 *     events;
 *   - a small immutable mapping from stable DataTug event IDs to Chatwright
 *     timeline indexes plus the presentation metadata a host needs to render.
 *
 * It does not validate raw network bytes, load a package, run SQL/Checks,
 * consume results, award completion, navigate, store anything or own chapter
 * order. `walkthrough.json` remains the only chapter/step/Next owner; the
 * segments here are a projection of its declared dialogue steps.
 */
import {
  buildTimeline,
  chaptersOf,
  messageKey,
  type BundleActor,
  type BundlePart,
  type BundleRun,
  type Chapter,
  type PlatformJournalEntry,
  type PresentationBarrier,
  type PresentationPlan,
  type PresentationSegment,
  type Step,
} from '@chatwright/player-core';

import type {
  WalkthroughAdmittedNarrative,
  WalkthroughCheckBinding,
  WalkthroughPresentationTargetBinding,
  WalkthroughProposalBinding,
  WalkthroughResolvedNarrativeEvent,
} from './walkthrough-closure';
import type {
  WalkthroughNarrativeEvent,
  WalkthroughNarrativeSegment,
  WalkthroughPresentation,
} from './walkthrough-narrative';
import type { WalkthroughAdmittedTraining } from './walkthrough-source';
import type { WalkthroughNarrativeLocaleChoice } from './walkthrough-catalogue';

/** One chat keeps the synthetic transcript in a single Chatwright journal. */
const PRESENTATION_CHAT_ID = 1;

/**
 * The narrative sidecar carries no wall-clock timestamps. Every synthetic
 * entry therefore shares one fixed `at` value: Chatwright's documented final
 * tiebreak is construction order, so equal virtual timestamps can never
 * reorder the declared segment sequence. DataTug's own pacing comes from the
 * resolved presentation timing below, not from inferred bundle timestamps.
 */
const SYNTHETIC_AT = '2000-01-01T00:00:00.000Z';

/** Accepted global playback speeds. */
export const WALKTHROUGH_CHATWRIGHT_SPEEDS = Object.freeze([
  0.5, 1, 2, 4,
] as const);

export type WalkthroughChatwrightSpeed =
  (typeof WALKTHROUGH_CHATWRIGHT_SPEEDS)[number];

/** DataTug typing presets, expressed as characters per second. */
export const WALKTHROUGH_CHATWRIGHT_TYPING_CPS = Object.freeze({
  natural: 30,
  fast: 80,
  deliberate: 15,
} as const);

export type WalkthroughChatwrightEventType =
  | 'chat.message'
  | 'detective.create'
  | 'detective.open'
  | 'evidence.reveal'
  | 'challenge.prompt'
  | 'challenge.await_validation'
  | 'check.run'
  | 'postmortem.recommend'
  | 'camera.focus'
  | 'branch'
  | 'checkpoint';

/**
 * A visitor-selected typing override. `undefined` keeps each event's authored
 * preset; an explicit preset replaces the rate for every typed message.
 */
export type WalkthroughChatwrightTypingPresetOverride =
  | 'natural'
  | 'fast'
  | 'deliberate';

export interface WalkthroughChatwrightPresentationOptions {
  /** Global speed stop; one of 0.5, 1, 2, 4. Defaults to 1. */
  readonly speed?: WalkthroughChatwrightSpeed;
  /** Disables typing and transition motion; content stays identical. */
  readonly reducedMotion?: boolean;
  /** Replaces the authored typing preset; absent keeps it. */
  readonly typingPreset?: WalkthroughChatwrightTypingPresetOverride;
}

export interface WalkthroughChatwrightActor {
  readonly id: string;
  readonly name: string;
}

export interface WalkthroughChatwrightAsset {
  readonly id: string;
  readonly mediaType: string;
  readonly path: string;
  readonly sha256: string;
  readonly bytes: string;
}

/**
 * Resolved presentation timing. Values are already divided by the requested
 * global speed. Reduced motion keeps delay/pause but sets typing duration to
 * zero and transition to `none`, so the settled content is unchanged.
 */
export interface WalkthroughChatwrightTiming {
  readonly speed: WalkthroughChatwrightSpeed;
  readonly reducedMotion: boolean;
  readonly delayBeforeMs: number;
  readonly typingDurationMs: number;
  readonly pauseAfterMs: number;
  readonly typingSpeedPreset: 'natural' | 'fast' | 'deliberate' | '';
  readonly typingCharsPerSecond: number;
  readonly typingIndicator: boolean;
  readonly transition: 'none' | 'fade';
  readonly cameraTargetId: string;
}

export interface WalkthroughChatwrightCheckDefinitionMetadata {
  readonly checkId: string;
  readonly definitionAssetId: string;
}

export interface WalkthroughChatwrightCheckMetadata extends WalkthroughChatwrightCheckDefinitionMetadata {
  /** Reference outcome from the admitted narrative, never a learner result. */
  readonly referenceOutcome: string;
  readonly referenceAssisted: boolean;
}

export interface WalkthroughChatwrightProposalMetadata {
  readonly proposalId: string;
  readonly kind: string;
  readonly definitionId: string;
  readonly evidenceIds: readonly string[];
  readonly rationale: string;
}

export interface WalkthroughChatwrightTargetClosure {
  readonly kind: string;
  readonly id: string;
  readonly check: WalkthroughChatwrightCheckDefinitionMetadata | null;
  readonly proposal: WalkthroughChatwrightProposalMetadata | null;
}

export interface WalkthroughChatwrightTargetMetadata {
  readonly targetId: string;
  readonly kind: string;
  readonly refId: string;
  /** Declared target closure, retained as source metadata; never executed. */
  readonly closure: WalkthroughChatwrightTargetClosure | null;
}

export interface WalkthroughChatwrightBranchMetadata {
  readonly stepId: string;
  readonly checkpointId: string;
  readonly outcome: string;
  readonly assisted: boolean;
  readonly targetEventId: string;
  /** Index of the declared later target in this segment, when resolvable. */
  readonly targetTimelineIndex: number | null;
  /** This projection never selects a branch; only a later coordinator may. */
  readonly applied: false;
}

/**
 * Inert presentation marker for a non-chat narrative event. It carries the
 * admitted metadata needed to render the marker but no executable capability.
 */
export type WalkthroughChatwrightMarker =
  | {
      readonly kind: 'detective.create' | 'detective.open';
      readonly manifestCaseId: string;
    }
  | { readonly kind: 'evidence.reveal'; readonly assetId: string }
  | { readonly kind: 'challenge.prompt'; readonly stepId: string }
  | {
      readonly kind: 'challenge.await_validation';
      readonly stepId: string;
      readonly checkpointId: string;
      /** Non-null only for a normal (not prerequisite-context) event. */
      readonly barrierId: string | null;
    }
  | {
      readonly kind: 'check.run';
      readonly check: WalkthroughChatwrightCheckMetadata;
    }
  | {
      readonly kind: 'postmortem.recommend';
      readonly proposal: WalkthroughChatwrightProposalMetadata;
    }
  | {
      readonly kind: 'camera.focus';
      readonly targetId: string;
      readonly target: WalkthroughChatwrightTargetMetadata;
    }
  | {
      readonly kind: 'branch';
      readonly branch: WalkthroughChatwrightBranchMetadata;
    }
  | { readonly kind: 'checkpoint'; readonly stateKey: string };

interface WalkthroughChatwrightStepBase {
  /** Index into the Chatwright timeline (and into this projection's steps). */
  readonly timelineIndex: number;
  /** Stable DataTug event ID; never replaced by a numeric synthetic ID. */
  readonly eventId: string;
  /** Declared event type. */
  readonly type: WalkthroughChatwrightEventType;
  /** Chapter that presents this occurrence (the segment's chapter). */
  readonly chapterId: string;
  /** Chapter the event was declared in; differs for prerequisite context. */
  readonly sourceChapterId: string;
  /** Declared dialogue step that owns the presenting segment. */
  readonly stepId: string;
  readonly segmentId: string;
  readonly chapterIndex: number;
  readonly partIndex: number;
  /** True only for `prerequisiteContextEventIds` occurrences. */
  readonly prerequisite: boolean;
  readonly chatId: number;
  readonly entryIndex: number;
  /** Internal occurrence identity, not content identity. */
  readonly internalMessageId: number;
  readonly presentation: WalkthroughChatwrightTiming;
}

export interface WalkthroughChatwrightChatStep extends WalkthroughChatwrightStepBase {
  readonly type: 'chat.message';
  readonly actor: WalkthroughChatwrightActor;
  readonly text: string;
  readonly catalogueKey: string;
  readonly locale: string;
  readonly fromFallback: boolean;
  readonly attachmentIds: readonly string[];
  /** Chatwright message key for this internal occurrence. */
  readonly chatwrightMessageKey: string;
}

export interface WalkthroughChatwrightInertStep extends WalkthroughChatwrightStepBase {
  readonly type: Exclude<WalkthroughChatwrightEventType, 'chat.message'>;
  readonly marker: WalkthroughChatwrightMarker;
}

export type WalkthroughChatwrightStep =
  WalkthroughChatwrightChatStep | WalkthroughChatwrightInertStep;

export interface WalkthroughChatwrightChapter {
  readonly chapterId: string;
  readonly chapterIndex: number;
  readonly title: string;
  readonly stepIds: readonly string[];
}

export interface WalkthroughChatwrightSegment {
  readonly id: string;
  readonly chapterId: string;
  readonly stepId: string;
  readonly chapterIndex: number;
  readonly stepIndex: number;
  /** Normal event order exactly as declared by the sidecar segment. */
  readonly eventIds: readonly string[];
  readonly prerequisiteContextEventIds: readonly string[];
  /** Inclusive Chatwright range, or -1/-1 when the segment has no events. */
  readonly timelineStartIndex: number;
  readonly timelineEndIndex: number;
  readonly barrierIds: readonly string[];
  readonly empty: boolean;
}

export interface WalkthroughChatwrightEventIndex {
  readonly eventId: string;
  /** Every occurrence of this stable event ID in the timeline, in order. */
  readonly timelineIndexes: readonly number[];
}

export interface WalkthroughChatwrightUnpresentedEvent {
  readonly eventId: string;
  readonly type: string;
  readonly chapterId: string;
}

export interface WalkthroughChatwrightPresentation {
  /** Synthetic run consumed by the real Chatwright timeline builder. */
  readonly run: BundleRun;
  /** Real `buildTimeline(run)` output; steps `0..length-1` are contiguous. */
  readonly timeline: readonly Step[];
  /** Real `chaptersOf(timeline)` output (Chatwright part ranges). */
  readonly timelineChapters: readonly Chapter[];
  /** Declared chapter order, projected without becoming a second owner. */
  readonly chapterOrder: readonly WalkthroughChatwrightChapter[];
  /** Declared dialogue segments, in declaration chapter/step order. */
  readonly segments: readonly WalkthroughChatwrightSegment[];
  /** Metadata indexed by `timelineIndex`. */
  readonly steps: readonly WalkthroughChatwrightStep[];
  /** Stable DataTug event ID -> all Chatwright timeline indexes. */
  readonly eventIndexes: readonly WalkthroughChatwrightEventIndex[];
  /** Declared events no segment presents; reported, never silently dropped. */
  readonly unpresentedEvents: readonly WalkthroughChatwrightUnpresentedEvent[];
  readonly actors: readonly WalkthroughChatwrightActor[];
  readonly assets: readonly WalkthroughChatwrightAsset[];
  readonly locale: WalkthroughNarrativeLocaleChoice;
  /** Ready to pass to `new PresentationTransport(timeline.length, plan)`. */
  readonly presentationPlan: PresentationPlan;
  readonly speed: WalkthroughChatwrightSpeed;
  readonly reducedMotion: boolean;
}

export type WalkthroughChatwrightProjectionErrorCode =
  | 'chapter_mismatch'
  | 'missing_segment'
  | 'missing_event'
  | 'missing_resolved_event'
  | 'missing_actor'
  | 'missing_binding'
  | 'unsupported_event'
  | 'timeline_mismatch';

/** Precise refusal for an input that is not a coherent admitted pair. */
export class WalkthroughChatwrightProjectionError extends Error {
  constructor(
    readonly code: WalkthroughChatwrightProjectionErrorCode,
    readonly detailPath: string,
    message: string,
  ) {
    super(message);
    this.name = 'WalkthroughChatwrightProjectionError';
  }
}

interface PlannedStepDraft {
  readonly event: WalkthroughNarrativeEvent;
  readonly resolved: WalkthroughResolvedNarrativeEvent;
  readonly segment: WalkthroughNarrativeSegment;
  readonly chapterId: string;
  readonly chapterIndex: number;
  readonly stepId: string;
  readonly prerequisite: boolean;
  readonly internalMessageId: number;
  readonly entryIndex: number;
  readonly timelineIndex: number;
  readonly partIndex: number;
}

interface PlannedSegmentDraft {
  readonly segment: WalkthroughNarrativeSegment;
  readonly chapterId: string;
  readonly chapterIndex: number;
  readonly stepId: string;
  readonly stepIndex: number;
  readonly eventIds: readonly string[];
  readonly prerequisiteContextEventIds: readonly string[];
  readonly steps: PlannedStepDraft[];
}

/**
 * Build the immutable presentation projection. The caller supplies already
 * admitted objects; this function never reads bytes, calls an owner or runs a
 * challenge.
 */
export function projectWalkthroughChatwrightPresentation(
  training: WalkthroughAdmittedTraining,
  narrative: WalkthroughAdmittedNarrative,
  options: WalkthroughChatwrightPresentationOptions = {},
): WalkthroughChatwrightPresentation {
  const speed = resolveSpeed(options.speed);
  const reducedMotion = options.reducedMotion ?? false;
  const typingPreset = options.typingPreset;

  const chapters = training.declaration.chapters;
  const chapterIds = chapters.map((chapter) => chapter.id);
  if (!sameOrder(chapterIds, narrative.sidecar.chapterRefs)) {
    throw new WalkthroughChatwrightProjectionError(
      'chapter_mismatch',
      '/chapterRefs',
      'the admitted narrative chapterRefs do not equal the declared chapter order',
    );
  }

  const eventById = new Map<string, WalkthroughNarrativeEvent>();
  for (const event of narrative.sidecar.events) {
    eventById.set(event.id, event);
  }
  const resolvedById = new Map<string, WalkthroughResolvedNarrativeEvent>();
  for (const event of narrative.events) {
    resolvedById.set(event.id, event);
  }
  const segmentsByChapterStep = new Map<string, WalkthroughNarrativeSegment>();
  for (const segment of narrative.sidecar.segments) {
    segmentsByChapterStep.set(
      chapterStepKey(segment.chapterId, segment.stepId),
      segment,
    );
  }

  const actors: WalkthroughChatwrightActor[] = narrative.sidecar.actors.map(
    (actor) => Object.freeze({ id: actor.id, name: actor.name }),
  );
  const actorById = new Map(actors.map((actor) => [actor.id, actor]));
  const assets: WalkthroughChatwrightAsset[] = narrative.sidecar.assets.map(
    (asset) =>
      Object.freeze({
        id: asset.id,
        mediaType: asset.mediaType,
        path: asset.path,
        sha256: asset.sha256,
        bytes: asset.bytes,
      }),
  );

  const entries: PlatformJournalEntry[] = [];
  const chapterRanges: { firstEntry: number; entryCount: number }[] = [];
  const segmentDrafts: PlannedSegmentDraft[] = [];
  let internalMessageId = 0;

  for (const [chapterIndex, chapter] of chapters.entries()) {
    const firstEntry = entries.length;
    for (const [stepIndex, step] of chapter.steps.entries()) {
      if (step.kind !== 'scripted-dialogue') {
        continue;
      }
      const segmentId = step.segmentId ?? '';
      const segment = segmentsByChapterStep.get(
        chapterStepKey(chapter.id, step.id),
      );
      if (segment === undefined) {
        throw new WalkthroughChatwrightProjectionError(
          'missing_segment',
          `/chapters/${chapterIndex}/steps/${stepIndex}/segmentId`,
          `declared dialogue step "${step.id}" has no admitted narrative segment`,
        );
      }
      if (segment.id !== segmentId) {
        throw new WalkthroughChatwrightProjectionError(
          'missing_segment',
          `/chapters/${chapterIndex}/steps/${stepIndex}/segmentId`,
          `dialogue step "${step.id}" names segment "${segmentId}" but the admitted segment is "${segment.id}"`,
        );
      }

      const drafts: PlannedStepDraft[] = [];
      const append = (eventId: string, prerequisite: boolean): void => {
        const event = eventById.get(eventId);
        if (event === undefined) {
          throw new WalkthroughChatwrightProjectionError(
            'missing_event',
            `/segments/${segment.id}`,
            `segment "${segment.id}" references unknown event "${eventId}"`,
          );
        }
        const resolved = resolvedById.get(eventId);
        if (resolved === undefined) {
          throw new WalkthroughChatwrightProjectionError(
            'missing_resolved_event',
            `/segments/${segment.id}`,
            `event "${eventId}" has no admitted resolved presentation entry`,
          );
        }
        internalMessageId += 1;
        const entryIndex = entries.length;
        entries.push(journalEntryFor(event, resolved, internalMessageId));
        drafts.push({
          event,
          resolved,
          segment,
          chapterId: chapter.id,
          chapterIndex,
          stepId: step.id,
          prerequisite,
          internalMessageId,
          entryIndex,
          // Filled after buildTimeline assigns the authoritative indexes.
          timelineIndex: -1,
          partIndex: chapterIndex,
        });
      };

      for (const eventId of segment.prerequisiteContextEventIds) {
        append(eventId, true);
      }
      for (const eventId of segment.eventIds) {
        append(eventId, false);
      }

      segmentDrafts.push({
        segment,
        chapterId: chapter.id,
        chapterIndex,
        stepId: step.id,
        stepIndex,
        eventIds: [...segment.eventIds],
        prerequisiteContextEventIds: [...segment.prerequisiteContextEventIds],
        steps: drafts,
      });
    }
    chapterRanges.push({
      firstEntry,
      entryCount: entries.length - firstEntry,
    });
  }

  const run = buildRun(
    training,
    narrative,
    chapters.map((chapter, chapterIndex) => ({
      chapter,
      chapterIndex,
      range: chapterRanges[chapterIndex] ?? { firstEntry: 0, entryCount: 0 },
    })),
    actors,
    entries,
  );
  const timeline = buildTimeline(run);
  const timelineChapters = chaptersOf(timeline);

  const timelineIndexByEntry = new Map<number, number>();
  for (const step of timeline) {
    if (step.kind === 'journal') {
      timelineIndexByEntry.set(step.entryIndex, step.index);
    }
  }

  const normalIndexBySegmentEvent = new Map<string, number>();
  const assignedDrafts: PlannedStepDraft[] = [];
  for (const segmentDraft of segmentDrafts) {
    for (const draft of segmentDraft.steps) {
      const timelineIndex = timelineIndexByEntry.get(draft.entryIndex);
      if (timelineIndex === undefined) {
        throw new WalkthroughChatwrightProjectionError(
          'timeline_mismatch',
          `/events/${draft.event.id}`,
          'the Chatwright timeline omitted a projected journal entry',
        );
      }
      const timelineStep = timeline[timelineIndex];
      if (timelineStep === undefined) {
        throw new WalkthroughChatwrightProjectionError(
          'timeline_mismatch',
          `/events/${draft.event.id}`,
          'the Chatwright timeline omitted a projected step',
        );
      }
      const assigned: PlannedStepDraft = {
        ...draft,
        timelineIndex,
        partIndex: timelineStep.partIndex,
      };
      assignedDrafts.push(assigned);
      if (!draft.prerequisite) {
        normalIndexBySegmentEvent.set(
          segmentEventKey(draft.segment.id, draft.event.id),
          timelineIndex,
        );
      }
    }
  }

  if (timeline.length !== assignedDrafts.length) {
    throw new WalkthroughChatwrightProjectionError(
      'timeline_mismatch',
      '',
      `the Chatwright timeline has ${timeline.length} steps but ${assignedDrafts.length} were projected`,
    );
  }

  const presentationSegments: PresentationSegment[] = [];
  const presentationBarriers: PresentationBarrier[] = [];
  const segments: WalkthroughChatwrightSegment[] = [];

  for (const segmentDraft of segmentDrafts) {
    const segmentSteps = assignedDrafts.filter(
      (draft) => draft.segment.id === segmentDraft.segment.id,
    );
    const empty = segmentSteps.length === 0;
    const startIndex = empty ? -1 : (segmentSteps[0]?.timelineIndex ?? -1);
    const endIndex = empty
      ? -1
      : (segmentSteps[segmentSteps.length - 1]?.timelineIndex ?? -1);
    if (!empty && startIndex >= 0 && endIndex >= startIndex) {
      presentationSegments.push(
        Object.freeze({
          id: segmentDraft.segment.id,
          startIndex,
          endIndex,
        }),
      );
    }
    const barrierIds: string[] = [];
    for (const draft of segmentSteps) {
      if (
        draft.prerequisite ||
        draft.event.type !== 'challenge.await_validation'
      ) {
        continue;
      }
      const barrierId = `${draft.segment.id}:${draft.event.id}`;
      barrierIds.push(barrierId);
      presentationBarriers.push(
        Object.freeze({
          id: barrierId,
          segmentId: draft.segment.id,
          atIndex: draft.timelineIndex,
        }),
      );
    }
    segments.push(
      Object.freeze({
        id: segmentDraft.segment.id,
        chapterId: segmentDraft.chapterId,
        stepId: segmentDraft.stepId,
        chapterIndex: segmentDraft.chapterIndex,
        stepIndex: segmentDraft.stepIndex,
        eventIds: Object.freeze(segmentDraft.eventIds),
        prerequisiteContextEventIds: Object.freeze(
          segmentDraft.prerequisiteContextEventIds,
        ),
        timelineStartIndex: startIndex,
        timelineEndIndex: endIndex,
        barrierIds: Object.freeze(barrierIds),
        empty,
      }),
    );
  }

  const stepByIndex = new Map<number, WalkthroughChatwrightStep>();
  for (const draft of assignedDrafts) {
    stepByIndex.set(
      draft.timelineIndex,
      buildStep(
        draft,
        actorById,
        normalIndexBySegmentEvent,
        speed,
        reducedMotion,
        typingPreset,
      ),
    );
  }
  const steps: WalkthroughChatwrightStep[] = [];
  for (let index = 0; index < assignedDrafts.length; index++) {
    const step = stepByIndex.get(index);
    if (step === undefined) {
      throw new WalkthroughChatwrightProjectionError(
        'timeline_mismatch',
        '',
        'the Chatwright timeline has a gap in projected step metadata',
      );
    }
    steps.push(step);
  }

  const eventIndexes: WalkthroughChatwrightEventIndex[] = [];
  const indexMap = new Map<string, number[]>();
  for (const step of steps) {
    const existing = indexMap.get(step.eventId);
    if (existing === undefined) {
      indexMap.set(step.eventId, [step.timelineIndex]);
    } else {
      existing.push(step.timelineIndex);
    }
  }
  const unpresentedEvents: WalkthroughChatwrightUnpresentedEvent[] = [];
  for (const event of narrative.sidecar.events) {
    const indexes = indexMap.get(event.id) ?? [];
    if (indexes.length === 0) {
      unpresentedEvents.push(
        Object.freeze({
          eventId: event.id,
          type: event.type,
          chapterId: event.chapterId,
        }),
      );
    }
    eventIndexes.push(
      Object.freeze({
        eventId: event.id,
        timelineIndexes: Object.freeze([...indexes]),
      }),
    );
  }

  const chapterOrder: WalkthroughChatwrightChapter[] = chapters.map(
    (chapter, chapterIndex) =>
      Object.freeze({
        chapterId: chapter.id,
        chapterIndex,
        title: chapter.title,
        stepIds: Object.freeze(chapter.steps.map((step) => step.id)),
      }),
  );

  const projection: WalkthroughChatwrightPresentation = {
    run,
    timeline,
    timelineChapters,
    chapterOrder: Object.freeze(chapterOrder),
    segments: Object.freeze(segments),
    steps: Object.freeze(steps),
    eventIndexes: Object.freeze(eventIndexes),
    unpresentedEvents: Object.freeze(unpresentedEvents),
    actors: Object.freeze(actors),
    assets: Object.freeze(assets),
    locale: Object.freeze({ ...narrative.locale }),
    presentationPlan: Object.freeze({
      segments: Object.freeze(presentationSegments),
      barriers: Object.freeze(presentationBarriers),
    }),
    speed,
    reducedMotion,
  };
  return freezeDeep(projection);
}

function chapterStepKey(chapterId: string, stepId: string): string {
  return `${chapterId}\u0000${stepId}`;
}

function segmentEventKey(segmentId: string, eventId: string): string {
  return `${segmentId}\u0000${eventId}`;
}

function sameOrder(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) return false;
  return left.every((value, index) => value === right[index]);
}

function resolveSpeed(
  value: WalkthroughChatwrightSpeed | undefined,
): WalkthroughChatwrightSpeed {
  switch (value) {
    case undefined:
    case 1:
      return 1;
    case 0.5:
      return 0.5;
    case 2:
      return 2;
    case 4:
      return 4;
    default:
      throw new RangeError(
        'walkthrough presentation speed must be one of 0.5, 1, 2 or 4',
      );
  }
}

function knownEventType(type: string): WalkthroughChatwrightEventType {
  switch (type) {
    case 'chat.message':
    case 'detective.create':
    case 'detective.open':
    case 'evidence.reveal':
    case 'challenge.prompt':
    case 'challenge.await_validation':
    case 'check.run':
    case 'postmortem.recommend':
    case 'camera.focus':
    case 'branch':
    case 'checkpoint':
      return type;
    default:
      throw new WalkthroughChatwrightProjectionError(
        'unsupported_event',
        '/type',
        `unsupported admitted narrative event type "${type}"`,
      );
  }
}

function journalEntryFor(
  event: WalkthroughNarrativeEvent,
  resolved: WalkthroughResolvedNarrativeEvent,
  internalMessageId: number,
): PlatformJournalEntry {
  if (knownEventType(event.type) === 'chat.message') {
    const message = resolved.message;
    if (message === undefined) {
      throw new WalkthroughChatwrightProjectionError(
        'missing_binding',
        `/events/${event.id}/message`,
        `chat event "${event.id}" has no resolved message`,
      );
    }
    // Sidecar actors are fictional presentation identities. Their messages are
    // presented dialogue, never a learner-authored message, so projecting them
    // as "bot" entries avoids inventing a user turn that the source never had.
    return Object.freeze({
      direction: 'bot',
      kind: 'message',
      messageId: internalMessageId,
      refMessageId: 0,
      version: 0,
      text: message.text,
      actions: null,
      method: '',
      at: SYNTHETIC_AT,
      fromId: 0,
    });
  }
  return Object.freeze({
    direction: 'bot',
    kind: 'uncaptured',
    messageId: 0,
    refMessageId: 0,
    version: 0,
    text: '',
    actions: null,
    method: event.type,
    at: SYNTHETIC_AT,
    fromId: 0,
  });
}

function buildRun(
  training: WalkthroughAdmittedTraining,
  narrative: WalkthroughAdmittedNarrative,
  chapterRuns: readonly {
    chapter: { readonly id: string; readonly title: string };
    chapterIndex: number;
    range: { readonly firstEntry: number; readonly entryCount: number };
  }[],
  actors: readonly WalkthroughChatwrightActor[],
  entries: PlatformJournalEntry[],
): BundleRun {
  const bundleActors: BundleActor[] = actors.map((actor) => ({
    id: actor.id,
    type: 'scripted',
    name: actor.name,
  }));
  const parts: BundlePart[] = chapterRuns.map(({ chapter, range }) => ({
    id: chapter.id,
    title: chapter.title,
    kind: 'deterministic',
    journalBoundary: {
      chats: [
        {
          chatId: PRESENTATION_CHAT_ID,
          firstEntry: range.firstEntry,
          entryCount: range.entryCount,
        },
      ],
    },
  }));
  return {
    id: `datatug-walkthrough:${training.walkthroughId}:${narrative.sidecar.scenarioId}@${narrative.sidecar.revision}`,
    platform: 'datatug-walkthrough',
    endpointProfile: 'training-presentation',
    actors: bundleActors,
    chats: [{ chatId: PRESENTATION_CHAT_ID, entries }],
    parts,
  };
}

function buildStep(
  draft: PlannedStepDraft,
  actorById: ReadonlyMap<string, WalkthroughChatwrightActor>,
  normalIndexBySegmentEvent: ReadonlyMap<string, number>,
  speed: WalkthroughChatwrightSpeed,
  reducedMotion: boolean,
  typingPreset: WalkthroughChatwrightTypingPresetOverride | undefined,
): WalkthroughChatwrightStep {
  const type = knownEventType(draft.event.type);
  const base = {
    timelineIndex: draft.timelineIndex,
    eventId: draft.event.id,
    type,
    chapterId: draft.chapterId,
    sourceChapterId: draft.event.chapterId,
    stepId: draft.stepId,
    segmentId: draft.segment.id,
    chapterIndex: draft.chapterIndex,
    partIndex: draft.partIndex,
    prerequisite: draft.prerequisite,
    chatId: PRESENTATION_CHAT_ID,
    entryIndex: draft.entryIndex,
    internalMessageId: draft.internalMessageId,
  };

  if (type === 'chat.message') {
    const message = draft.resolved.message;
    if (message === undefined) {
      throw new WalkthroughChatwrightProjectionError(
        'missing_binding',
        `/events/${draft.event.id}/message`,
        `chat event "${draft.event.id}" has no resolved message`,
      );
    }
    const payload = draft.event.chatMessage;
    if (payload === undefined) {
      throw new WalkthroughChatwrightProjectionError(
        'missing_binding',
        `/events/${draft.event.id}/payload`,
        `chat event "${draft.event.id}" has no admitted chat payload`,
      );
    }
    const actor = actorById.get(payload.actorId);
    if (actor === undefined) {
      throw new WalkthroughChatwrightProjectionError(
        'missing_actor',
        `/events/${draft.event.id}/payload/actorId`,
        `chat event "${draft.event.id}" references unknown actor "${payload.actorId}"`,
      );
    }
    return Object.freeze({
      ...base,
      type,
      actor,
      text: message.text,
      catalogueKey: message.key,
      locale: message.locale,
      fromFallback: message.fromFallback,
      attachmentIds: Object.freeze([...payload.attachmentIds]),
      chatwrightMessageKey: messageKey(
        PRESENTATION_CHAT_ID,
        draft.internalMessageId,
      ),
      presentation: resolveTiming(
        draft.event.presentation,
        message.text,
        speed,
        reducedMotion,
        typingPreset,
      ),
    });
  }

  return Object.freeze({
    ...base,
    type,
    marker: markerFor(type, draft, normalIndexBySegmentEvent),
    presentation: resolveTiming(
      draft.event.presentation,
      null,
      speed,
      reducedMotion,
      typingPreset,
    ),
  });
}

function markerFor(
  type: Exclude<WalkthroughChatwrightEventType, 'chat.message'>,
  draft: PlannedStepDraft,
  normalIndexBySegmentEvent: ReadonlyMap<string, number>,
): WalkthroughChatwrightMarker {
  const path = `/events/${draft.event.id}/payload`;
  switch (type) {
    case 'detective.create':
    case 'detective.open': {
      const payload = draft.event.detective;
      if (payload === undefined) {
        throw missingPayload(draft.event.id, 'detective');
      }
      return Object.freeze({
        kind: type,
        manifestCaseId: payload.manifestCaseId,
      });
    }
    case 'evidence.reveal': {
      const payload = draft.event.evidenceReveal;
      if (payload === undefined) {
        throw missingPayload(draft.event.id, 'evidenceReveal');
      }
      return Object.freeze({
        kind: type,
        assetId: payload.assetId,
      });
    }
    case 'challenge.prompt': {
      const payload = draft.event.challengePrompt;
      if (payload === undefined) {
        throw missingPayload(draft.event.id, 'challengePrompt');
      }
      return Object.freeze({
        kind: type,
        stepId: payload.stepId,
      });
    }
    case 'challenge.await_validation': {
      const payload = draft.event.challengeAwaitValidation;
      if (payload === undefined) {
        throw missingPayload(draft.event.id, 'challengeAwaitValidation');
      }
      return Object.freeze({
        kind: type,
        stepId: payload.stepId,
        checkpointId: payload.checkpointId,
        barrierId: draft.prerequisite
          ? null
          : `${draft.segment.id}:${draft.event.id}`,
      });
    }
    case 'check.run': {
      const payload = draft.event.checkRun;
      if (payload === undefined) {
        throw missingPayload(draft.event.id, 'checkRun');
      }
      return Object.freeze({
        kind: type,
        check: checkMetadata(payload, draft.resolved.check, path),
      });
    }
    case 'postmortem.recommend': {
      const payload = draft.event.postmortemRecommend;
      if (payload === undefined) {
        throw missingPayload(draft.event.id, 'postmortemRecommend');
      }
      return Object.freeze({
        kind: type,
        proposal: proposalMetadata(draft.resolved.proposal, path),
      });
    }
    case 'camera.focus': {
      const payload = draft.event.cameraFocus;
      if (payload === undefined) {
        throw missingPayload(draft.event.id, 'cameraFocus');
      }
      return Object.freeze({
        kind: type,
        targetId: payload.targetId,
        target: targetMetadata(draft.resolved.presentationTarget, path),
      });
    }
    case 'branch': {
      const payload = draft.event.branch;
      if (payload === undefined) {
        throw missingPayload(draft.event.id, 'branch');
      }
      return Object.freeze({
        kind: type,
        branch: Object.freeze({
          stepId: payload.stepId,
          checkpointId: payload.checkpointId,
          outcome: payload.outcome,
          assisted: payload.assisted,
          targetEventId: payload.targetEventId,
          targetTimelineIndex: draft.prerequisite
            ? null
            : (normalIndexBySegmentEvent.get(
                segmentEventKey(draft.segment.id, payload.targetEventId),
              ) ?? null),
          applied: false as const,
        }),
      });
    }
    case 'checkpoint': {
      const payload = draft.event.checkpoint;
      if (payload === undefined) {
        throw missingPayload(draft.event.id, 'checkpoint');
      }
      return Object.freeze({
        kind: type,
        stateKey: payload.stateKey,
      });
    }
  }
  // Unreachable: knownEventType has already narrowed the value.
  throw new WalkthroughChatwrightProjectionError(
    'unsupported_event',
    path,
    `unsupported admitted narrative event type "${String(type)}"`,
  );
}

function checkMetadata(
  payload: NonNullable<WalkthroughNarrativeEvent['checkRun']>,
  binding: WalkthroughCheckBinding | undefined,
  path: string,
): WalkthroughChatwrightCheckMetadata {
  if (binding === undefined) {
    throw new WalkthroughChatwrightProjectionError(
      'missing_binding',
      path,
      'check.run has no admitted Check binding',
    );
  }
  return Object.freeze({
    checkId: payload.checkId,
    definitionAssetId: binding.definitionAssetId,
    referenceOutcome: payload.referenceOutcome,
    referenceAssisted: payload.referenceAssisted,
  });
}

function proposalMetadata(
  binding: WalkthroughProposalBinding | undefined,
  path: string,
): WalkthroughChatwrightProposalMetadata {
  if (binding === undefined) {
    throw new WalkthroughChatwrightProjectionError(
      'missing_binding',
      path,
      'postmortem.recommend has no admitted proposal binding',
    );
  }
  return Object.freeze({
    proposalId: binding.proposalId,
    kind: binding.kind,
    definitionId: binding.definitionId,
    evidenceIds: Object.freeze([...binding.evidenceIds]),
    rationale: binding.rationale,
  });
}

function targetMetadata(
  binding: WalkthroughPresentationTargetBinding | undefined,
  path: string,
): WalkthroughChatwrightTargetMetadata {
  if (binding === undefined) {
    throw new WalkthroughChatwrightProjectionError(
      'missing_binding',
      path,
      'camera.focus has no admitted presentation target binding',
    );
  }
  return Object.freeze({
    targetId: binding.targetId,
    kind: binding.kind,
    refId: binding.refId,
    closure:
      binding.closure === undefined
        ? null
        : Object.freeze({
            kind: binding.closure.kind,
            id: binding.closure.id,
            check:
              binding.closure.check === undefined
                ? null
                : Object.freeze({
                    checkId: binding.closure.check.checkId,
                    definitionAssetId: binding.closure.check.definitionAssetId,
                  }),
            proposal:
              binding.closure.proposal === undefined
                ? null
                : proposalMetadata(binding.closure.proposal, path),
          }),
  });
}

function missingPayload(
  eventId: string,
  field: string,
): WalkthroughChatwrightProjectionError {
  return new WalkthroughChatwrightProjectionError(
    'missing_binding',
    `/events/${eventId}/payload/${field}`,
    `event "${eventId}" has no admitted ${field} payload`,
  );
}

function resolveTiming(
  presentation: WalkthroughPresentation | undefined,
  text: string | null,
  speed: WalkthroughChatwrightSpeed,
  reducedMotion: boolean,
  typingPreset: WalkthroughChatwrightTypingPresetOverride | undefined,
): WalkthroughChatwrightTiming {
  const preset = typingPreset ?? presentation?.typingSpeedPreset ?? 'natural';
  const charsPerSecond =
    preset === ''
      ? (presentation?.typingCharsPerSecond ?? 0)
      : WALKTHROUGH_CHATWRIGHT_TYPING_CPS[preset];
  const characterCount = text === null ? 0 : Array.from(text).length;
  const baseTypingMs =
    reducedMotion || characterCount === 0 || charsPerSecond <= 0
      ? 0
      : Math.ceil((characterCount * 1000) / charsPerSecond);
  return Object.freeze({
    speed,
    reducedMotion,
    delayBeforeMs: scaleMs(presentation?.delayBeforeMs ?? 0, speed),
    typingDurationMs: scaleMs(baseTypingMs, speed),
    pauseAfterMs: scaleMs(presentation?.pauseAfterMs ?? 0, speed),
    typingSpeedPreset: preset,
    typingCharsPerSecond: charsPerSecond,
    typingIndicator: reducedMotion
      ? false
      : (presentation?.typingIndicator ?? false),
    transition: reducedMotion ? 'none' : (presentation?.transition ?? 'none'),
    cameraTargetId: presentation?.cameraTargetId ?? '',
  });
}

function scaleMs(value: number, speed: WalkthroughChatwrightSpeed): number {
  return Math.round(value / speed);
}

function freezeDeep<T>(value: T): T {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) {
    return value;
  }
  Object.freeze(value);
  for (const key of Object.keys(value)) {
    freezeDeep((value as Record<string, unknown>)[key]);
  }
  return value;
}
