/**
 * Pure, closed narrative sidecar schema 1.
 *
 * This module parses exact bytes and returns typed, normalized projections. It
 * reads no project, resolves no catalogue and performs no owner lookup:
 * declaration/segment binding, catalogues, owner references, locale selection
 * and text accounting belong to `walkthrough-closure.ts`. It has no Angular,
 * DOM, player, network or storage import.
 */
import { Checker } from './walkthrough-declaration';
import {
  WalkthroughIssueCode,
  type WalkthroughIssue,
} from './walkthrough-error';
import {
  jsonMember,
  jsonPointerChild,
  jsonPointerIndex,
  parseWalkthroughJson,
  type WalkthroughJson,
} from './walkthrough-json';
import { admitAuthoredLocale } from './walkthrough-locale';
import { sha256Hex } from './walkthrough-digest';
export const WALKTHROUGH_NARRATIVE_SCHEMA_VERSION = 1;

/**
 * Parser and presentation bounds. Every text asset, including the narrative
 * sidecar, also carries the independent 64 KiB per-text-asset cap enforced by
 * `admitWalkthroughNarrative` accounting. `maxSidecarBytes` is only the
 * parser's outer untrusted-input ceiling and does not waive that cap.
 */
export const WALKTHROUGH_NARRATIVE_LIMITS = Object.freeze({
  maxSidecarBytes: 6 * 1024 * 1024,
  maxTextBytes: 6 * 1024 * 1024,
  maxCatalogueBytes: 64 * 1024,
  maxTextAssetBytes: 64 * 1024,
  maxCatalogueMessages: 1000,
  maxCatalogues: 20,
  maxChapterRefs: 20,
  maxActors: 50,
  maxAssets: 100,
  maxSegments: 200,
  maxEvents: 1000,
  maxNameChars: 120,
  maxMediaTypeChars: 120,
  maxPresentationDelayMs: 10000,
  minTypingCharsPerSecond: 5,
  maxTypingCharsPerSecond: 200,
});

export const WALKTHROUGH_NARRATIVE_OUTCOMES = Object.freeze([
  'passed',
  'failed',
  'cancelled',
  'timed-out',
  'error',
] as const);

export const WALKTHROUGH_NARRATIVE_EVENT_TYPES = Object.freeze([
  'chat.message',
  'detective.create',
  'detective.open',
  'evidence.reveal',
  'challenge.prompt',
  'challenge.await_validation',
  'check.run',
  'postmortem.recommend',
  'camera.focus',
  'branch',
  'checkpoint',
] as const);

/** Narrative issues use the same shape as contract issues; locale codes are strings. */
export interface WalkthroughNarrativeIssue {
  readonly code: string;
  readonly path: string;
  readonly message: string;
}

export interface WalkthroughCatalogueReference {
  readonly locale: string;
  readonly path: string;
  readonly sha256: string;
  readonly bytes: string;
}

export interface WalkthroughNarrativeActor {
  readonly id: string;
  readonly name: string;
}

export interface WalkthroughNarrativeAsset {
  readonly id: string;
  readonly mediaType: string;
  readonly path: string;
  readonly sha256: string;
  readonly bytes: string;
}

export interface WalkthroughNarrativeSegment {
  readonly id: string;
  readonly chapterId: string;
  readonly stepId: string;
  readonly eventIds: readonly string[];
  readonly prerequisiteContextEventIds: readonly string[];
}

export interface WalkthroughPresentation {
  readonly delayBeforeMs: number;
  readonly pauseAfterMs: number;
  /** Preset, or empty when `typingCharsPerSecond` is used. */
  readonly typingSpeedPreset: 'natural' | 'fast' | 'deliberate' | '';
  readonly typingCharsPerSecond: number;
  readonly typingIndicator: boolean;
  readonly transition: 'none' | 'fade';
  readonly cameraTargetId: string;
}

export interface WalkthroughChatMessagePayload {
  readonly actorId: string;
  readonly messageKey: string;
  readonly attachmentIds: readonly string[];
}

export interface WalkthroughDetectivePayload {
  readonly manifestCaseId: string;
}

export interface WalkthroughEvidenceRevealPayload {
  readonly assetId: string;
}

export interface WalkthroughChallengePromptPayload {
  readonly stepId: string;
}

export interface WalkthroughChallengeAwaitPayload {
  readonly stepId: string;
  readonly checkpointId: string;
}

export interface WalkthroughCheckRunPayload {
  readonly checkId: string;
  readonly referenceOutcome: string;
  readonly referenceAssisted: boolean;
}

export interface WalkthroughPostmortemPayload {
  readonly proposalId: string;
}

export interface WalkthroughCameraFocusPayload {
  readonly targetId: string;
}

export interface WalkthroughBranchPayload {
  readonly stepId: string;
  readonly checkpointId: string;
  readonly outcome: string;
  readonly assisted: boolean;
  readonly targetEventId: string;
}

export interface WalkthroughCheckpointPayload {
  readonly stateKey: string;
}

