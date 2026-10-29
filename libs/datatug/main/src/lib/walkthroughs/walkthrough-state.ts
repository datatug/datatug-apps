/**
 * The ordinary `datatug-walkthrough/1` tab-local runtime state: the one
 * tab-wide active pointer and one bounded progress record per namespace,
 * exact declaring project and walkthrough ID.
 *
 * This module is pure framework-free state management. It does not navigate,
 * subscribe to activity, decide whether a condition holds, choose a capture
 * value, publish analytics, reset boards by itself, or write project data.
 * Completion and skip are explicit owner requests; publishing activity never
 * changes progress.
 *
 * Persistence is `sessionStorage`-shaped (memory fallback) through the shared
 * `BoundedTabStore` of `@datatug/product-profiles/tab-runtime`. The browser
 * acquisition stays with the caller. Reconstructing persisted progress is
 * strict: unknown fields, invalid scalar cells, invalid record identities,
 * oversized maps and unsupported `/2` records are rejected, never silently
 * migrated as `/1`.
 */
import {
  BOUNDED_TAB_MEMORY_WARNING,
  BoundedTabStore,
  utf8ByteLength,
  type BoundedTabRemoveReason,
  type BoundedTabWriteReason,
  type TabStoragePort,
} from '@datatug/product-profiles/tab-runtime';
import type { IProjectRef } from '../core/project-context';
import { isValidProjectRef } from '../core/project-context';
import type { WalkthroughScalar } from './walkthrough-contract';
import { sha256Hex } from './walkthrough-digest';

export const WALKTHROUGH_STATE_NAMESPACE = 'datatug-walkthrough/1';
export const WALKTHROUGH_STATE_VERSION = 1;

/**
 * The authored format whose progress is being admitted. `/1` keeps its exact
 * record identity and same-ID migration; `/2` uses a distinct record kind in
 * the bounded `/2` tab namespace and never migrates old credit.
 */
export type WalkthroughProgressFormat = '1' | '2';

/** Tab-wide active pointer key. */
export const WALKTHROUGH_ACTIVE_POINTER_KEY = JSON.stringify([
  'datatug-walkthrough/1',
  'active-pointer',
]);

/**
 * Bounds below are independent of the 64 KiB declaration budget. They limit
 * this tab record, never authored content.
 *
 * - The complete serialized progress record: 32 KiB.
 * - The active pointer: 4 KiB.
 * - Step IDs retained in one record: the declaration's 200-step maximum.
 * - Capture names per record: 32.
 * - Cells in one selected-record key or row map: 64 each.
 * - Text in one captured scalar or incident identity: 4,096 characters.
 * - Emitted-event deduplication keys per record: 256.
 * - Records in this namespace per tab: 32 (including the pointer record), with
 *   a 256 KiB total budget. The shared store refuses, never truncates, a new
 *   record past either bound.
 */
export const WALKTHROUGH_STATE_MAX_PROGRESS_BYTES = 32 * 1024;
export const WALKTHROUGH_STATE_MAX_POINTER_BYTES = 4 * 1024;
export const WALKTHROUGH_STATE_MAX_STEP_IDS = 200;
export const WALKTHROUGH_STATE_MAX_CAPTURES = 32;
export const WALKTHROUGH_STATE_MAX_MAP_CELLS = 64;
export const WALKTHROUGH_STATE_MAX_TEXT_CHARS = 4_096;
export const WALKTHROUGH_STATE_MAX_EVENT_KEYS = 256;
export const WALKTHROUGH_STATE_MAX_ID_CHARS = 48;
export const WALKTHROUGH_STATE_MAX_FIELD_CHARS = 128;
export const WALKTHROUGH_STATE_MAX_RETAINED_RECORDS = 32;
export const WALKTHROUGH_STATE_MAX_TOTAL_BYTES = 256 * 1024;

export const WALKTHROUGH_STATE_REJECTED_WARNING =
  'Stored walkthrough state did not match the ordinary walkthrough format and was discarded.';

/**
 * The separate bounded tab namespace of one `/2` training session. It is
 * deliberately not `/1` progress: narrative position, presentation choices and
 * the bounded evidence of a consumed native attempt are pinned to the exact
 * declaration/narrative/package/source bytes that produced them, so a pin
 * change can never resume an older story under newer content.
 *
 * Only this tab's sessionStorage (memory fallback) holds it. It never holds a
 * credential, token, SQL, rows, evidence bytes or a learner result beyond the
 * opaque attempt identity and its authoritative outcome.
 */
export const WALKTHROUGH_TRAINING_STATE_NAMESPACE = 'datatug-walkthrough/2';
export const WALKTHROUGH_TRAINING_STATE_VERSION = 1;

export type WalkthroughProgressNamespace =
  | typeof WALKTHROUGH_STATE_NAMESPACE
  | typeof WALKTHROUGH_TRAINING_STATE_NAMESPACE;

export const WALKTHROUGH_TRAINING_STATE_MAX_BYTES = 16 * 1024;
export const WALKTHROUGH_TRAINING_STATE_MAX_COMPLETIONS = 32;
export const WALKTHROUGH_TRAINING_ATTEMPT_ID_PATTERN =
  /^[\x20-\x7e]{1,128}$/u;
export const WALKTHROUGH_TRAINING_STATE_PIN_MISMATCH_WARNING =
  'Stored training progress belongs to different pinned content and was discarded.';

export type WalkthroughTrainingPresentationMode = 'play' | 'watch';
export type WalkthroughTrainingSpeed = 0.5 | 1 | 2 | 4;
/**
 * The visitor's typing-rate choice. `authored` keeps each event's declared
 * preset; the others override the characters-per-second rate for this tab only.
 * It is a presentation preference and never changes content or completion.
 */
export type WalkthroughTrainingTypingPreset =
  | 'authored'
  | 'natural'
  | 'fast'
  | 'deliberate';
export const WALKTHROUGH_TRAINING_TYPING_PRESETS = Object.freeze([
  'authored',
  'natural',
  'fast',
  'deliberate',
] as const);

/** One exact immutable input identity this tab record belongs to. */
export interface WalkthroughTrainingPins {
  readonly contentPin:
    | { readonly kind: 'git'; readonly commit: string }
    | { readonly kind: 'digest'; readonly sha256: string };
  readonly declarationSha256: string;
  readonly narrativeSha256: string;
  readonly trainingPackageSha256: string;
}

/**
 * Bounded evidence of one consumed whole-challenge validation. It carries the
 * opaque execution-owned attempt identity and its own submission generation so
 * a revisit can re-verify the identical wait without resubmitting.
 */
export interface WalkthroughTrainingCompletion {
  readonly chapterId: string;
  readonly challengeStepId: string;
  readonly challengeId: string;
  readonly challengeRevision: string;
  readonly checkpointId: string;
  readonly attemptId: string;
  readonly submissionGeneration: string;
  readonly outcome: 'passed';
  readonly complete: true;
  /**
   * Whether the accepted native attempt declared assistance. Absent on records
   * written before this field existed; those stay `unknown`, never `false`.
   */
  readonly assisted?: boolean;
}

/** Where this dialogue segment was left, and the visitor's presentation choices. */
export interface WalkthroughTrainingPresentation {
  readonly chapterId: string;
  readonly stepId: string;
  readonly segmentId: string;
  /** Inclusive Chatwright timeline index inside that segment. */
  readonly cursor: number;
  readonly timelineStartIndex: number;
  readonly timelineEndIndex: number;
  readonly mode: WalkthroughTrainingPresentationMode;
  readonly speed: WalkthroughTrainingSpeed;
  readonly reducedMotion: boolean;
  /** Absent on older records, which keep the authored typing preset. */
  readonly typingPreset?: WalkthroughTrainingTypingPreset;
}

export interface WalkthroughTrainingState {
  readonly namespace: typeof WALKTHROUGH_TRAINING_STATE_NAMESPACE;
  readonly version: typeof WALKTHROUGH_TRAINING_STATE_VERSION;
  readonly declaringProject: IProjectRef;
  readonly walkthroughId: string;
  readonly pins: WalkthroughTrainingPins;
  /** Tab-local authority epoch restored with this record; positive integer. */
  readonly authorityGeneration: string;
  readonly presentation?: WalkthroughTrainingPresentation;
  readonly completions: readonly WalkthroughTrainingCompletion[];
}

export interface WalkthroughTrainingStateInput {
  readonly declaringProject: IProjectRef;
  readonly walkthroughId: string;
  readonly pins: WalkthroughTrainingPins;
}

export type WalkthroughTrainingStateOpenStatus =
  | 'fresh'
  | 'restored'
  | 'discarded';

export interface WalkthroughTrainingStateOpen {
  readonly status: WalkthroughTrainingStateOpenStatus;
  readonly state: WalkthroughTrainingState;
  readonly persisted: boolean;
  readonly warning?: string;
}

const ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,47}$/u;
const REVISION_PATTERN = /^[0-9a-f]{64}$/u;
const JSON_NUMBER_PATTERN =
  /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?$/u;
const PROJECT_FIELDS = [
  'storeId',
  'projectId',
  'spaceID',
  'projectApi',
  'branch',
];
const POINTER_FIELDS = new Set([
  'declaringProject',
  'walkthroughId',
  'chapterId',
  'mode',
  'resolvedProject',
]);
const PROGRESS_FIELDS = new Set([
  'namespace',
  'version',
  'declaringProject',
  'walkthroughId',
  'revision',
  'cursor',
  'completed',
  'skipped',
  'captures',
  'emittedEventKeys',
]);
const SCALAR_KINDS = new Set(['null', 'boolean', 'number', 'string']);

export type WalkthroughMode = 'guided' | 'explore';