export interface WalkthroughNarrativeEvent {
  readonly id: string;
  readonly chapterId: string;
  readonly type: string;
  readonly chatMessage?: WalkthroughChatMessagePayload;
  readonly detective?: WalkthroughDetectivePayload;
  readonly evidenceReveal?: WalkthroughEvidenceRevealPayload;
  readonly challengePrompt?: WalkthroughChallengePromptPayload;
  readonly challengeAwaitValidation?: WalkthroughChallengeAwaitPayload;
  readonly checkRun?: WalkthroughCheckRunPayload;
  readonly postmortemRecommend?: WalkthroughPostmortemPayload;
  readonly cameraFocus?: WalkthroughCameraFocusPayload;
  readonly branch?: WalkthroughBranchPayload;
  readonly checkpoint?: WalkthroughCheckpointPayload;
  readonly presentation?: WalkthroughPresentation;
}

export interface WalkthroughNarrativeSidecar {
  readonly schemaVersion: string;
  readonly scenarioId: string;
  readonly revision: string;
  readonly locale: string;
  readonly fallbackLocale: string;
  readonly messageCatalogues: readonly WalkthroughCatalogueReference[];
  readonly chapterRefs: readonly string[];
  readonly actors: readonly WalkthroughNarrativeActor[];
  readonly assets: readonly WalkthroughNarrativeAsset[];
  readonly segments: readonly WalkthroughNarrativeSegment[];
  readonly events: readonly WalkthroughNarrativeEvent[];
}

export interface WalkthroughNarrativeResult {
  readonly accepted: boolean;
  readonly digest: string;
  readonly sidecar?: WalkthroughNarrativeSidecar;
  readonly issues: readonly WalkthroughNarrativeIssue[];
}

const SIDECAR_FIELDS = new Set([
  'schemaVersion',
  'scenarioId',
  'revision',
  'locale',
  'fallbackLocale',
  'messageCatalogues',
  'chapterRefs',
  'actors',
  'assets',
  'segments',
  'events',
]);
const CATALOGUE_REFERENCE_FIELDS = new Set([
  'locale',
  'path',
  'sha256',
  'bytes',
]);
const ACTOR_FIELDS = new Set(['id', 'name']);
const ASSET_FIELDS = new Set(['id', 'mediaType', 'path', 'sha256', 'bytes']);
const SEGMENT_FIELDS = new Set([
  'id',
  'chapterId',
  'stepId',
  'eventIds',
  'prerequisiteContextEventIds',
]);
const EVENT_FIELDS = new Set([
  'id',
  'chapterId',
  'type',
  'payload',
  'presentation',
]);
const PRESENTATION_FIELDS = new Set([
  'delayBeforeMs',
  'pauseAfterMs',
  'typingSpeed',
  'typingIndicator',
  'transition',
  'cameraTargetId',
]);
const CHAT_FIELDS = new Set(['actorId', 'messageKey', 'attachmentIds']);
const DETECTIVE_FIELDS = new Set(['manifestCaseId']);
const EVIDENCE_FIELDS = new Set(['assetId']);
const PROMPT_FIELDS = new Set(['stepId']);
const AWAIT_FIELDS = new Set(['stepId', 'checkpointId']);
const CHECK_RUN_FIELDS = new Set([
  'checkId',
  'referenceOutcome',
  'referenceAssisted',
]);
const POSTMORTEM_FIELDS = new Set(['proposalId']);
const CAMERA_FIELDS = new Set(['targetId']);
const BRANCH_FIELDS = new Set([
  'stepId',
  'checkpointId',
  'outcome',
  'assisted',
  'targetEventId',
]);
const CHECKPOINT_FIELDS = new Set(['stateKey']);

const CATALOGUE_KEY_PATTERN = /^[a-z][a-z0-9.-]{0,127}$/u;
const CANONICAL_INTEGER_PATTERN = /^(0|[1-9][0-9]*)$/u;

function issueOf(error: unknown): WalkthroughNarrativeIssue {
  if (
    typeof error === 'object' &&
    error !== null &&
    'issue' in error &&
    typeof (error as { issue?: unknown }).issue === 'object'
  ) {
    const issue = (error as { issue: WalkthroughIssue }).issue;
    return { code: issue.code, path: issue.path, message: issue.message };
  }
  return { code: 'invalid_json', path: '', message: 'invalid JSON' };
}

/** @internal */
export function decodeNarrativeAsset(
  bytes: Uint8Array,
  maxBytes: number,
  label: string,
): { readonly root?: WalkthroughJson; readonly issue?: WalkthroughNarrativeIssue } {
  if (bytes.byteLength > maxBytes) {
    return {
      issue: {
        code: WalkthroughIssueCode.tooLarge,
        path: '',
        message: `${label} exceeds its byte budget`,
      },
    };
  }
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
      bytes,
    );
  } catch {
    return {
      issue: {
        code: WalkthroughIssueCode.invalidUtf8,
        path: '',
        message: `${label} must be valid UTF-8`,
      },
    };
  }
  let root: WalkthroughJson;
  try {
    root = parseWalkthroughJson(text);
  } catch (error) {
    return { issue: issueOf(error) };
  }
  if (root.kind !== 'object') {
    return {
      issue: {
        code: WalkthroughIssueCode.notObject,
        path: '',
        message: `${label} root must be a JSON object`,
      },
    };
  }
  return { root };
}

/** @internal */
export class NarrativeChecker extends Checker {
  schemaVersionOne(object: WalkthroughJson, path: string): void {
    const value = jsonMember(object, 'schemaVersion');
    if (value === undefined) {
      this.report(
        WalkthroughIssueCode.missingField,
        jsonPointerChild(path, 'schemaVersion'),
        'required field is missing',
      );
      return;
    }
    if (value.kind !== 'number') {
      this.report(
        WalkthroughIssueCode.invalidType,
        jsonPointerChild(path, 'schemaVersion'),
        'must be the number 1',
      );
      return;
    }
    if (value.lexeme !== '1') {
      this.report(
        WalkthroughIssueCode.invalidValue,
        jsonPointerChild(path, 'schemaVersion'),
        'schemaVersion must be 1',
      );
    }
  }

  authoredLocale(
    object: WalkthroughJson,
    path: string,
    name: string,
    required: boolean,
  ): string {
    const text = this.text(object, path, name, required);
    if (!text.ok) return '';
    const result = admitAuthoredLocale(text.value);
    if (!result.accepted) {
      for (const issue of result.issues) {
        this.report(
          issue.code as unknown as WalkthroughIssueCode,
          jsonPointerChild(path, name),
          issue.message,
        );
      }
      return '';
    }
    return result.tag;
  }

  catalogueKey(object: WalkthroughJson, path: string, name: string): string {
    const text = this.text(object, path, name, true);
    if (!text.ok) return '';
    if (!CATALOGUE_KEY_PATTERN.test(text.value)) {
      this.report(
        WalkthroughIssueCode.invalidValue,
        jsonPointerChild(path, name),
        'messageKey must match ^[a-z][a-z0-9.-]{0,127}$',
      );
      return '';
    }
    return text.value;
  }

  requiredText(object: WalkthroughJson, path: string, name: string): string {
    const text = this.text(object, path, name, true);
    if (!text.ok) return '';
    if (text.value === '') {
      this.report(
        WalkthroughIssueCode.invalidValue,
        jsonPointerChild(path, name),
        'must not be empty',
      );
    }
    return text.value;
  }

  outcome(object: WalkthroughJson, path: string, name: string): string {
    const text = this.text(object, path, name, true);
    if (!text.ok) return '';
    if (
      !(WALKTHROUGH_NARRATIVE_OUTCOMES as readonly string[]).includes(text.value)
    ) {
      this.report(
        WalkthroughIssueCode.invalidValue,
        jsonPointerChild(path, name),
        'outcome must be passed, failed, cancelled, timed-out or error',
      );
      return '';
    }
    return text.value;
  }

  idArray(
    object: WalkthroughJson,
    path: string,
    name: string,
    required: boolean,
    min: number,
    max: number,
  ): readonly string[] {
    const values = this.arrayField(object, path, name, required, min, max);
    if (values === undefined) return [];
    const ids: string[] = [];
    for (const [index, value] of values.entries()) {
      const id = this.idValue(
        value,
        jsonPointerIndex(jsonPointerChild(path, name), index),
      );
      if (id !== '') ids.push(id);
    }
    return ids;
  }

  boundedInteger(
    object: WalkthroughJson,
    path: string,
    name: string,
    min: number,
    max: number,
  ): number {
    const value = jsonMember(object, name);
    if (value === undefined) return min;
    if (value.kind !== 'number') {
      this.report(
        WalkthroughIssueCode.invalidType,
        jsonPointerChild(path, name),
        'must be a number',
      );
      return min;
    }
    if (!CANONICAL_INTEGER_PATTERN.test(value.lexeme)) {
      this.report(
        WalkthroughIssueCode.invalidValue,
        jsonPointerChild(path, name),
        'must be a canonical integer',
      );
      return min;
    }
    const parsed = Number(value.lexeme);
    if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
      this.report(
        WalkthroughIssueCode.invalidValue,
        jsonPointerChild(path, name),
        `must be between ${min} and ${max}`,
      );
      return min;
    }
    return parsed;
  }
}

/** @internal */
export function narrativeIssues(
  issues: readonly WalkthroughIssue[],
): readonly WalkthroughNarrativeIssue[] {
  return issues.map((issue) => ({
    code: issue.code,
    path: issue.path,
    message: issue.message,
  }));
}

export function parseWalkthroughNarrativeSidecar(
  bytes: Uint8Array,
): WalkthroughNarrativeResult {
  const digest = sha256Hex(bytes);
  const decoded = decodeNarrativeAsset(
    bytes,
    WALKTHROUGH_NARRATIVE_LIMITS.maxSidecarBytes,
    'narrative sidecar',
  );
  if (decoded.issue !== undefined) {
    return { accepted: false, digest, issues: [decoded.issue] };
  }
  const root = decoded.root;
  if (root === undefined) {
    return {
      accepted: false,
      digest,
      issues: [{ code: 'invalid_json', path: '', message: 'invalid JSON' }],
    };
  }
  const checker = new NarrativeChecker('training');
  checker.schemaVersionOne(root, '');
  const sidecar = narrativeSidecar(checker, root);
  if (checker.issues.length > 0) {
    return {
      accepted: false,
      digest,
      issues: narrativeIssues(checker.issues),
    };
  }
  return { accepted: true, digest, sidecar, issues: [] };
}