export interface WalkthroughActivePointer {
  readonly declaringProject: IProjectRef;
  readonly walkthroughId: string;
  readonly chapterId: string;
  readonly mode: WalkthroughMode;
  readonly resolvedProject: IProjectRef;
}

export interface WalkthroughIncidentCaptureValue {
  readonly storeId: string;
  readonly incidentId: string;
}

export interface WalkthroughRecordTableIdentity {
  readonly kind: 'table';
  readonly source: string;
  readonly table: string;
}

export interface WalkthroughRecordQueryIdentity {
  readonly kind: 'query';
  readonly queryId: string;
}

/** A selected record belongs to a table or a saved query's results, never both. */
export type WalkthroughRecordIdentity =
  | WalkthroughRecordTableIdentity
  | WalkthroughRecordQueryIdentity;

export interface WalkthroughRecordSnapshot {
  readonly identity: WalkthroughRecordIdentity;
  /** Column → value of the record key. */
  readonly key: Readonly<Record<string, WalkthroughScalar>>;
  /** Field → value of the selected row; local only. */
  readonly row: Readonly<Record<string, WalkthroughScalar>>;
}

export type WalkthroughCapture =
  | {
      readonly kind: 'scalar';
      readonly name: string;
      readonly value: WalkthroughScalar;
    }
  | {
      readonly kind: 'incident';
      readonly name: string;
      readonly value: WalkthroughIncidentCaptureValue;
    }
  | {
      readonly kind: 'record';
      readonly name: string;
      readonly value: WalkthroughRecordSnapshot;
    };

export interface WalkthroughProgress {
  readonly namespace: WalkthroughProgressNamespace;
  readonly version: typeof WALKTHROUGH_STATE_VERSION;
  readonly declaringProject: IProjectRef;
  readonly walkthroughId: string;
  /**
   * `/1`: SHA-256 of the declaration bytes this record was last reconciled
   * with. `/2`: the private digest of the exact four training pins this record
   * belongs to, so the record itself carries the identity that invalidates it.
   */
  readonly revision: string;
  /** Current step ID, or null only when no declared step remains unconsumed. */
  readonly cursor: string | null;
  readonly completed: readonly string[];
  readonly skipped: readonly string[];
  readonly captures: readonly WalkthroughCapture[];
  readonly emittedEventKeys: readonly string[];
}

export type WalkthroughStateWriteReason =
  | 'invalid'
  | 'too-large'
  | 'unknown-step'
  | 'bound'
  | 'no-change'
  | BoundedTabWriteReason;

export interface WalkthroughStateWriteResult {
  readonly applied: boolean;
  readonly persisted: boolean;
  readonly reason?: WalkthroughStateWriteReason;
  readonly warning?: string;
}

declare const WALKTHROUGH_PROGRESS_TOKEN_BRAND: unique symbol;

/**
 * Opaque per-handle authority for one batch proposal. It is an object identity
 * owned by exactly one `WalkthroughProgressStore` instance: callers may hold
 * and pass it back, never construct, inspect, serialize or put it in a URL.
 * Every applied mutation rotates it, so a proposal derived from superseded
 * progress is refused even by the handle that produced it.
 */
export interface WalkthroughProgressToken {
  readonly [WALKTHROUGH_PROGRESS_TOKEN_BRAND]: true;
}

/** Defensive progress copy plus the token that authorises a batch against it. */
export interface WalkthroughProgressBaseline {
  /** Deep defensive copy; mutating it cannot change the retained state. */
  readonly progress: WalkthroughProgress;
  readonly token: WalkthroughProgressToken;
}

/**
 * One evaluated walkthrough event's complete effect on progress: the step IDs
 * it completes plus the captures it sets. The caller decides eligibility; this
 * store only validates the whole proposal and applies it as one mutation.
 */
export interface WalkthroughProgressBatch {
  /** Step IDs to complete together in one commit. */
  readonly completed: readonly string[];
  /** Captures to set or replace by name; unmentioned captures are retained. */
  readonly captures: readonly WalkthroughCapture[];
}

export type WalkthroughPointerRead =
  | {
      readonly status: 'found';
      readonly pointer: WalkthroughActivePointer;
      /** Present when the pointer exists only in this tab realm's memory. */
      readonly warning?: string;
    }
  | { readonly status: 'missing'; readonly warning?: string }
  | {
      readonly status: 'rejected';
      readonly warning: string;
      readonly removed: boolean;
    };

export interface WalkthroughProgressOpenInput {
  readonly declaringProject: IProjectRef;
  readonly walkthroughId: string;
  /** SHA-256 of the exact current declaration bytes (`/1` record identity). */
  readonly revision: string;
  /** Ordered step IDs of the declaration (or the chapter being opened). */
  readonly stepIds: readonly string[];
  /** Authored format that owns this admission; `/1` when omitted. */
  readonly format?: WalkthroughProgressFormat;
  /**
   * Exact training pins the `/2` record belongs to. Required for `/2` and
   * refused for `/1`: the `/2` record is self-pinned, so the same declaration
   * bytes under a different content, narrative or package pin cannot restore
   * older credit even when the separate `/2` session record is absent.
   */
  readonly pins?: WalkthroughTrainingPins;
}

export type WalkthroughProgressOpenStatus =
  | 'fresh'
  | 'restored'
  | 'migrated'
  /** `/2` pin/declaration change: old same-ID credit is dropped, not migrated. */
  | 'discarded'
  | 'rejected';

export interface WalkthroughProgressOpenResult {
  readonly status: WalkthroughProgressOpenStatus;
  /** Defensive copy; mutating it cannot change the retained state. */
  readonly progress: WalkthroughProgress;
  /** Captures dropped because the declaration revision changed. */
  readonly discardedCaptures: number;
  /** Step IDs dropped because the new declaration no longer declares them. */
  readonly discardedStepIds: readonly string[];
  /** `false` when the reconciled state could not be made durable. */
  readonly persisted: boolean;
  readonly warning?: string;
}

export interface WalkthroughRestartInput {
  readonly declaringProject: IProjectRef;
  readonly walkthroughId: string;
  /** Authored format whose progress this reset clears; `/1` when omitted. */
  readonly format?: WalkthroughProgressFormat;
  /** Boards named by this walkthrough's board-action steps. */
  readonly boardIds?: readonly string[];
  /** The caller's explicit board-session reset, in this tab only. */
  readonly resetBoardSession?: (boardId: string) => void;
}

export interface WalkthroughRestartResult {
  readonly progressRemoved: boolean;
  readonly pointerRemoved: boolean;
  readonly boardIds: readonly string[];
  readonly failedBoardIds: readonly string[];
  readonly persisted: boolean;
  readonly progressReason?: BoundedTabRemoveReason;
  readonly warning?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function hasOnlyKeys(
  value: Record<string, unknown>,
  allowed: ReadonlySet<string>,
): boolean {
  return Object.keys(value).every((key) => allowed.has(key));
}

function boundedText(
  value: unknown,
  maxChars: number,
  allowEmpty = false,
): string | undefined {
  if (typeof value !== 'string') return undefined;
  if (!allowEmpty && value.length === 0) return undefined;
  if (value.length > maxChars) return undefined;
  return value;
}

function parseProject(value: unknown): IProjectRef | undefined {
  if (!isRecord(value)) return undefined;
  if (Object.keys(value).some((key) => !PROJECT_FIELDS.includes(key)))
    return undefined;
  const storeId = boundedText(value['storeId'], 128);
  const projectId = boundedText(value['projectId'], 128);
  const spaceID =
    value['spaceID'] === undefined
      ? undefined
      : boundedText(value['spaceID'], 128);
  const branch =
    value['branch'] === undefined
      ? undefined
      : boundedText(value['branch'], 256);
  const projectApi = value['projectApi'];
  if (!storeId || !projectId) return undefined;
  if (value['spaceID'] !== undefined && !spaceID) return undefined;
  if (value['branch'] !== undefined && !branch) return undefined;
  if (
    projectApi !== undefined &&
    projectApi !== 'cloud' &&
    projectApi !== 'local'
  )
    return undefined;
  const project: IProjectRef = {
    storeId,
    projectId,
    ...(spaceID === undefined ? {} : { spaceID }),
    ...(projectApi === undefined ? {} : { projectApi }),
    ...(branch === undefined ? {} : { branch }),
  };
  return isValidProjectRef(project) ? project : undefined;
}
function sameProject(
  left: IProjectRef,
  right: IProjectRef,
): boolean {
  return (
    left.storeId === right.storeId &&
    left.projectId === right.projectId &&
    left.spaceID === right.spaceID &&
    left.projectApi === right.projectApi &&
    left.branch === right.branch
  );
}

function cloneProject(project: IProjectRef): IProjectRef {
  return {
    storeId: project.storeId,
    projectId: project.projectId,
    ...(project.spaceID === undefined ? {} : { spaceID: project.spaceID }),
    ...(project.projectApi === undefined
      ? {}
      : { projectApi: project.projectApi }),
    ...(project.branch === undefined ? {} : { branch: project.branch }),
  };
}

function projectKey(project: IProjectRef): readonly unknown[] {
  return [
    project.storeId,
    project.projectId,
    project.spaceID ?? null,
    project.projectApi ?? null,
    project.branch ?? null,
  ];
}

/**
 * Storage key of one progress record: namespace, exact project, walkthrough.
 * `/1` keeps its exact key. `/2` uses a distinct `progress` record kind in the
 * bounded `/2` tab namespace, separate from its `session` record.
 */
export function walkthroughProgressKey(
  declaringProject: IProjectRef,
  walkthroughId: string,
  format: WalkthroughProgressFormat = '1',
): string {
  return JSON.stringify(
    format === '2'
      ? [
          WALKTHROUGH_TRAINING_STATE_NAMESPACE,
          'progress',
          projectKey(declaringProject),
          walkthroughId,
        ]
      : [
          WALKTHROUGH_STATE_NAMESPACE,
          'progress',
          projectKey(declaringProject),
          walkthroughId,
        ],
  );
}

function hasUnpairedSurrogate(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const unit = value.charCodeAt(index);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
      index += 1;
    } else if (unit >= 0xdc00 && unit <= 0xdfff) {
      return true;
    }
  }
  return false;
}