function narrativeSidecar(
  checker: NarrativeChecker,
  root: WalkthroughJson,
): WalkthroughNarrativeSidecar {
  checker.rejectUnknown(root, '', SIDECAR_FIELDS);
  const scenarioId = checker.requiredId(root, '', 'scenarioId');
  const revision = checker.positiveInteger(root, '', 'revision', true);
  const locale = checker.authoredLocale(root, '', 'locale', true);
  const fallbackLocale = checker.authoredLocale(root, '', 'fallbackLocale', true);

  const messageCatalogues: WalkthroughCatalogueReference[] = [];
  const catalogueValues = checker.arrayField(
    root,
    '',
    'messageCatalogues',
    true,
    1,
    WALKTHROUGH_NARRATIVE_LIMITS.maxCatalogues,
  );
  if (catalogueValues !== undefined) {
    const seen = new Map<string, string>();
    for (const [index, value] of catalogueValues.entries()) {
      const path = jsonPointerIndex('/messageCatalogues', index);
      const ref = catalogueReference(checker, value, path);
      if (ref.locale !== '') {
        const existing = seen.get(ref.locale);
        if (existing !== undefined) {
          checker.report(
            WalkthroughIssueCode.duplicateId,
            jsonPointerChild(path, 'locale'),
            `catalogue locale "${ref.locale}" is already declared at ${existing}`,
          );
        } else {
          seen.set(ref.locale, jsonPointerChild(path, 'locale'));
        }
      }
      messageCatalogues.push(ref);
    }
  }

  const chapterRefs = checker.idArray(
    root,
    '',
    'chapterRefs',
    true,
    1,
    WALKTHROUGH_NARRATIVE_LIMITS.maxChapterRefs,
  );
  const chapterSet = new Set<string>();
  for (const [index, chapterId] of chapterRefs.entries()) {
    if (chapterSet.has(chapterId)) {
      checker.report(
        WalkthroughIssueCode.duplicateId,
        jsonPointerIndex('/chapterRefs', index),
        `chapter reference "${chapterId}" is repeated`,
      );
    }
    chapterSet.add(chapterId);
  }

  const actors: WalkthroughNarrativeActor[] = [];
  const actorValues = checker.arrayField(
    root,
    '',
    'actors',
    true,
    1,
    WALKTHROUGH_NARRATIVE_LIMITS.maxActors,
  );
  if (actorValues !== undefined) {
    const seen = new Map<string, string>();
    for (const [index, value] of actorValues.entries()) {
      const path = jsonPointerIndex('/actors', index);
      if (value.kind !== 'object') {
        checker.report(
          WalkthroughIssueCode.invalidType,
          path,
          'must be a JSON object',
        );
        continue;
      }
      checker.rejectUnknown(value, path, ACTOR_FIELDS);
      const id = checker.requiredId(value, path, 'id');
      const name = checker.textLimited(
        value,
        path,
        'name',
        WALKTHROUGH_NARRATIVE_LIMITS.maxNameChars,
        true,
      );
      if (id !== '') {
        const existing = seen.get(id);
        if (existing !== undefined) {
          checker.report(
            WalkthroughIssueCode.duplicateId,
            jsonPointerChild(path, 'id'),
            `actor id "${id}" is already declared at ${existing}`,
          );
        } else {
          seen.set(id, jsonPointerChild(path, 'id'));
        }
      }
      actors.push({ id, name });
    }
  }

  const assets: WalkthroughNarrativeAsset[] = [];
  const assetValues = checker.arrayField(
    root,
    '',
    'assets',
    true,
    0,
    WALKTHROUGH_NARRATIVE_LIMITS.maxAssets,
  );
  if (assetValues !== undefined) {
    const seen = new Map<string, string>();
    for (const [index, value] of assetValues.entries()) {
      const path = jsonPointerIndex('/assets', index);
      if (value.kind !== 'object') {
        checker.report(
          WalkthroughIssueCode.invalidType,
          path,
          'must be a JSON object',
        );
        continue;
      }
      checker.rejectUnknown(value, path, ASSET_FIELDS);
      const id = checker.requiredId(value, path, 'id');
      const mediaType = checker.textLimited(
        value,
        path,
        'mediaType',
        WALKTHROUGH_NARRATIVE_LIMITS.maxMediaTypeChars,
        true,
      );
      const assetPath = checker.assetPath(value, path, 'path', true);
      const sha256 = checker.lowerDigest(value, path, 'sha256', true);
      const assetBytes = checker.positiveInteger(value, path, 'bytes', true);
      if (id !== '') {
        const existing = seen.get(id);
        if (existing !== undefined) {
          checker.report(
            WalkthroughIssueCode.duplicateId,
            jsonPointerChild(path, 'id'),
            `asset id "${id}" is already declared at ${existing}`,
          );
        } else {
          seen.set(id, jsonPointerChild(path, 'id'));
        }
      }
      assets.push({
        id,
        mediaType,
        path: assetPath,
        sha256,
        bytes: assetBytes,
      });
    }
  }

  const events: WalkthroughNarrativeEvent[] = [];
  const eventValues = checker.arrayField(
    root,
    '',
    'events',
    true,
    1,
    WALKTHROUGH_NARRATIVE_LIMITS.maxEvents,
  );
  if (eventValues !== undefined) {
    const seen = new Map<string, string>();
    for (const [index, value] of eventValues.entries()) {
      const path = jsonPointerIndex('/events', index);
      const event = narrativeEvent(checker, value, path);
      if (event.id !== '') {
        const existing = seen.get(event.id);
        if (existing !== undefined) {
          checker.report(
            WalkthroughIssueCode.duplicateId,
            jsonPointerChild(path, 'id'),
            `event id "${event.id}" is already declared at ${existing}`,
          );
        } else {
          seen.set(event.id, jsonPointerChild(path, 'id'));
        }
      }
      if (event.chapterId !== '' && !chapterSet.has(event.chapterId)) {
        checker.report(
          WalkthroughIssueCode.invalidReference,
          jsonPointerChild(path, 'chapterId'),
          `event chapter "${event.chapterId}" is not a declared chapter reference`,
        );
      }
      events.push(event);
    }
  }

  const segments: WalkthroughNarrativeSegment[] = [];
  const segmentValues = checker.arrayField(
    root,
    '',
    'segments',
    true,
    1,
    WALKTHROUGH_NARRATIVE_LIMITS.maxSegments,
  );
  if (segmentValues !== undefined) {
    const seen = new Map<string, string>();
    for (const [index, value] of segmentValues.entries()) {
      const path = jsonPointerIndex('/segments', index);
      const segment = narrativeSegment(checker, value, path);
      if (segment.id !== '') {
        const existing = seen.get(segment.id);
        if (existing !== undefined) {
          checker.report(
            WalkthroughIssueCode.duplicateId,
            jsonPointerChild(path, 'id'),
            `segment id "${segment.id}" is already declared at ${existing}`,
          );
        } else {
          seen.set(segment.id, jsonPointerChild(path, 'id'));
        }
      }
      segments.push(segment);
    }
  }

  checkNarrativeLocalReferences(checker, {
    chapterRefs,
    events,
    segments,
  });

  return {
    schemaVersion: '1',
    scenarioId,
    revision,
    locale,
    fallbackLocale,
    messageCatalogues,
    chapterRefs,
    actors,
    assets,
    segments,
    events,
  };
}

function catalogueReference(
  checker: NarrativeChecker,
  value: WalkthroughJson,
  path: string,
): WalkthroughCatalogueReference {
  if (value.kind !== 'object') {
    checker.report(
      WalkthroughIssueCode.invalidType,
      path,
      'must be a JSON object',
    );
    return { locale: '', path: '', sha256: '', bytes: '' };
  }
  checker.rejectUnknown(value, path, CATALOGUE_REFERENCE_FIELDS);
  return {
    locale: checker.authoredLocale(value, path, 'locale', true),
    path: checker.assetPath(value, path, 'path', true),
    sha256: checker.lowerDigest(value, path, 'sha256', true),
    bytes: checker.positiveInteger(value, path, 'bytes', true),
  };
}

function narrativeSegment(
  checker: NarrativeChecker,
  value: WalkthroughJson,
  path: string,
): WalkthroughNarrativeSegment {
  if (value.kind !== 'object') {
    checker.report(
      WalkthroughIssueCode.invalidType,
      path,
      'must be a JSON object',
    );
    return {
      id: '',
      chapterId: '',
      stepId: '',
      eventIds: [],
      prerequisiteContextEventIds: [],
    };
  }
  checker.rejectUnknown(value, path, SEGMENT_FIELDS);
  return {
    id: checker.requiredId(value, path, 'id'),
    chapterId: checker.requiredId(value, path, 'chapterId'),
    stepId: checker.requiredId(value, path, 'stepId'),
    eventIds: checker.idArray(
      value,
      path,
      'eventIds',
      true,
      0,
      WALKTHROUGH_NARRATIVE_LIMITS.maxEvents,
    ),
    prerequisiteContextEventIds: checker.idArray(
      value,
      path,
      'prerequisiteContextEventIds',
      true,
      0,
      WALKTHROUGH_NARRATIVE_LIMITS.maxEvents,
    ),
  };
}

function narrativeEvent(
  checker: NarrativeChecker,
  value: WalkthroughJson,
  path: string,
): WalkthroughNarrativeEvent {
  if (value.kind !== 'object') {
    checker.report(
      WalkthroughIssueCode.invalidType,
      path,
      'must be a JSON object',
    );
    return { id: '', chapterId: '', type: '' };
  }
  checker.rejectUnknown(value, path, EVENT_FIELDS);
  const id = checker.requiredId(value, path, 'id');
  const chapterId = checker.requiredId(value, path, 'chapterId');
  const typeValue = jsonMember(value, 'type');
  if (typeValue === undefined) {
    checker.report(
      WalkthroughIssueCode.missingField,
      jsonPointerChild(path, 'type'),
      'required field is missing',
    );
    return { id, chapterId, type: '' };
  }
  if (typeValue.kind !== 'string') {
    checker.report(
      WalkthroughIssueCode.invalidType,
      jsonPointerChild(path, 'type'),
      'must be a string',
    );
    return { id, chapterId, type: '' };
  }
  const type = typeValue.value;
  if (!(WALKTHROUGH_NARRATIVE_EVENT_TYPES as readonly string[]).includes(type)) {
    checker.report(
      WalkthroughIssueCode.invalidValue,
      jsonPointerChild(path, 'type'),
      `unknown narrative event type "${type}"`,
    );
    return { id, chapterId, type };
  }
  const payloadValue = jsonMember(value, 'payload');
  if (payloadValue === undefined) {
    checker.report(
      WalkthroughIssueCode.missingField,
      jsonPointerChild(path, 'payload'),
      'required field is missing',
    );
    return { id, chapterId, type };
  }
  const payloadPath = jsonPointerChild(path, 'payload');
  if (payloadValue.kind !== 'object') {
    checker.report(
      WalkthroughIssueCode.invalidType,
      payloadPath,
      'must be a JSON object',
    );
    return { id, chapterId, type };
  }
  const event: {
    -readonly [K in keyof WalkthroughNarrativeEvent]: WalkthroughNarrativeEvent[K];
  } = { id, chapterId, type };
  narrativePayload(checker, payloadValue, payloadPath, type, event);
  const presentationValue = jsonMember(value, 'presentation');
  if (presentationValue !== undefined) {
    event.presentation = presentation(checker, presentationValue, jsonPointerChild(path, 'presentation'));
  }
  return event;
}