function parseScalar(value: unknown): WalkthroughScalar | undefined {
  if (!isRecord(value)) return undefined;
  const kind = value['kind'];
  if (typeof kind !== 'string' || !SCALAR_KINDS.has(kind)) return undefined;
  switch (kind) {
    case 'null':
      return Object.keys(value).length === 1 ? { kind: 'null' } : undefined;
    case 'boolean':
      return Object.keys(value).length === 2 &&
        typeof value['value'] === 'boolean'
        ? { kind: 'boolean', value: value['value'] }
        : undefined;
    case 'number': {
      const lexeme = value['lexeme'];
      return Object.keys(value).length === 2 &&
        typeof lexeme === 'string' &&
        JSON_NUMBER_PATTERN.test(lexeme)
        ? { kind: 'number', lexeme }
        : undefined;
    }
    case 'string': {
      const text = value['value'];
      return Object.keys(value).length === 2 &&
        typeof text === 'string' &&
        !hasUnpairedSurrogate(text) &&
        Array.from(text).length <= WALKTHROUGH_STATE_MAX_TEXT_CHARS
        ? { kind: 'string', value: text }
        : undefined;
    }
    default:
      return undefined;
  }
}

function cloneScalar(scalar: WalkthroughScalar): WalkthroughScalar {
  switch (scalar.kind) {
    case 'null':
      return { kind: 'null' };
    case 'boolean':
      return { kind: 'boolean', value: scalar.value };
    case 'number':
      return { kind: 'number', lexeme: scalar.lexeme };
    case 'string':
      return { kind: 'string', value: scalar.value };
  }
}

function parseScalarMap(
  value: unknown,
): Readonly<Record<string, WalkthroughScalar>> | undefined {
  if (!isRecord(value)) return undefined;
  const keys = Object.keys(value);
  if (keys.length > WALKTHROUGH_STATE_MAX_MAP_CELLS) return undefined;
  const cells: Record<string, WalkthroughScalar> = {};
  for (const key of keys) {
    if (key.length === 0 || key.length > WALKTHROUGH_STATE_MAX_FIELD_CHARS)
      return undefined;
    const scalar = parseScalar(value[key]);
    if (scalar === undefined) return undefined;
    defineMapCell(cells, key, scalar);
  }
  return cells;
}

/**
 * Own data properties only. Using `defineProperty` keeps a legitimate
 * `__proto__`, `constructor` or `prototype` column as data instead of changing
 * the map's prototype; inherited input is never widened into row data.
 */
function defineMapCell(
  target: Record<string, WalkthroughScalar>,
  key: string,
  scalar: WalkthroughScalar,
): void {
  Object.defineProperty(target, key, {
    value: scalar,
    enumerable: true,
    configurable: true,
    writable: true,
  });
}

function cloneScalarMap(
  map: Readonly<Record<string, WalkthroughScalar>>,
): Record<string, WalkthroughScalar> {
  const copy: Record<string, WalkthroughScalar> = {};
  for (const [key, scalar] of Object.entries(map)) {
    defineMapCell(copy, key, cloneScalar(scalar));
  }
  return copy;
}

function parseRecordIdentity(
  value: unknown,
): WalkthroughRecordIdentity | undefined {
  if (!isRecord(value)) return undefined;
  if (value['kind'] === 'table') {
    if (
      Object.keys(value).length !== 3 ||
      !Object.hasOwn(value, 'source') ||
      !Object.hasOwn(value, 'table')
    )
      return undefined;
    const source = boundedText(value['source'], 128);
    const table = boundedText(value['table'], 128);
    return source && table ? { kind: 'table', source, table } : undefined;
  }
  if (value['kind'] === 'query') {
    if (Object.keys(value).length !== 2) return undefined;
    const queryId = boundedText(value['queryId'], 128);
    return queryId ? { kind: 'query', queryId } : undefined;
  }
  return undefined;
}

function parseRecordSnapshot(
  value: unknown,
): WalkthroughRecordSnapshot | undefined {
  if (!isRecord(value)) return undefined;
  if (
    Object.keys(value).length !== 3 ||
    !Object.hasOwn(value, 'identity') ||
    !Object.hasOwn(value, 'key') ||
    !Object.hasOwn(value, 'row')
  )
    return undefined;
  const identity = parseRecordIdentity(value['identity']);
  const key = parseScalarMap(value['key']);
  const row = parseScalarMap(value['row']);
  return identity && key && row ? { identity, key, row } : undefined;
}

function parseIncidentCapture(
  value: unknown,
): WalkthroughIncidentCaptureValue | undefined {
  if (!isRecord(value) || Object.keys(value).length !== 2) return undefined;
  const storeId = boundedText(value['storeId'], WALKTHROUGH_STATE_MAX_FIELD_CHARS);
  const incidentId = boundedText(
    value['incidentId'],
    WALKTHROUGH_STATE_MAX_FIELD_CHARS,
  );
  return storeId && incidentId ? { storeId, incidentId } : undefined;
}

function captureName(value: unknown): string | undefined {
  return typeof value === 'string' && ID_PATTERN.test(value)
    ? value
    : undefined;
}

function parseCapture(value: unknown): WalkthroughCapture | undefined {
  if (!isRecord(value)) return undefined;
  if (
    Object.keys(value).length !== 3 ||
    !Object.hasOwn(value, 'kind') ||
    !Object.hasOwn(value, 'name') ||
    !Object.hasOwn(value, 'value')
  )
    return undefined;
  const name = captureName(value['name']);
  if (!name) return undefined;
  if (value['kind'] === 'scalar') {
    const scalar = parseScalar(value['value']);
    return scalar ? { kind: 'scalar', name, value: scalar } : undefined;
  }
  if (value['kind'] === 'incident') {
    const incident = parseIncidentCapture(value['value']);
    return incident ? { kind: 'incident', name, value: incident } : undefined;
  }
  if (value['kind'] === 'record') {
    const record = parseRecordSnapshot(value['value']);
    return record ? { kind: 'record', name, value: record } : undefined;
  }
  return undefined;
}

function cloneCapture(capture: WalkthroughCapture): WalkthroughCapture {
  switch (capture.kind) {
    case 'scalar':
      return {
        kind: 'scalar',
        name: capture.name,
        value: cloneScalar(capture.value),
      };
    case 'incident':
      return {
        kind: 'incident',
        name: capture.name,
        value: {
          storeId: capture.value.storeId,
          incidentId: capture.value.incidentId,
        },
      };
    case 'record':
      return {
        kind: 'record',
        name: capture.name,
        value: {
          identity:
            capture.value.identity.kind === 'table'
              ? {
                  kind: 'table',
                  source: capture.value.identity.source,
                  table: capture.value.identity.table,
                }
              : {
                  kind: 'query',
                  queryId: capture.value.identity.queryId,
                },
          key: cloneScalarMap(capture.value.key),
          row: cloneScalarMap(capture.value.row),
        },
      };
  }
}

function cloneProgress(progress: WalkthroughProgress): WalkthroughProgress {
  return {
    namespace: progress.namespace,
    version: progress.version,
    declaringProject: cloneProject(progress.declaringProject),
    walkthroughId: progress.walkthroughId,
    revision: progress.revision,
    cursor: progress.cursor,
    completed: [...progress.completed],
    skipped: [...progress.skipped],
    captures: progress.captures.map(cloneCapture),
    emittedEventKeys: [...progress.emittedEventKeys],
  };
}

function newProgressToken(): WalkthroughProgressToken {
  // The brand is a type-level claim only; authority comes from object identity.
  return Object.freeze({}) as unknown as WalkthroughProgressToken;
}

function sameStepIds(left: readonly string[], right: readonly string[]): boolean {
  return (
    left.length === right.length &&
    left.every((stepId, index) => stepId === right[index])
  );
}

/**
 * Parsed captures share a canonical scalar encoding; map cell order follows the
 * caller's insertion order, so equal encodings imply equal semantics. Any other
 * difference is refused rather than guessed.
 */
function sameCapture(
  left: WalkthroughCapture,
  right: WalkthroughCapture,
): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function captureByName(
  left: WalkthroughCapture,
  right: WalkthroughCapture,
): number {
  return left.name < right.name ? -1 : left.name > right.name ? 1 : 0;
}

function sameCaptures(
  left: readonly WalkthroughCapture[],
  right: readonly WalkthroughCapture[],
): boolean {
  return (
    left.length === right.length &&
    left.every((capture, index) => sameCapture(capture, right[index]))
  );
}

function parseIdArray(
  value: unknown,
): readonly string[] | undefined {
  if (!Array.isArray(value) || value.length > WALKTHROUGH_STATE_MAX_STEP_IDS)
    return undefined;
  const result: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== 'string' || !ID_PATTERN.test(item)) return undefined;
    if (seen.has(item)) return undefined;
    seen.add(item);
    result.push(item);
  }
  return result;
}

function orderedByDeclaration(
  ids: readonly string[],
  stepIds: readonly string[],
): readonly string[] {
  const present = new Set(ids);
  return stepIds.filter((stepId) => present.has(stepId));
}

function firstUnconsumed(
  stepIds: readonly string[],
  completed: readonly string[],
  skipped: readonly string[],
): string | null {
  const consumed = new Set([...completed, ...skipped]);
  return stepIds.find((stepId) => !consumed.has(stepId)) ?? null;
}