function narrativePayload(
  checker: NarrativeChecker,
  value: WalkthroughJson,
  path: string,
  type: string,
  event: {
    -readonly [K in keyof WalkthroughNarrativeEvent]: WalkthroughNarrativeEvent[K];
  },
): void {
  switch (type) {
    case 'chat.message':
      checker.rejectUnknown(value, path, CHAT_FIELDS);
      event.chatMessage = {
        actorId: checker.requiredId(value, path, 'actorId'),
        messageKey: checker.catalogueKey(value, path, 'messageKey'),
        attachmentIds: checker.idArray(
          value,
          path,
          'attachmentIds',
          true,
          0,
          WALKTHROUGH_NARRATIVE_LIMITS.maxAssets,
        ),
      };
      break;
    case 'detective.create':
    case 'detective.open':
      checker.rejectUnknown(value, path, DETECTIVE_FIELDS);
      event.detective = {
        manifestCaseId: checker.requiredId(value, path, 'manifestCaseId'),
      };
      break;
    case 'evidence.reveal':
      checker.rejectUnknown(value, path, EVIDENCE_FIELDS);
      event.evidenceReveal = { assetId: checker.requiredId(value, path, 'assetId') };
      break;
    case 'challenge.prompt':
      checker.rejectUnknown(value, path, PROMPT_FIELDS);
      event.challengePrompt = { stepId: checker.requiredId(value, path, 'stepId') };
      break;
    case 'challenge.await_validation':
      checker.rejectUnknown(value, path, AWAIT_FIELDS);
      event.challengeAwaitValidation = {
        stepId: checker.requiredId(value, path, 'stepId'),
        checkpointId: checker.requiredId(value, path, 'checkpointId'),
      };
      break;
    case 'check.run': {
      checker.rejectUnknown(value, path, CHECK_RUN_FIELDS);
      const referenceAssisted = checker.requiredBool(value, path, 'referenceAssisted');
      event.checkRun = {
        checkId: checker.requiredText(value, path, 'checkId'),
        referenceOutcome: checker.outcome(value, path, 'referenceOutcome'),
        referenceAssisted: referenceAssisted ?? false,
      };
      break;
    }
    case 'postmortem.recommend':
      checker.rejectUnknown(value, path, POSTMORTEM_FIELDS);
      event.postmortemRecommend = {
        proposalId: checker.requiredId(value, path, 'proposalId'),
      };
      break;
    case 'camera.focus':
      checker.rejectUnknown(value, path, CAMERA_FIELDS);
      event.cameraFocus = { targetId: checker.requiredId(value, path, 'targetId') };
      break;
    case 'branch':
      checker.rejectUnknown(value, path, BRANCH_FIELDS);
      event.branch = {
        stepId: checker.requiredId(value, path, 'stepId'),
        checkpointId: checker.requiredId(value, path, 'checkpointId'),
        outcome: checker.outcome(value, path, 'outcome'),
        assisted: checker.requiredBool(value, path, 'assisted') ?? false,
        targetEventId: checker.requiredId(value, path, 'targetEventId'),
      };
      break;
    case 'checkpoint':
      checker.rejectUnknown(value, path, CHECKPOINT_FIELDS);
      event.checkpoint = { stateKey: checker.requiredId(value, path, 'stateKey') };
      break;
    default:
      break;
  }
}