function parseProgress(
  raw: string,
  input: WalkthroughProgressOpenInput,
  format: WalkthroughProgressFormat,
): WalkthroughProgress | undefined {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return undefined;
  }
  const namespace =
    format === '2'
      ? WALKTHROUGH_TRAINING_STATE_NAMESPACE
      : WALKTHROUGH_STATE_NAMESPACE;
  const version =
    format === '2'
      ? WALKTHROUGH_TRAINING_STATE_VERSION
      : WALKTHROUGH_STATE_VERSION;
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, PROGRESS_FIELDS) ||
    value['namespace'] !== namespace ||
    value['version'] !== version
  )
    return undefined;
  const declaringProject = parseProject(value['declaringProject']);
  const revision = value['revision'];
  if (
    !declaringProject ||
    !sameProject(declaringProject, input.declaringProject) ||
    value['walkthroughId'] !== input.walkthroughId ||
    typeof revision !== 'string' ||
    !REVISION_PATTERN.test(revision)
  )
    return undefined;
  const cursor = value['cursor'];
  if (
    cursor !== null &&
    (typeof cursor !== 'string' || !ID_PATTERN.test(cursor))
  )
    return undefined;
  const completed = parseIdArray(value['completed']);
  const skipped = parseIdArray(value['skipped']);
  if (!completed || !skipped) return undefined;
  if (completed.some((id) => skipped.includes(id))) return undefined;
  if (
    !Array.isArray(value['captures']) ||
    value['captures'].length > WALKTHROUGH_STATE_MAX_CAPTURES
  )
    return undefined;
  const captures: WalkthroughCapture[] = [];
  const captureNames = new Set<string>();
  for (const item of value['captures']) {
    const capture = parseCapture(item);
    if (!capture || captureNames.has(capture.name)) return undefined;
    captureNames.add(capture.name);
    captures.push(capture);
  }
  if (
    !Array.isArray(value['emittedEventKeys']) ||
    value['emittedEventKeys'].length > WALKTHROUGH_STATE_MAX_EVENT_KEYS
  )
    return undefined;
  const eventKeys: string[] = [];
  const seenEvents = new Set<string>();
  for (const item of value['emittedEventKeys']) {
    if (
      typeof item !== 'string' ||
      item.length === 0 ||
      item.length > 256 ||
      seenEvents.has(item)
    )
      return undefined;
    seenEvents.add(item);
    eventKeys.push(item);
  }
  return {
    namespace,
    version,
    declaringProject,
    walkthroughId: input.walkthroughId,
    revision,
    cursor,
    completed,
    skipped,
    captures,
    emittedEventKeys: eventKeys,
  };
}

export function parseActivePointer(
  value: unknown,
): WalkthroughActivePointer | undefined {
  if (!isRecord(value) || !hasOnlyKeys(value, POINTER_FIELDS))
    return undefined;
  const declaringProject = parseProject(value['declaringProject']);
  const resolvedProject = parseProject(value['resolvedProject']);
  const walkthroughId = value['walkthroughId'];
  const chapterId = value['chapterId'];
  const mode = value['mode'];
  if (
    !declaringProject ||
    !resolvedProject ||
    typeof walkthroughId !== 'string' ||
    !ID_PATTERN.test(walkthroughId) ||
    typeof chapterId !== 'string' ||
    !ID_PATTERN.test(chapterId) ||
    (mode !== 'guided' && mode !== 'explore')
  )
    return undefined;
  return {
    declaringProject,
    walkthroughId,
    chapterId,
    mode,
    resolvedProject,
  };
}

function clonePointer(pointer: WalkthroughActivePointer): WalkthroughActivePointer {
  return {
    declaringProject: cloneProject(pointer.declaringProject),
    walkthroughId: pointer.walkthroughId,
    chapterId: pointer.chapterId,
    mode: pointer.mode,
    resolvedProject: cloneProject(pointer.resolvedProject),
  };
}

function assertOpenInput(input: WalkthroughProgressOpenInput): void {
  const project = parseProject(input.declaringProject);
  if (
    !project ||
    !sameProject(project, input.declaringProject) ||
    !ID_PATTERN.test(input.walkthroughId) ||
    !REVISION_PATTERN.test(input.revision) ||
    (input.format !== undefined &&
      input.format !== '1' &&
      input.format !== '2') ||
    !Array.isArray(input.stepIds) ||
    input.stepIds.length > WALKTHROUGH_STATE_MAX_STEP_IDS
  )
    throw new Error('Invalid walkthrough progress identity.');
  const seen = new Set<string>();
  for (const stepId of input.stepIds) {
    if (typeof stepId !== 'string' || !ID_PATTERN.test(stepId) || seen.has(stepId))
      throw new Error('Invalid walkthrough step catalog.');
    seen.add(stepId);
  }
}

function freshProgress(
  input: WalkthroughProgressOpenInput,
): WalkthroughProgress {
  const format = input.format ?? '1';
  return {
    namespace:
      format === '2'
        ? WALKTHROUGH_TRAINING_STATE_NAMESPACE
        : WALKTHROUGH_STATE_NAMESPACE,
    version:
      format === '2'
        ? WALKTHROUGH_TRAINING_STATE_VERSION
        : WALKTHROUGH_STATE_VERSION,
    declaringProject: cloneProject(input.declaringProject),
    walkthroughId: input.walkthroughId,
    revision: input.revision,
    cursor: input.stepIds[0] ?? null,
    completed: [],
    skipped: [],
    captures: [],
    emittedEventKeys: [],
  };
}

function storeLimits() {
  return {
    maxValueBytes: WALKTHROUGH_STATE_MAX_PROGRESS_BYTES,
    maxEntries: WALKTHROUGH_STATE_MAX_RETAINED_RECORDS,
    maxTotalBytes: WALKTHROUGH_STATE_MAX_TOTAL_BYTES,
  } as const;
}

function trainingStoreLimits() {
  return {
    maxValueBytes: WALKTHROUGH_TRAINING_STATE_MAX_BYTES,
    maxEntries: WALKTHROUGH_STATE_MAX_RETAINED_RECORDS,
    maxTotalBytes: WALKTHROUGH_STATE_MAX_TOTAL_BYTES,
  } as const;
}

const TRAINING_STATE_FIELDS = new Set([
  'namespace',
  'version',
  'declaringProject',
  'walkthroughId',
  'pins',
  'authorityGeneration',
  'presentation',
  'completions',
]);
const TRAINING_PIN_FIELDS = new Set([
  'contentPin',
  'declarationSha256',
  'narrativeSha256',
  'trainingPackageSha256',
]);
const TRAINING_PRESENTATION_FIELDS = new Set([
  'chapterId',
  'stepId',
  'segmentId',
  'cursor',
  'timelineStartIndex',
  'timelineEndIndex',
  'mode',
  'speed',
  'reducedMotion',
  'typingPreset',
]);
const TRAINING_COMPLETION_FIELDS = new Set([
  'chapterId',
  'challengeStepId',
  'challengeId',
  'challengeRevision',
  'checkpointId',
  'attemptId',
  'submissionGeneration',
  'outcome',
  'complete',
  'assisted',
]);
const TRAINING_TYPING_PRESETS = new Set<WalkthroughTrainingTypingPreset>(
  WALKTHROUGH_TRAINING_TYPING_PRESETS,
);
const TRAINING_POSITIVE_INTEGER = /^(0|[1-9][0-9]*)$/u;
const TRAINING_SPEEDS = new Set([0.5, 1, 2, 4]);

function trainingPinsEqual(
  left: WalkthroughTrainingPins,
  right: WalkthroughTrainingPins,
): boolean {
  if (
    left.declarationSha256 !== right.declarationSha256 ||
    left.narrativeSha256 !== right.narrativeSha256 ||
    left.trainingPackageSha256 !== right.trainingPackageSha256 ||
    left.contentPin.kind !== right.contentPin.kind
  ) {
    return false;
  }
  return left.contentPin.kind === 'git' && right.contentPin.kind === 'git'
    ? left.contentPin.commit === right.contentPin.commit
    : left.contentPin.kind === 'digest' &&
        right.contentPin.kind === 'digest' &&
        left.contentPin.sha256 === right.contentPin.sha256;
}

/**
 * Canonical bytes of the four validated training pins. Only those pin values
 * (a kind label, a git commit or digest, and the three owner-produced SHA-256
 * strings) are encoded here. No authored declaration, narrative or package
 * byte is re-read or re-encoded, and the raw SHA-256 fields keep their exact
 * owner values in the `/2` session record.
 */
function trainingPinsIdentityBytes(pins: WalkthroughTrainingPins): Uint8Array {
  const contentPin =
    pins.contentPin.kind === 'git'
      ? `git:${pins.contentPin.commit}`
      : `digest:${pins.contentPin.sha256}`;
  const canonical = [
    WALKTHROUGH_TRAINING_STATE_NAMESPACE,
    'progress-identity',
    '1',
    contentPin,
    pins.declarationSha256,
    pins.narrativeSha256,
    pins.trainingPackageSha256,
  ].join('\u0000');
  // Every component is validated ASCII, so one char is exactly one byte.
  const bytes = new Uint8Array(canonical.length);
  for (let index = 0; index < canonical.length; index += 1) {
    bytes[index] = canonical.charCodeAt(index);
  }
  return bytes;
}

/**
 * Private identity of one `/2` progress record: the digest of its exact four
 * validated training pins. Storing it in the record's existing `revision`
 * field makes `/2` progress self-pinned, so changed pins discard older credit
 * on every open path even when the separate `/2` session record is absent,
 * evicted or too large. `/1` keeps the plain declaration revision.
 */
function trainingProgressRevision(pins: WalkthroughTrainingPins): string {
  return sha256Hex(trainingPinsIdentityBytes(pins));
}

function parseTrainingContentPin(
  value: unknown,
): WalkthroughTrainingPins['contentPin'] | undefined {
  if (!isRecord(value)) return undefined;
  if (value['kind'] === 'git') {
    if (Object.keys(value).length !== 2) return undefined;
    const commit = value['commit'];
    return typeof commit === 'string' && /^[0-9a-f]{40}$/u.test(commit)
      ? { kind: 'git', commit }
      : undefined;
  }
  if (value['kind'] === 'digest') {
    if (Object.keys(value).length !== 2) return undefined;
    const sha256 = value['sha256'];
    return typeof sha256 === 'string' && REVISION_PATTERN.test(sha256)
      ? { kind: 'digest', sha256 }
      : undefined;
  }
  return undefined;
}

function parseTrainingPins(
  value: unknown,
): WalkthroughTrainingPins | undefined {
  if (!isRecord(value) || !hasOnlyKeys(value, TRAINING_PIN_FIELDS))
    return undefined;
  const contentPin = parseTrainingContentPin(value['contentPin']);
  const declarationSha256 = boundedText(value['declarationSha256'], 64);
  const narrativeSha256 = boundedText(value['narrativeSha256'], 64);
  const trainingPackageSha256 = boundedText(
    value['trainingPackageSha256'],
    64,
  );
  if (
    !contentPin ||
    !declarationSha256 ||
    !REVISION_PATTERN.test(declarationSha256) ||
    !narrativeSha256 ||
    !REVISION_PATTERN.test(narrativeSha256) ||
    !trainingPackageSha256 ||
    !REVISION_PATTERN.test(trainingPackageSha256)
  ) {
    return undefined;
  }
  return {
    contentPin,
    declarationSha256,
    narrativeSha256,
    trainingPackageSha256,
  };
}

function parseTrainingPresentation(
  value: unknown,
): WalkthroughTrainingPresentation | undefined {
  if (!isRecord(value) || !hasOnlyKeys(value, TRAINING_PRESENTATION_FIELDS))
    return undefined;
  const chapterId = boundedText(
    value['chapterId'],
    WALKTHROUGH_STATE_MAX_ID_CHARS,
  );
  const stepId = boundedText(value['stepId'], WALKTHROUGH_STATE_MAX_ID_CHARS);
  const segmentId = boundedText(
    value['segmentId'],
    WALKTHROUGH_STATE_MAX_ID_CHARS,
  );
  const cursor = value['cursor'];
  const timelineStartIndex = value['timelineStartIndex'];
  const timelineEndIndex = value['timelineEndIndex'];
  const mode = value['mode'];
  const speed = value['speed'];
  const reducedMotion = value['reducedMotion'];
  const rawTypingPreset: unknown = value['typingPreset'];
  const typingPreset =
    rawTypingPreset === undefined ||
    (typeof rawTypingPreset === 'string' &&
      TRAINING_TYPING_PRESETS.has(
        rawTypingPreset as WalkthroughTrainingTypingPreset,
      ))
      ? (rawTypingPreset as WalkthroughTrainingTypingPreset | undefined)
      : undefined;
  if (
    !chapterId ||
    !ID_PATTERN.test(chapterId) ||
    !stepId ||
    !ID_PATTERN.test(stepId) ||
    !segmentId ||
    !ID_PATTERN.test(segmentId) ||
    !Number.isSafeInteger(cursor) ||
    !Number.isSafeInteger(timelineStartIndex) ||
    !Number.isSafeInteger(timelineEndIndex) ||
    (mode !== 'play' && mode !== 'watch') ||
    typeof speed !== 'number' ||
    !TRAINING_SPEEDS.has(speed) ||
    typeof reducedMotion !== 'boolean' ||
    (rawTypingPreset !== undefined && typingPreset === undefined)
  ) {
    return undefined;
  }
  if (
    (timelineStartIndex as number) < -1 ||
    (timelineEndIndex as number) < (timelineStartIndex as number) ||
    (cursor as number) < (timelineStartIndex as number) ||
    (cursor as number) > (timelineEndIndex as number) ||
    (timelineStartIndex as number) > 10_000 ||
    (timelineEndIndex as number) > 10_000
  ) {
    return undefined;
  }
  return {
    chapterId,
    stepId,
    segmentId,
    cursor: cursor as number,
    timelineStartIndex: timelineStartIndex as number,
    timelineEndIndex: timelineEndIndex as number,
    mode,
    speed: speed as WalkthroughTrainingSpeed,
    reducedMotion,
    ...(typingPreset === undefined ? {} : { typingPreset }),
  };
}

function parseTrainingCompletion(
  value: unknown,
): WalkthroughTrainingCompletion | undefined {
  if (!isRecord(value) || !hasOnlyKeys(value, TRAINING_COMPLETION_FIELDS))
    return undefined;
  const chapterId = boundedText(
    value['chapterId'],
    WALKTHROUGH_STATE_MAX_ID_CHARS,
  );
  const challengeStepId = boundedText(
    value['challengeStepId'],
    WALKTHROUGH_STATE_MAX_ID_CHARS,
  );
  const checkpointId = boundedText(
    value['checkpointId'],
    WALKTHROUGH_STATE_MAX_ID_CHARS,
  );
  const challengeId = boundedText(value['challengeId'], 64);
  const challengeRevision = value['challengeRevision'];
  const attemptId = value['attemptId'];
  const submissionGeneration = value['submissionGeneration'];
  const assisted: unknown = value['assisted'];
  if (assisted !== undefined && typeof assisted !== 'boolean') {
    return undefined;
  }
  if (
    !chapterId ||
    !ID_PATTERN.test(chapterId) ||
    !challengeStepId ||
    !ID_PATTERN.test(challengeStepId) ||
    !checkpointId ||
    !ID_PATTERN.test(checkpointId) ||
    !challengeId ||
    !/^[a-z][a-z0-9-]{0,63}$/u.test(challengeId) ||
    typeof challengeRevision !== 'string' ||
    !TRAINING_POSITIVE_INTEGER.test(challengeRevision) ||
    typeof attemptId !== 'string' ||
    !WALKTHROUGH_TRAINING_ATTEMPT_ID_PATTERN.test(attemptId) ||
    typeof submissionGeneration !== 'string' ||
    !TRAINING_POSITIVE_INTEGER.test(submissionGeneration) ||
    value['outcome'] !== 'passed' ||
    value['complete'] !== true
  ) {
    return undefined;
  }
  return {
    chapterId,
    challengeStepId,
    challengeId,
    challengeRevision,
    checkpointId,
    attemptId,
    submissionGeneration,
    outcome: 'passed',
    complete: true,
    ...(assisted === undefined ? {} : { assisted }),
  };
}

function parseTrainingState(
  value: unknown,
  input: WalkthroughTrainingStateInput,
): WalkthroughTrainingState | undefined {
  if (!isRecord(value) || !hasOnlyKeys(value, TRAINING_STATE_FIELDS))
    return undefined;
  if (
    value['namespace'] !== WALKTHROUGH_TRAINING_STATE_NAMESPACE ||
    value['version'] !== WALKTHROUGH_TRAINING_STATE_VERSION
  ) {
    return undefined;
  }
  const project = parseProject(value['declaringProject']);
  const walkthroughId = boundedText(
    value['walkthroughId'],
    WALKTHROUGH_STATE_MAX_ID_CHARS,
  );
  const pins = parseTrainingPins(value['pins']);
  const authorityGeneration = value['authorityGeneration'];
  const completionsValue = value['completions'];
  if (
    !project ||
    !sameProject(project, input.declaringProject) ||
    !walkthroughId ||
    walkthroughId !== input.walkthroughId ||
    !pins ||
    !trainingPinsEqual(pins, input.pins) ||
    typeof authorityGeneration !== 'string' ||
    !TRAINING_POSITIVE_INTEGER.test(authorityGeneration) ||
    authorityGeneration === '0' ||
    !Array.isArray(completionsValue) ||
    completionsValue.length > WALKTHROUGH_TRAINING_STATE_MAX_COMPLETIONS
  ) {
    return undefined;
  }
  const completions: WalkthroughTrainingCompletion[] = [];
  for (const item of completionsValue) {
    const completion = parseTrainingCompletion(item);
    if (completion === undefined) return undefined;
    if (
      completions.some(
        (existing) =>
          existing.chapterId === completion.chapterId &&
          existing.challengeStepId === completion.challengeStepId &&
          existing.checkpointId === completion.checkpointId,
      )
    ) {
      return undefined;
    }
    completions.push(completion);
  }
  const presentation =
    value['presentation'] === undefined
      ? undefined
      : parseTrainingPresentation(value['presentation']);
  if (value['presentation'] !== undefined && presentation === undefined) {
    return undefined;
  }
  return {
    namespace: WALKTHROUGH_TRAINING_STATE_NAMESPACE,
    version: WALKTHROUGH_TRAINING_STATE_VERSION,
    declaringProject: project,
    walkthroughId,
    pins,
    authorityGeneration,
    ...(presentation === undefined ? {} : { presentation }),
    completions,
  };
}

function freshTrainingState(
  input: WalkthroughTrainingStateInput,
): WalkthroughTrainingState {
  return {
    namespace: WALKTHROUGH_TRAINING_STATE_NAMESPACE,
    version: WALKTHROUGH_TRAINING_STATE_VERSION,
    declaringProject: input.declaringProject,
    walkthroughId: input.walkthroughId,
    pins: input.pins,
    authorityGeneration: '1',
    completions: [],
  };
}

function walkthroughTrainingKey(
  declaringProject: IProjectRef,
  walkthroughId: string,
): string {
  return JSON.stringify([
    WALKTHROUGH_TRAINING_STATE_NAMESPACE,
    'session',
    projectKey(declaringProject),
    walkthroughId,
  ]);
}
/**
 * Tab-wide pointer and progress entry point. Construct it with the tab's
 * session storage port (or undefined for the memory fallback).
 */