function presentation(
  checker: NarrativeChecker,
  value: WalkthroughJson,
  path: string,
): WalkthroughPresentation {
  if (value.kind !== 'object') {
    checker.report(
      WalkthroughIssueCode.invalidType,
      path,
      'must be a JSON object',
    );
    return {
      delayBeforeMs: 0,
      pauseAfterMs: 0,
      typingSpeedPreset: 'natural',
      typingCharsPerSecond: 0,
      typingIndicator: false,
      transition: 'none',
      cameraTargetId: '',
    };
  }
  checker.rejectUnknown(value, path, PRESENTATION_FIELDS);
  let typingSpeedPreset: 'natural' | 'fast' | 'deliberate' | '' = 'natural';
  let typingCharsPerSecond = 0;
  const speedValue = jsonMember(value, 'typingSpeed');
  if (speedValue !== undefined) {
    const speedPath = jsonPointerChild(path, 'typingSpeed');
    if (speedValue.kind === 'string') {
      if (
        speedValue.value === 'natural' ||
        speedValue.value === 'fast' ||
        speedValue.value === 'deliberate'
      ) {
        typingSpeedPreset = speedValue.value;
      } else {
        checker.report(
          WalkthroughIssueCode.invalidValue,
          speedPath,
          'typingSpeed must be natural, fast, deliberate or 5-200 characters per second',
        );
      }
    } else if (speedValue.kind === 'number') {
      if (!CANONICAL_INTEGER_PATTERN.test(speedValue.lexeme)) {
        checker.report(
          WalkthroughIssueCode.invalidValue,
          speedPath,
          'typingSpeed must be an integer 5-200',
        );
      } else {
        const parsed = Number(speedValue.lexeme);
        if (
          !Number.isInteger(parsed) ||
          parsed < WALKTHROUGH_NARRATIVE_LIMITS.minTypingCharsPerSecond ||
          parsed > WALKTHROUGH_NARRATIVE_LIMITS.maxTypingCharsPerSecond
        ) {
          checker.report(
            WalkthroughIssueCode.invalidValue,
            speedPath,
            'typingSpeed must be an integer 5-200',
          );
        } else {
          typingSpeedPreset = '';
          typingCharsPerSecond = parsed;
        }
      }
    } else {
      checker.report(
        WalkthroughIssueCode.invalidType,
        speedPath,
        'typingSpeed must be a string or an integer',
      );
    }
  }
  const indicator = checker.boolField(value, path, 'typingIndicator', false);
  let transition: 'none' | 'fade' = 'none';
  const transitionValue = jsonMember(value, 'transition');
  if (transitionValue !== undefined) {
    const transitionPath = jsonPointerChild(path, 'transition');
    if (transitionValue.kind !== 'string') {
      checker.report(
        WalkthroughIssueCode.invalidType,
        transitionPath,
        'must be a string',
      );
    } else if (
      transitionValue.value === 'none' ||
      transitionValue.value === 'fade'
    ) {
      transition = transitionValue.value;
    } else {
      checker.report(
        WalkthroughIssueCode.invalidValue,
        transitionPath,
        'transition must be none or fade',
      );
    }
  }
  return {
    delayBeforeMs: checker.boundedInteger(
      value,
      path,
      'delayBeforeMs',
      0,
      WALKTHROUGH_NARRATIVE_LIMITS.maxPresentationDelayMs,
    ),
    pauseAfterMs: checker.boundedInteger(
      value,
      path,
      'pauseAfterMs',
      0,
      WALKTHROUGH_NARRATIVE_LIMITS.maxPresentationDelayMs,
    ),
    typingSpeedPreset,
    typingCharsPerSecond,
    typingIndicator: indicator ?? false,
    transition,
    cameraTargetId: checker.optionalId(value, path, 'cameraTargetId'),
  };
}

function checkNarrativeLocalReferences(
  checker: NarrativeChecker,
  sidecar: {
    readonly chapterRefs: readonly string[];
    readonly events: readonly WalkthroughNarrativeEvent[];
    readonly segments: readonly WalkthroughNarrativeSegment[];
  },
): void {
  const eventIndex = new Map<string, number>();
  const eventChapter = new Map<string, string>();
  for (const [index, event] of sidecar.events.entries()) {
    if (event.id === '') continue;
    if (!eventIndex.has(event.id)) {
      eventIndex.set(event.id, index);
      eventChapter.set(event.id, event.chapterId);
    }
  }
  const chapterRefs = new Set(sidecar.chapterRefs);
  for (const [segmentIndex, segment] of sidecar.segments.entries()) {
    const segmentPath = jsonPointerIndex('/segments', segmentIndex);
    if (segment.chapterId !== '' && !chapterRefs.has(segment.chapterId)) {
      checker.report(
        WalkthroughIssueCode.invalidReference,
        jsonPointerChild(segmentPath, 'chapterId'),
        `segment chapter "${segment.chapterId}" is not a declared chapter reference`,
      );
    }
    const seen = new Set<string>();
    let firstNormal = -1;
    for (const eventId of segment.eventIds) {
      const index = eventIndex.get(eventId);
      if (index !== undefined && (firstNormal === -1 || index < firstNormal)) {
        firstNormal = index;
      }
    }
    for (const [eventIndexInSegment, eventId] of segment.eventIds.entries()) {
      const eventPath = jsonPointerIndex(
        jsonPointerChild(segmentPath, 'eventIds'),
        eventIndexInSegment,
      );
      if (seen.has(eventId)) {
        checker.report(
          WalkthroughIssueCode.duplicateId,
          eventPath,
          `event reference "${eventId}" is repeated in this segment`,
        );
      }
      seen.add(eventId);
      const index = eventIndex.get(eventId);
      if (index === undefined) {
        checker.report(
          WalkthroughIssueCode.invalidReference,
          eventPath,
          `event reference "${eventId}" does not resolve`,
        );
        continue;
      }
      if (eventChapter.get(eventId) !== segment.chapterId) {
        checker.report(
          WalkthroughIssueCode.invalidReference,
          eventPath,
          `event "${eventId}" belongs to chapter "${eventChapter.get(eventId) ?? ''}", not the segment chapter "${segment.chapterId}"`,
        );
      }
      const branch = sidecar.events[index]?.branch;
      if (branch !== undefined) {
        const targetIndex = segment.eventIds.indexOf(branch.targetEventId);
        if (targetIndex < 0 || targetIndex <= eventIndexInSegment) {
          checker.report(
            WalkthroughIssueCode.invalidReference,
            jsonPointerChild(
              jsonPointerChild(jsonPointerIndex('/events', index), 'payload'),
              'targetEventId',
            ),
            `branch target "${branch.targetEventId}" must be a later event in the same segment`,
          );
        }
      }
    }
    const prerequisites = new Set<string>();
    for (const [prerequisiteIndex, eventId] of segment.prerequisiteContextEventIds.entries()) {
      const prerequisitePath = jsonPointerIndex(
        jsonPointerChild(segmentPath, 'prerequisiteContextEventIds'),
        prerequisiteIndex,
      );
      if (prerequisites.has(eventId)) {
        checker.report(
          WalkthroughIssueCode.duplicateId,
          prerequisitePath,
          `prerequisite context event "${eventId}" is repeated in this segment`,
        );
      }
      prerequisites.add(eventId);
      const index = eventIndex.get(eventId);
      if (index === undefined) {
        checker.report(
          WalkthroughIssueCode.invalidReference,
          prerequisitePath,
          `prerequisite context event "${eventId}" does not resolve`,
        );
        continue;
      }
      if (firstNormal >= 0 && index >= firstNormal) {
        checker.report(
          WalkthroughIssueCode.invalidReference,
          prerequisitePath,
          `prerequisite context event "${eventId}" must be declared earlier than the segment's events`,
        );
      }
    }
  }
}