export class WalkthroughStateStore {
  readonly #storage: BoundedTabStore;
  readonly #training: BoundedTabStore;

  constructor(storage: TabStoragePort | undefined) {
    this.#storage = new BoundedTabStore(storage, {
      namespace: WALKTHROUGH_STATE_NAMESPACE,
      limits: storeLimits(),
    });
    this.#training = new BoundedTabStore(storage, {
      namespace: WALKTHROUGH_TRAINING_STATE_NAMESPACE,
      limits: trainingStoreLimits(),
    });
  }

  /**
   * Opens the one `/2` session record for this tab, declaring project,
   * walkthrough and exact pin set. A record written under any other pin is
   * discarded (never migrated), so a changed declaration, narrative, package or
   * source can neither resume an older narrative position nor carry a challenge
   * completion into new content.
   */
  openTraining(
    input: WalkthroughTrainingStateInput,
  ): WalkthroughTrainingStateOpen {
    const project = parseProject(input.declaringProject);
    if (
      !project ||
      !sameProject(project, input.declaringProject) ||
      !ID_PATTERN.test(input.walkthroughId)
    ) {
      throw new Error('Invalid training walkthrough state identity.');
    }
    const pins = parseTrainingPins(input.pins);
    if (pins === undefined) {
      throw new Error('Invalid training walkthrough state pins.');
    }
    const identity: WalkthroughTrainingStateInput = {
      declaringProject: project,
      walkthroughId: input.walkthroughId,
      pins,
    };
    const key = walkthroughTrainingKey(project, identity.walkthroughId);
    const read = this.#training.read(key);
    if (!read.found || read.value === undefined) {
      const removed = read.oversized ? this.#training.remove(key) : undefined;
      if (read.oversized) this.#training.invalidateGeneration(key);
      return {
        status: removed?.removed === true ? 'discarded' : 'fresh',
        state: freshTrainingState(identity),
        persisted: false,
        ...(read.warning === undefined ? {} : { warning: read.warning }),
      };
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(read.value);
    } catch {
      parsed = undefined;
    }
    const state = parseTrainingState(parsed, identity);
    if (state === undefined) {
      this.#training.remove(key);
      this.#training.invalidateGeneration(key);
      return {
        status: 'discarded',
        state: freshTrainingState(identity),
        persisted: false,
        warning: WALKTHROUGH_TRAINING_STATE_PIN_MISMATCH_WARNING,
      };
    }
    return {
      status: 'restored',
      state,
      persisted: true,
      ...(read.warning === undefined ? {} : { warning: read.warning }),
    };
  }

  /** Replaces the one `/2` session record; every field is re-validated first. */
  writeTraining(state: WalkthroughTrainingState): WalkthroughStateWriteResult {
    const identity: WalkthroughTrainingStateInput = {
      declaringProject: state.declaringProject,
      walkthroughId: state.walkthroughId,
      pins: state.pins,
    };
    const parsed = parseTrainingState(state, identity);
    if (parsed === undefined) {
      return { applied: false, persisted: false, reason: 'invalid' };
    }
    const raw = JSON.stringify(parsed);
    if (utf8ByteLength(raw) > WALKTHROUGH_TRAINING_STATE_MAX_BYTES) {
      return { applied: false, persisted: false, reason: 'too-large' };
    }
    const key = walkthroughTrainingKey(parsed.declaringProject, parsed.walkthroughId);
    const write = this.#training.write(key, raw);
    return {
      applied: write.applied,
      persisted: write.persisted,
      ...(write.reason === undefined ? {} : { reason: write.reason }),
      ...(write.warning === undefined ? {} : { warning: write.warning }),
    };
  }

  /** Clears exactly this walkthrough's `/2` session record for this tab. */
  clearTraining(
    declaringProject: IProjectRef,
    walkthroughId: string,
  ): WalkthroughStateWriteResult {
    const project = parseProject(declaringProject);
    if (
      !project ||
      !sameProject(project, declaringProject) ||
      !ID_PATTERN.test(walkthroughId)
    ) {
      return { applied: false, persisted: false, reason: 'invalid' };
    }
    const key = walkthroughTrainingKey(project, walkthroughId);
    const removed = this.#training.remove(key);
    this.#training.invalidateGeneration(key);
    return {
      applied: removed.removed,
      persisted: removed.persisted,
      ...(removed.warning === undefined ? {} : { warning: removed.warning }),
    };
  }

  /**
   * Clears exactly this walkthrough's `/2` progress record for this tab. It is
   * separate from `clearTraining` so a story reset can clear the narrative
   * position while retaining accepted-attempt evidence.
   */
  clearTrainingProgress(
    declaringProject: IProjectRef,
    walkthroughId: string,
  ): WalkthroughStateWriteResult {
    const project = parseProject(declaringProject);
    if (
      !project ||
      !sameProject(project, declaringProject) ||
      !ID_PATTERN.test(walkthroughId)
    ) {
      return { applied: false, persisted: false, reason: 'invalid' };
    }
    const key = walkthroughProgressKey(project, walkthroughId, '2');
    const removed = this.#training.remove(key);
    this.#training.invalidateGeneration(key);
    return {
      applied: removed.removed,
      persisted: removed.persisted,
      ...(removed.warning === undefined ? {} : { warning: removed.warning }),
    };
  }

  readActivePointer(): WalkthroughPointerRead {
    const read = this.#storage.read(WALKTHROUGH_ACTIVE_POINTER_KEY);
    if (!read.found) {
      if (read.warning) return { status: 'missing', warning: read.warning };
      if (read.oversized) {
        const removed = this.#storage.remove(WALKTHROUGH_ACTIVE_POINTER_KEY);
        return {
          status: 'rejected',
          warning: WALKTHROUGH_STATE_REJECTED_WARNING,
          removed: removed.removed,
        };
      }
      return { status: 'missing' };
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(read.value ?? '');
    } catch {
      parsed = undefined;
    }
    const pointer = parseActivePointer(parsed);
    if (!pointer) {
      const removed = this.#storage.remove(WALKTHROUGH_ACTIVE_POINTER_KEY);
      return {
        status: 'rejected',
        warning: WALKTHROUGH_STATE_REJECTED_WARNING,
        removed: removed.removed,
      };
    }
    return {
      status: 'found',
      pointer: clonePointer(pointer),
      ...(read.warning === undefined ? {} : { warning: read.warning }),
    };
  }

  writeActivePointer(
    pointer: WalkthroughActivePointer,
  ): WalkthroughStateWriteResult {
    const parsed = parseActivePointer(pointer);
    if (!parsed) {
      return { applied: false, persisted: false, reason: 'invalid' };
    }
    const raw = JSON.stringify(parsed);
    if (utf8ByteLength(raw) > WALKTHROUGH_STATE_MAX_POINTER_BYTES) {
      return { applied: false, persisted: false, reason: 'too-large' };
    }
    const write = this.#storage.write(WALKTHROUGH_ACTIVE_POINTER_KEY, raw);
    return {
      applied: write.applied,
      persisted: write.persisted,
      ...(write.reason === undefined ? {} : { reason: write.reason }),
      ...(write.warning === undefined ? {} : { warning: write.warning }),
    };
  }

  clearActivePointer(): WalkthroughStateWriteResult {
    const removed = this.#storage.remove(WALKTHROUGH_ACTIVE_POINTER_KEY);
    return {
      applied: removed.removed,
      persisted: removed.persisted,
      ...(removed.warning === undefined ? {} : { warning: removed.warning }),
    };
  }

  openProgress(
    input: WalkthroughProgressOpenInput,
  ): WalkthroughProgressStore {
    const format = input.format ?? '1';
    // `/2` progress is self-pinned: its stored `revision` is the digest of the
    // exact four validated training pins, never the bare declaration revision.
    // A changed pin therefore discards old credit here, independently of the
    // separate `/2` session record. `/1` keeps its exact revision, key and
    // same-ID migration.
    const pins = format === '2' ? parseTrainingPins(input.pins) : undefined;
    if (format === '2' && pins === undefined) {
      throw new Error('Invalid walkthrough progress identity.');
    }
    if (format === '1' && input.pins !== undefined) {
      throw new Error('Invalid walkthrough progress identity.');
    }
    const normalized: WalkthroughProgressOpenInput = {
      declaringProject: input.declaringProject,
      walkthroughId: input.walkthroughId,
      revision:
        pins === undefined ? input.revision : trainingProgressRevision(pins),
      stepIds: input.stepIds,
      format,
    };
    assertOpenInput(normalized);
    const storage = format === '2' ? this.#training : this.#storage;
    const key = walkthroughProgressKey(
      normalized.declaringProject,
      normalized.walkthroughId,
      format,
    );
    const read = storage.read(key);
    const stepIds = [...normalized.stepIds];
    const stepSet = new Set(stepIds);
    if (read.oversized) {
      storage.remove(key);
      storage.invalidateGeneration(key);
      return WalkthroughProgressStore.fromFresh(
        storage,
        key,
        normalized,
        storage.acquireGeneration(key),
        {
          status: 'rejected',
          discardedCaptures: 0,
          discardedStepIds: [],
          persisted: false,
          warning: WALKTHROUGH_STATE_REJECTED_WARNING,
        },
      );
    }
    if (!read.found || read.value === undefined) {
      return WalkthroughProgressStore.fromFresh(
        storage,
        key,
        normalized,
        storage.acquireGeneration(key),
        {
          status: 'fresh',
          discardedCaptures: 0,
          discardedStepIds: [],
          // A fresh record has not been written anywhere yet; claiming
          // durability would be a lie in both the durable and fallback case.
          persisted: false,
          ...(read.warning === undefined ? {} : { warning: read.warning }),
        },
      );
    }
    const parsed = parseProgress(read.value, normalized, format);
    const revisionChanged =
      parsed !== undefined && parsed.revision !== normalized.revision;
    const invalidForSameRevision =
      parsed !== undefined &&
      !revisionChanged &&
      (parsed.completed.some((stepId) => !stepSet.has(stepId)) ||
        parsed.skipped.some((stepId) => !stepSet.has(stepId)) ||
        (parsed.cursor !== null && !stepSet.has(parsed.cursor)));
    if (!parsed || invalidForSameRevision) {
      storage.remove(key);
      storage.invalidateGeneration(key);
      return WalkthroughProgressStore.fromFresh(
        storage,
        key,
        normalized,
        storage.acquireGeneration(key),
        {
          status: 'rejected',
          discardedCaptures: 0,
          discardedStepIds: [],
          persisted: false,
          warning: WALKTHROUGH_STATE_REJECTED_WARNING,
        },
      );
    }

    if (format === '2' && revisionChanged) {
      // `/2` never migrates same-ID credit from older bytes: a changed
      // declaration or training pin invalidates step/checkpoint completion and
      // the narrative position instead of resuming it under newer content.
      storage.remove(key);
      storage.invalidateGeneration(key);
      return WalkthroughProgressStore.fromFresh(
        storage,
        key,
        normalized,
        storage.acquireGeneration(key),
        {
          status: 'discarded',
          discardedCaptures: parsed.captures.length,
          discardedStepIds: [
            ...new Set([...parsed.completed, ...parsed.skipped]),
          ].sort(),
          persisted: false,
        },
      );
    }

    const completed = orderedByDeclaration(
      revisionChanged
        ? parsed.completed.filter((stepId) => stepSet.has(stepId))
        : parsed.completed,
      stepIds,
    );
    const skipped = orderedByDeclaration(
      revisionChanged
        ? parsed.skipped.filter(
            (stepId) => stepSet.has(stepId) && !completed.includes(stepId),
          )
        : parsed.skipped,
      stepIds,
    );
    const discardedStepIds = revisionChanged
      ? [
          ...new Set([
            ...parsed.completed.filter((stepId) => !stepSet.has(stepId)),
            ...parsed.skipped.filter((stepId) => !stepSet.has(stepId)),
          ]),
        ].sort()
      : [];
    const cursor = revisionChanged
      ? firstUnconsumed(stepIds, completed, skipped)
      : parsed.cursor === null
        ? firstUnconsumed(stepIds, completed, skipped)
        : parsed.cursor;
    const next: WalkthroughProgress = {
      ...parsed,
      revision: normalized.revision,
      cursor,
      completed,
      skipped,
      captures: revisionChanged ? [] : parsed.captures,
      emittedEventKeys: parsed.emittedEventKeys,
    };
    const rawNext = JSON.stringify(next);
    let persisted = read.warning === undefined;
    let warning = read.warning;
    if (revisionChanged || JSON.stringify(parsed) !== rawNext) {
      const write = storage.write(key, rawNext);
      persisted = write.persisted;
      warning = write.warning ?? warning;
    }
    if (revisionChanged) {
      // Even a refused migration write must not leave an older declaration
      // revision writable through a handle opened before the change.
      storage.invalidateGeneration(key);
    }
    return WalkthroughProgressStore.fromOpen(
      storage,
      key,
      normalized,
      storage.acquireGeneration(key),
      next,
      {
        status: revisionChanged ? 'migrated' : 'restored',
        discardedCaptures: revisionChanged ? parsed.captures.length : 0,
        discardedStepIds,
        persisted,
        ...(warning === undefined ? {} : { warning }),
      },
    );
  }

  /**
   * Clears exactly this walkthrough's pointer (when it names it) and progress,
   * then explicitly resets only the named board sessions through the caller's
   * callback. Nothing else in the tab, project or board namespace is touched.
   */
  restart(input: WalkthroughRestartInput): WalkthroughRestartResult {
    const project = parseProject(input.declaringProject);
    if (!project || !sameProject(project, input.declaringProject))
      throw new Error('Invalid walkthrough restart identity.');
    if (!ID_PATTERN.test(input.walkthroughId))
      throw new Error('Invalid walkthrough restart identity.');
    const format = input.format ?? '1';
    if (format !== '1' && format !== '2')
      throw new Error('Invalid walkthrough restart identity.');
    const progressKey = walkthroughProgressKey(
      input.declaringProject,
      input.walkthroughId,
      format,
    );
    const progressStore = format === '2' ? this.#training : this.#storage;
    const progress = progressStore.remove(progressKey);
    // The owner reset is authoritative for every live handle even when the
    // durable removal itself was denied or refused.
    progressStore.invalidateGeneration(progressKey);
    let pointerRemoved = false;
    let pointerPersisted = true;
    let warning =
      progress.warning ??
      (progress.persisted ? undefined : BOUNDED_TAB_MEMORY_WARNING);
    const current = this.readActivePointer();
    if (current.status === 'found') {
      if (
        current.pointer.walkthroughId === input.walkthroughId &&
        sameProject(current.pointer.declaringProject, input.declaringProject)
      ) {
        const cleared = this.#storage.remove(WALKTHROUGH_ACTIVE_POINTER_KEY);
        pointerRemoved = cleared.removed;
        pointerPersisted = cleared.persisted;
        warning = cleared.warning ?? warning;
      }
    } else if (current.status === 'missing') {
      pointerPersisted = true;
      warning = current.warning ?? warning;
    } else {
      pointerRemoved = current.removed;
      pointerPersisted = current.removed;
      warning = current.warning;
    }
    const boardIds = [...new Set(input.boardIds ?? [])].filter(
      (boardId) => boardId.length > 0,
    );
    const failedBoardIds: string[] = [];
    for (const boardId of boardIds) {
      try {
        input.resetBoardSession?.(boardId);
      } catch {
        failedBoardIds.push(boardId);
      }
    }
    return {
      progressRemoved: progress.removed,
      pointerRemoved,
      boardIds,
      failedBoardIds,
      persisted: progress.persisted && pointerPersisted,
      ...(progress.reason === undefined
        ? {}
        : { progressReason: progress.reason }),
      ...(warning === undefined ? {} : { warning }),
    };
  }
}