export function narrativeSidecarProjection(
  sidecar: WalkthroughNarrativeSidecar,
): Record<string, unknown> {
  return {
    schemaVersion: sidecar.schemaVersion,
    scenarioId: sidecar.scenarioId,
    revision: sidecar.revision,
    locale: sidecar.locale,
    fallbackLocale: sidecar.fallbackLocale,
    messageCatalogues: sidecar.messageCatalogues.map((ref) => ({
      locale: ref.locale,
      path: ref.path,
      sha256: ref.sha256,
      bytes: ref.bytes,
    })),
    chapterRefs: [...sidecar.chapterRefs],
    actors: sidecar.actors.map((actor) => ({ id: actor.id, name: actor.name })),
    assets: sidecar.assets.map((asset) => ({
      id: asset.id,
      mediaType: asset.mediaType,
      path: asset.path,
      sha256: asset.sha256,
      bytes: asset.bytes,
    })),
    segments: sidecar.segments.map((segment) => ({
      id: segment.id,
      chapterId: segment.chapterId,
      stepId: segment.stepId,
      eventIds: [...segment.eventIds],
      prerequisiteContextEventIds: [...segment.prerequisiteContextEventIds],
    })),
    events: sidecar.events.map(projectNarrativeEvent),
  };
}

export function projectNarrativeEvent(
  event: WalkthroughNarrativeEvent,
): Record<string, unknown> {
  const projected: Record<string, unknown> = {
    id: event.id,
    chapterId: event.chapterId,
    type: event.type,
  };
  switch (event.type) {
    case 'chat.message':
      projected['payload'] = event.chatMessage === undefined
        ? null
        : {
            actorId: event.chatMessage.actorId,
            messageKey: event.chatMessage.messageKey,
            attachmentIds: [...event.chatMessage.attachmentIds],
          };
      break;
    case 'detective.create':
    case 'detective.open':
      projected['payload'] = event.detective === undefined
        ? null
        : { manifestCaseId: event.detective.manifestCaseId };
      break;
    case 'evidence.reveal':
      projected['payload'] = event.evidenceReveal === undefined
        ? null
        : { assetId: event.evidenceReveal.assetId };
      break;
    case 'challenge.prompt':
      projected['payload'] = event.challengePrompt === undefined
        ? null
        : { stepId: event.challengePrompt.stepId };
      break;
    case 'challenge.await_validation':
      projected['payload'] = event.challengeAwaitValidation === undefined
        ? null
        : {
            stepId: event.challengeAwaitValidation.stepId,
            checkpointId: event.challengeAwaitValidation.checkpointId,
          };
      break;
    case 'check.run':
      projected['payload'] = event.checkRun === undefined
        ? null
        : {
            checkId: event.checkRun.checkId,
            referenceOutcome: event.checkRun.referenceOutcome,
            referenceAssisted: event.checkRun.referenceAssisted,
          };
      break;
    case 'postmortem.recommend':
      projected['payload'] = event.postmortemRecommend === undefined
        ? null
        : { proposalId: event.postmortemRecommend.proposalId };
      break;
    case 'camera.focus':
      projected['payload'] = event.cameraFocus === undefined
        ? null
        : { targetId: event.cameraFocus.targetId };
      break;
    case 'branch':
      projected['payload'] = event.branch === undefined
        ? null
        : {
            stepId: event.branch.stepId,
            checkpointId: event.branch.checkpointId,
            outcome: event.branch.outcome,
            assisted: event.branch.assisted,
            targetEventId: event.branch.targetEventId,
          };
      break;
    case 'checkpoint':
      projected['payload'] = event.checkpoint === undefined
        ? null
        : { stateKey: event.checkpoint.stateKey };
      break;
    default:
      projected['payload'] = null;
      break;
  }
  projected['presentation'] =
    event.presentation === undefined
      ? null
      : {
          delayBeforeMs: event.presentation.delayBeforeMs,
          pauseAfterMs: event.presentation.pauseAfterMs,
          typingSpeed:
            event.presentation.typingSpeedPreset !== ''
              ? event.presentation.typingSpeedPreset
              : event.presentation.typingCharsPerSecond,
          typingIndicator: event.presentation.typingIndicator,
          transition: event.presentation.transition,
          cameraTargetId: event.presentation.cameraTargetId,
        };
  return projected;
}