/**
 * One loaded progress record. Mutations are explicit calls; none is a
 * consequence of activity publication, and none awards step completion.
 */
export class WalkthroughProgressStore {
  readonly #store: BoundedTabStore;
  readonly #key: string;
  readonly #input: WalkthroughProgressOpenInput;
  readonly #stepIds: readonly string[];
  #progress: WalkthroughProgress;
  #generation: number;
  #durable: boolean;
  /**
   * Per-handle object identity, rotated on every applied commit. It is not a
   * stored state version: it never leaves this realm and is never serialized.
   */
  #token: WalkthroughProgressToken = newProgressToken();
  readonly #openStatus: WalkthroughProgressOpenStatus;
  readonly #openDiscardedCaptures: number;
  readonly #openDiscardedStepIds: readonly string[];
  readonly #openPersisted: boolean;
  readonly #openWarning: string | undefined;

  private constructor(
    store: BoundedTabStore,
    key: string,
    input: WalkthroughProgressOpenInput,
    generation: number,
    progress: WalkthroughProgress,
    open: {
      readonly status: WalkthroughProgressOpenStatus;
      readonly discardedCaptures: number;
      readonly discardedStepIds: readonly string[];
      readonly persisted: boolean;
      readonly warning?: string;
    },
  ) {
    this.#store = store;
    this.#key = key;
    this.#input = {
      declaringProject: cloneProject(input.declaringProject),
      walkthroughId: input.walkthroughId,
      revision: input.revision,
      stepIds: [...input.stepIds],
      format: input.format ?? '1',
    };
    this.#stepIds = [...input.stepIds];
    this.#generation = generation;
    this.#durable = open.persisted;
    this.#progress = cloneProgress(progress);
    this.#openStatus = open.status;
    this.#openDiscardedCaptures = open.discardedCaptures;
    this.#openDiscardedStepIds = [...open.discardedStepIds];
    this.#openPersisted = open.persisted;
    this.#openWarning = open.warning;
  }

  static fromFresh(
    store: BoundedTabStore,
    key: string,
    input: WalkthroughProgressOpenInput,
    generation: number,
    open: {
      readonly status: WalkthroughProgressOpenStatus;
      readonly discardedCaptures: number;
      readonly discardedStepIds: readonly string[];
      readonly persisted: boolean;
      readonly warning?: string;
    },
  ): WalkthroughProgressStore {
    return new WalkthroughProgressStore(
      store,
      key,
      input,
      generation,
      freshProgress(input),
      open,
    );
  }

  static fromOpen(
    store: BoundedTabStore,
    key: string,
    input: WalkthroughProgressOpenInput,
    generation: number,
    progress: WalkthroughProgress,
    open: {
      readonly status: WalkthroughProgressOpenStatus;
      readonly discardedCaptures: number;
      readonly discardedStepIds: readonly string[];
      readonly persisted: boolean;
      readonly warning?: string;
    },
  ): WalkthroughProgressStore {
    return new WalkthroughProgressStore(
      store,
      key,
      input,
      generation,
      progress,
      open,
    );
  }

  /** Defensive nested copy of the loaded state. */
  get progress(): WalkthroughProgress {
    return cloneProgress(this.#progress);
  }

  get openResult(): WalkthroughProgressOpenResult {
    return {
      status: this.#openStatus,
      progress: this.progress,
      discardedCaptures: this.#openDiscardedCaptures,
      discardedStepIds: [...this.#openDiscardedStepIds],
      persisted: this.#openPersisted,
      ...(this.#openWarning === undefined
        ? {}
        : { warning: this.#openWarning }),
    };
  }

  get declaringProject(): IProjectRef {
    return cloneProject(this.#input.declaringProject);
  }

  complete(stepId: string): WalkthroughStateWriteResult {
    if (!this.#hasStep(stepId))
      return { applied: false, persisted: false, reason: 'unknown-step' };
    if (this.#progress.completed.includes(stepId)) return this.#noChange();
    const completed = orderedByDeclaration(
      [...this.#progress.completed, stepId],
      this.#stepIds,
    );
    return this.#commit({
      ...this.#progress,
      completed,
      skipped: this.#progress.skipped.filter((id) => id !== stepId),
    });
  }

  skip(stepId: string): WalkthroughStateWriteResult {
    if (!this.#hasStep(stepId))
      return { applied: false, persisted: false, reason: 'unknown-step' };
    if (this.#progress.skipped.includes(stepId)) return this.#noChange();
    const skipped = orderedByDeclaration(
      [...this.#progress.skipped, stepId],
      this.#stepIds,
    );
    return this.#commit({
      ...this.#progress,
      skipped,
      completed: this.#progress.completed.filter((id) => id !== stepId),
    });
  }

  /**
   * Removes the completion of the named steps in one bounded commit. It is the
   * `/2` pin-change owner path: a changed declaration/narrative/package/source
   * pin invalidates challenge-step/checkpoint completion, and a skip cannot
   * stand in for it. `undefined` means no such step is completed.
   */
  uncomplete(stepIds: readonly string[]): WalkthroughStateWriteResult {
    if (!Array.isArray(stepIds))
      return { applied: false, persisted: false, reason: 'invalid' };
    const remove = new Set<string>();
    for (const stepId of stepIds) {
      if (typeof stepId !== 'string' || !this.#hasStep(stepId)) {
        return { applied: false, persisted: false, reason: 'unknown-step' };
      }
      if (this.#progress.completed.includes(stepId)) remove.add(stepId);
    }
    if (remove.size === 0) return this.#noChange();
    return this.#commit({
      ...this.#progress,
      completed: this.#progress.completed.filter((id) => !remove.has(id)),
      skipped: this.#progress.skipped.filter((id) => !remove.has(id)),
    });
  }

  moveTo(stepId: string): WalkthroughStateWriteResult {
    if (!this.#hasStep(stepId))
      return { applied: false, persisted: false, reason: 'unknown-step' };
    if (this.#progress.cursor === stepId) return this.#noChange();
    return this.#commit({ ...this.#progress, cursor: stepId });
  }

  setCapture(capture: WalkthroughCapture): WalkthroughStateWriteResult {
    const parsed = parseCapture(capture);
    if (!parsed) return { applied: false, persisted: false, reason: 'invalid' };
    const existing = this.#progress.captures.findIndex(
      (item) => item.name === parsed.name,
    );
    const captures =
      existing >= 0
        ? this.#progress.captures.map((item, index) =>
            index === existing ? parsed : item,
          )
        : [...this.#progress.captures, parsed];
    if (captures.length > WALKTHROUGH_STATE_MAX_CAPTURES)
      return { applied: false, persisted: false, reason: 'bound' };
    return this.#commit({
      ...this.#progress,
      captures: [...captures].sort((left, right) =>
        left.name < right.name ? -1 : left.name > right.name ? 1 : 0,
      ),
    });
  }

  removeCapture(name: string): WalkthroughStateWriteResult {
    if (!captureName(name))
      return { applied: false, persisted: false, reason: 'invalid' };
    if (!this.#progress.captures.some((capture) => capture.name === name))
      return this.#noChange();
    return this.#commit({
      ...this.#progress,
      captures: this.#progress.captures.filter(
        (capture) => capture.name !== name,
      ),
    });
  }

  markEventEmitted(key: string): WalkthroughStateWriteResult {
    if (
      typeof key !== 'string' ||
      key.length === 0 ||
      key.length > 256
    )
      return { applied: false, persisted: false, reason: 'invalid' };
    if (this.#progress.emittedEventKeys.includes(key)) return this.#noChange();
    if (this.#progress.emittedEventKeys.length >= WALKTHROUGH_STATE_MAX_EVENT_KEYS)
      return { applied: false, persisted: false, reason: 'bound' };
    return this.#commit({
      ...this.#progress,
      emittedEventKeys: [...this.#progress.emittedEventKeys, key].sort(),
    });
  }

  /** Clears progress only; the outer store's restart also clears the pointer. */
  restart(): WalkthroughStateWriteResult {
    return this.#commit(freshProgress(this.#input));
  }

  /**
   * Defensive progress plus the opaque token a batch proposal must present.
   * Reading it does not mutate or rotate anything.
   */
  get batchBaseline(): WalkthroughProgressBaseline {
    return { progress: this.progress, token: this.#token };
  }

  /**
   * Applies one event's completions and captures as a single bounded commit.
   *
   * The whole proposal is validated first: the token must still match this
   * handle's applied state, every completed ID must be declared, every capture
   * must parse inside the existing value bounds, duplicate names may not
   * conflict, and the encoded result must stay inside the progress budget.
   * Only then is `#commit` called once — never a loop of `complete` and
   * `setCapture`, and never a second rollback write. A refusal leaves both
   * completions and captures exactly as they were, with the token still valid
   * for a corrected proposal. A refusal caused by the shared store generation
   * is different: a sibling handle has already superseded this one, so it must
   * be reopened through `openProgress` before it may write again, exactly like
   * the other mutations on this handle.
   */
  applyBatch(
    token: WalkthroughProgressToken,
    batch: WalkthroughProgressBatch,
  ): WalkthroughStateWriteResult {
    const baselineToken = this.#token;
    if (token !== baselineToken)
      return { applied: false, persisted: false, reason: 'stale' };
    if (
      !isRecord(batch) ||
      !Array.isArray(batch.completed) ||
      !Array.isArray(batch.captures)
    )
      return { applied: false, persisted: false, reason: 'invalid' };
    // Copy caller-owned arrays before validating so a reentrant getter cannot
    // change what is applied halfway through. A mutation it performs on this
    // handle rotates the token, and the checks below then refuse the proposal.
    const proposedCompleted = [...batch.completed];
    const proposedCaptures = [...batch.captures];
    const baseline = this.#progress;
    const stillCurrent = (): boolean =>
      this.#token === baselineToken && this.#progress === baseline;
    if (!stillCurrent()) return { applied: false, persisted: false, reason: 'stale' };

    const completedIds = new Set<string>();
    for (const stepId of proposedCompleted) {
      if (typeof stepId !== 'string')
        return { applied: false, persisted: false, reason: 'invalid' };
      if (!this.#hasStep(stepId))
        return { applied: false, persisted: false, reason: 'unknown-step' };
      completedIds.add(stepId);
    }
    const parsedByName = new Map<string, WalkthroughCapture>();
    for (const candidate of proposedCaptures) {
      const parsed = parseCapture(candidate);
      if (!parsed) return { applied: false, persisted: false, reason: 'invalid' };
      const existing = parsedByName.get(parsed.name);
      if (existing !== undefined) {
        // Identical duplicates normalise; conflicting ones never last-win.
        if (!sameCapture(existing, parsed))
          return { applied: false, persisted: false, reason: 'invalid' };
        continue;
      }
      parsedByName.set(parsed.name, parsed);
    }
    if (!stillCurrent()) return { applied: false, persisted: false, reason: 'stale' };

    const mergedCaptures = new Map<string, WalkthroughCapture>();
    for (const capture of baseline.captures)
      mergedCaptures.set(capture.name, capture);
    for (const [name, capture] of parsedByName)
      mergedCaptures.set(name, capture);
    if (mergedCaptures.size > WALKTHROUGH_STATE_MAX_CAPTURES)
      return { applied: false, persisted: false, reason: 'bound' };

    // Name order matches `setCapture`, so a record written outside this store
    // normalises on its next applied batch instead of being refused.
    const completed = orderedByDeclaration(
      [...baseline.completed, ...completedIds],
      this.#stepIds,
    );
    const skipped = baseline.skipped.filter(
      (stepId) => !completedIds.has(stepId),
    );
    const captures = [...mergedCaptures.values()].sort(captureByName);
    if (
      sameStepIds(completed, baseline.completed) &&
      sameStepIds(skipped, baseline.skipped) &&
      sameCaptures(captures, baseline.captures)
    )
      return this.#noChange();

    const next: WalkthroughProgress = {
      ...baseline,
      completed,
      skipped,
      captures,
    };
    if (
      utf8ByteLength(JSON.stringify(next)) > this.#store.limits.maxValueBytes
    )
      return { applied: false, persisted: false, reason: 'too-large' };
    if (!stillCurrent()) return { applied: false, persisted: false, reason: 'stale' };
    return this.#commit(next);
  }

  #hasStep(stepId: string): boolean {
    return typeof stepId === 'string' && this.#stepIds.includes(stepId);
  }

  #commit(next: WalkthroughProgress): WalkthroughStateWriteResult {
    const raw = JSON.stringify(next);
    if (utf8ByteLength(raw) > this.#store.limits.maxValueBytes)
      return { applied: false, persisted: false, reason: 'too-large' };
    const write = this.#store.writeIfGeneration(
      this.#key,
      raw,
      this.#generation,
    );
    if (write.applied) {
      this.#progress = cloneProgress(next);
      this.#generation = write.generation ?? this.#generation;
      this.#durable = write.persisted;
      // Every applied mutation, durable or in-memory, supersedes proposals
      // derived from the previous progress.
      this.#token = newProgressToken();
    }
    return {
      applied: write.applied,
      persisted: write.persisted,
      ...(write.reason === undefined ? {} : { reason: write.reason }),
      ...(write.warning === undefined ? {} : { warning: write.warning }),
    };
  }

  #noChange(): WalkthroughStateWriteResult {
    return { applied: false, persisted: this.#durable, reason: 'no-change' };
  }
}
