/**
 * Pure ordinary `datatug-walkthrough/1` condition evaluation and target-value
 * resolution.
 *
 * The caller supplies one validated declaration, one explicit admission /
 * chapter / mode / cursor / progress snapshot, the exact declaring and
 * resolved project refs, and either one already-admitted activity fact, one
 * explicit `asset-exists` read answer or one explicit **Got it** intent. The
 * evaluator answers which eligible declared steps match and, when a step
 * declares a capture, returns one bounded defensive capture proposal.
 *
 * Boundaries, deliberately enforced:
 *
 * - No store is constructed or called. This module owns no progress, cursor,
 *   chapter, capture, cache, timer, subscription, authority or persistence.
 * - No navigation, execution, DOM, Angular, network, storage, logging,
 *   analytics or time access. The only runtime imports are two pure,
 *   framework-free helpers: the project-ref comparator and the chapter-id
 *   resolver; every other import is type-only.
 * - A proposal is not an applied fact. The caller (B2b) still owns current
 *   authority, transactional persistence and any real native action.
 * - Only the ten ordinary target kinds and eleven ordinary condition kinds are
 *   evaluated. `/2`-only kinds refuse as unsupported.
 *
 * Numeric scalars compare by exact mathematical decimal value (engineering
 * decision in the accepted brief): `1`, `1.0` and `1e0` are equal and `-0`
 * equals `0`; a number never equals a string, boolean or null. Comparison is
 * symbolic and bounded by input size; it never expands a power of ten. The
 * original native lexeme is preserved byte-for-byte in capture proposals.
 */
import {
  equalProjectRef,
  isValidProjectRef,
  type IProjectRef,
} from '../core/project-context';
import {
  resolveWalkthroughChapter,
  type WalkthroughAssetExistence,
} from './walkthrough-access';
import type {
  WalkthroughActivity,
  WalkthroughActivityProject,
  WalkthroughPanelAsset,
  WalkthroughRecordAsset,
} from '@datatug/product-profiles/tab-runtime';
import type {
  WalkthroughDeclaration,
  WalkthroughNamedValue,
  WalkthroughScalar,
  WalkthroughStep,
  WalkthroughTarget,
  WalkthroughValue,
} from './walkthrough-contract';
import type {
  WalkthroughCapture,
  WalkthroughIncidentCaptureValue,
  WalkthroughMode,
  WalkthroughRecordIdentity,
  WalkthroughRecordSnapshot,
} from './walkthrough-state';

/**
 * Local mirrors of the accepted state-store persistence bounds. They are
 * asserted equal to `walkthrough-state.ts` in the companion spec; the state
 * store remains the sole persistence validator. Keeping them local leaves the
 * evaluator's runtime closure free of the store and of the bounded-storage
 * module.
 */
export const WALKTHROUGH_EVALUATOR_LIMITS = Object.freeze({
  /** `WALKTHROUGH_STATE_MAX_CAPTURES`. */
  maxCaptures: 32,
  /** `WALKTHROUGH_STATE_MAX_MAP_CELLS`. */
  maxMapCells: 64,
  /** `WALKTHROUGH_STATE_MAX_TEXT_CHARS`, in Unicode code points. */
  maxTextCodePoints: 4096,
  /** `WALKTHROUGH_STATE_MAX_FIELD_CHARS` for record/incident identity text. */
  maxIdentityChars: 128,
});

const ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,47}$/u;
const JSON_NUMBER_PATTERN =
  /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?$/u;
const CANONICAL_INTEGER_PATTERN = /^(0|[1-9][0-9]*)$/u;

/** The caller's explicit admission answer for this exact evaluation. */
export type WalkthroughEvaluationAdmission =
  | { readonly kind: 'allowed' }
  | { readonly kind: 'denied'; readonly reason?: string }
  | { readonly kind: 'unavailable'; readonly reason?: string }
  | { readonly kind: 'stale'; readonly reason?: string }
  | { readonly kind: 'unsupported'; readonly reason?: string };

/** The chapter readiness answer supplied by the caller's real owner seam. */
export type WalkthroughReadinessStatus =
  | { readonly kind: 'not-required' }
  | { readonly kind: 'ready' }
  | {
      readonly kind: 'blocked';
      /** Retained by the caller; the evaluator neither rewrites nor returns it. */
      readonly existence: WalkthroughAssetExistence;
    };

/** The immutable progress/context snapshot supplied for one evaluation call. */
export interface WalkthroughEvaluationContext {
  /** The declaration ID this snapshot was admitted against. */
  readonly declarationId: string;
  /** SHA-256 of the exact declaration bytes this snapshot was admitted against. */
  readonly declarationRevision: string;
  /** Canonical or `formerIds` chapter ID of the active chapter. */
  readonly activeChapterId: string;
  readonly mode: WalkthroughMode;
  /** Declared cursor step ID; `null` only when no declared step remains. */
  readonly cursorStepId: string | null;
  readonly declaringProject: IProjectRef;
  readonly resolvedProject: IProjectRef;
  readonly admission: WalkthroughEvaluationAdmission;
  readonly readiness: WalkthroughReadinessStatus;
  /**
   * Completed and skipped steps are part of the supplied snapshot only: a
   * revisit of either remains eligible under owner semantics, and this
   * evaluator never infers completion or a capture from them.
   */
  readonly completedStepIds: readonly string[];
  readonly skippedStepIds: readonly string[];
  /** The caller's current bounded captures, used only for captured target values. */
  readonly captures: readonly WalkthroughCapture[];
}

/**
 * The trusted encoding of one generic route, supplied by the caller for a
 * `route.loaded` fact. `routeKind` and `assetIds` must come from the real
 * target-binding owner, never from guessed concatenation.
 *
 * `target` is the descriptor's own claim about the exact logical target the
 * native route encodes. It is not caller-trust evidence: on every examined
 * step it must equal that step's own resolved target (declared identity plus
 * declared parameters/tutorial/key/stream/meaning and the caller's captures),
 * so the descriptor can only witness the target it actually names. A bare
 * target kind, a step ID or a shared `assetIds` list is never a substitute.
 */
export interface WalkthroughRouteBinding {
  readonly target: WalkthroughResolvedTarget;
  readonly routeKind: string;
  readonly assetIds: readonly string[];
}

/**
 * One admitted fact or explicit owner answer. `asset-exists` and
 * `acknowledged` are deliberately not activity signals.
 */
export type WalkthroughConditionEvidence =
  | {
      readonly kind: 'activity';
      readonly activity: WalkthroughActivity;
      /** Required to evaluate a `route-reached` step. */
      readonly routeBinding?: WalkthroughRouteBinding;
      /**
       * Trusted native stream binding used only when a `log-source` target
       * omits `stream`; never a global wildcard.
       */
      readonly filterStream?: string;
    }
  | {
      readonly kind: 'asset-exists';
      /** Exact declared asset kind/ID and the project the read applied to. */
      readonly asset: string;
      readonly id: string;
      readonly project: IProjectRef;
      readonly existence: WalkthroughAssetExistence;
    }
  | {
      readonly kind: 'acknowledged';
      readonly stepId: string;
    };

export type WalkthroughEvaluationRefusalReason =
  | 'declaration-mismatch'
  | 'invalid-project'
  | 'invalid-admission'
  | 'admission-denied'
  | 'admission-unavailable'
  | 'admission-stale'
  | 'admission-unsupported'
  | 'invalid-mode'
  | 'unknown-chapter'
  | 'invalid-cursor';

export type WalkthroughStepRefusalReason =
  | 'unsupported-step'
  | 'unsupported-target'
  | 'unsupported-condition'
  | 'incompatible-target'
  | 'readiness-blocked'
  | 'invalid-declaration'
  | 'invalid-fact'
  | 'missing-route-binding'
  | 'invalid-route-binding'
  | 'capture-unrepresentable'
  | 'not-current';

export interface WalkthroughStepRefusal {
  readonly stepId: string;
  readonly reason: WalkthroughStepRefusalReason;
  readonly detail?: string;
}

/** One bounded proposal. It does not mark progress or change context. */
export interface WalkthroughConditionMatch {
  readonly stepId: string;
  readonly conditionKind: string;
  readonly declarationId: string;
  readonly declarationRevision: string;
  readonly chapterId: string;
  readonly mode: WalkthroughMode;
  readonly cursorStepId: string | null;
  readonly declaringProject: IProjectRef;
  readonly resolvedProject: IProjectRef;
  readonly capture?: WalkthroughCapture;
}

export type WalkthroughConditionEvaluation =
  | {
      readonly kind: 'refused';
      readonly reason: WalkthroughEvaluationRefusalReason;
      readonly detail?: string;
    }
  | {
      readonly kind: 'evaluated';
      readonly declarationId: string;
      readonly declarationRevision: string;
      readonly chapterId: string;
      readonly mode: WalkthroughMode;
      readonly cursorStepId: string | null;
      readonly declaringProject: IProjectRef;
      readonly resolvedProject: IProjectRef;
      /** Eligible steps actually examined, in declaration order. */
      readonly consideredStepIds: readonly string[];
      /** Successful proposals, in declaration order. */
      readonly matches: readonly WalkthroughConditionMatch[];
      /** Steps that could not be evaluated trustworthily, in declaration order. */
      readonly refusals: readonly WalkthroughStepRefusal[];
    };

export interface WalkthroughResolvedNamedValue {
  readonly name: string;
  readonly value: WalkthroughScalar;
}

export type WalkthroughResolvedIncidentReference =
  WalkthroughIncidentCaptureValue | null;

/** Only typed logical data: no href, router command, auto-run or availability. */
export type WalkthroughResolvedTarget =
  | {
      readonly kind: 'query';
      readonly queryId: string;
      readonly parameters: readonly WalkthroughResolvedNamedValue[];
    }
  | {
      readonly kind: 'board';
      readonly boardId: string;
      readonly parameters: readonly WalkthroughResolvedNamedValue[];
      readonly tutorial: boolean;
    }
  | {
      readonly kind: 'card';
      readonly cardId: string;
      readonly parameters: readonly WalkthroughResolvedNamedValue[];
    }
  | {
      readonly kind: 'table-record';
      readonly source: string;
      readonly table: string;
      readonly key: readonly WalkthroughResolvedNamedValue[];
    }
  | {
      readonly kind: 'related';
      readonly source: string;
      readonly table: string;
      readonly key: readonly WalkthroughResolvedNamedValue[];
      readonly meaning?: string;
    }
  | {
      readonly kind: 'log-source';
      readonly source: string;
      readonly stream?: string;
      readonly filter: readonly WalkthroughResolvedNamedValue[];
    }
  | { readonly kind: 'public-data-provider'; readonly provider: string }
  | {
      readonly kind: 'incident';
      /** `null` means the declared list fallback. */
      readonly incident: WalkthroughResolvedIncidentReference;
    }
  | { readonly kind: 'check'; readonly checkId: string }
  | { readonly kind: 'none' };

export type WalkthroughTargetResolution =
  | { readonly kind: 'resolved'; readonly target: WalkthroughResolvedTarget }
  | {
      readonly kind: 'refused';
      readonly reason: 'unsupported-target' | 'invalid-target';
      readonly detail?: string;
    };

/**
 * Compares two typed declaration/capture scalars. Kinds must match exactly;
 * numbers compare by exact mathematical decimal value and never coerce to
 * another kind.
 */
export function equalWalkthroughScalar(
  left: WalkthroughScalar,
  right: WalkthroughScalar,
): boolean {
  switch (left.kind) {
    case 'null':
      return right.kind === 'null';
    case 'boolean':
      return right.kind === 'boolean' && left.value === right.value;
    case 'string':
      return right.kind === 'string' && left.value === right.value;
    case 'number': {
      if (right.kind !== 'number') return false;
      const leftNumber = parseDecimalNumber(left.lexeme);
      const rightNumber = parseDecimalNumber(right.lexeme);
      return (
        leftNumber !== undefined &&
        rightNumber !== undefined &&
        compareDecimalNumbers(leftNumber, rightNumber) === 0
      );
    }
    default:
      return false;
  }
}

/**
 * Resolves every value of one ordinary target to typed logical data. A
 * captured value wins only when the caller's capture has the slot's expected
 * kind and is representable; otherwise the mandatory declared default is used.
 * No record-to-parameter conversion is invented.
 */
export function resolveWalkthroughTarget(
  target: WalkthroughTarget,
  captures: readonly WalkthroughCapture[],
): WalkthroughTargetResolution {
  if (target.support !== 'supported') {
    return targetRefused('unsupported-target');
  }
  switch (target.kind) {
    case 'query': {
      if (!isNonEmptyText(target.queryId))
        return targetRefused('invalid-target');
      const parameters = resolveNamedValues(target.parameters, captures);
      if (parameters === undefined) return targetRefused('invalid-target');
      return {
        kind: 'resolved',
        target: { kind: 'query', queryId: target.queryId, parameters },
      };
    }
    case 'board': {
      if (!isNonEmptyText(target.boardId))
        return targetRefused('invalid-target');
      const parameters = resolveNamedValues(target.parameters, captures);
      if (parameters === undefined) return targetRefused('invalid-target');
      return {
        kind: 'resolved',
        target: {
          kind: 'board',
          boardId: target.boardId,
          parameters,
          tutorial: target.tutorial === true,
        },
      };
    }
    case 'card': {
      if (!isNonEmptyText(target.cardId))
        return targetRefused('invalid-target');
      const parameters = resolveNamedValues(target.parameters, captures);
      if (parameters === undefined) return targetRefused('invalid-target');
      return {
        kind: 'resolved',
        target: { kind: 'card', cardId: target.cardId, parameters },
      };
    }
    case 'table-record': {
      if (!isNonEmptyText(target.source) || !isNonEmptyText(target.table)) {
        return targetRefused('invalid-target');
      }
      const key = resolveNamedValues(target.key, captures);
      if (key === undefined) return targetRefused('invalid-target');
      return {
        kind: 'resolved',
        target: {
          kind: 'table-record',
          source: target.source,
          table: target.table,
          key,
        },
      };
    }
    case 'related': {
      if (!isNonEmptyText(target.source) || !isNonEmptyText(target.table)) {
        return targetRefused('invalid-target');
      }
      const key = resolveNamedValues(target.key, captures);
      if (key === undefined) return targetRefused('invalid-target');
      const meaning = isNonEmptyText(target.meaning)
        ? target.meaning
        : undefined;
      return {
        kind: 'resolved',
        target: {
          kind: 'related',
          source: target.source,
          table: target.table,
          key,
          ...(meaning === undefined ? {} : { meaning }),
        },
      };
    }
    case 'log-source': {
      if (!isNonEmptyText(target.source))
        return targetRefused('invalid-target');
      const filter = resolveNamedValues(target.filter, captures);
      if (filter === undefined) return targetRefused('invalid-target');
      const stream = isNonEmptyText(target.stream) ? target.stream : undefined;
      return {
        kind: 'resolved',
        target: {
          kind: 'log-source',
          source: target.source,
          ...(stream === undefined ? {} : { stream }),
          filter,
        },
      };
    }
    case 'public-data-provider': {
      if (!isNonEmptyText(target.provider))
        return targetRefused('invalid-target');
      return {
        kind: 'resolved',
        target: { kind: 'public-data-provider', provider: target.provider },
      };
    }
    case 'incident': {
      const incident = resolveIncidentTarget(target.incident, captures);
      if (incident === undefined) return targetRefused('invalid-target');
      return { kind: 'resolved', target: { kind: 'incident', incident } };
    }
    case 'check': {
      if (!isNonEmptyText(target.checkId))
        return targetRefused('invalid-target');
      return {
        kind: 'resolved',
        target: { kind: 'check', checkId: target.checkId },
      };
    }
    case 'none':
      return { kind: 'resolved', target: { kind: 'none' } };
    case 'challenge':
    case 'training-case':
      // `/2`-only kinds are outside this ordinary evaluator.
      return targetRefused('unsupported-target');
    default:
      return targetRefused('unsupported-target');
  }
}

/**
 * Exact association between one trusted native descriptor's claimed logical
 * target and the target resolved for the step under evaluation.
 *
 * Every field a target kind actually carries participates: identity, declared
 * and captured parameter values, tutorial flag, record key, stream, meaning
 * and incident reference. Named values compare as a multiset of name plus
 * exact typed scalar, so declaration order alone never decides a match while a
 * different name, value or multiplicity always does. Absent optional fields
 * (`stream`, `meaning`) are distinct from present ones, and the incident list
 * fallback (`null`) is distinct from a structured reference.
 *
 * Both arguments are caller data and are read through own data properties
 * only, then normalized into fresh values; a malformed or inherited shape
 * never matches.
 */
export function equalWalkthroughResolvedTarget(
  left: unknown,
  right: unknown,
): boolean {
  const leftTarget = normalizeResolvedTarget(left);
  const rightTarget = normalizeResolvedTarget(right);
  if (leftTarget === undefined || rightTarget === undefined) return false;
  return equalNormalizedTargets(leftTarget, rightTarget);
}

/**
 * Reports whether a caller-supplied value is a well-formed resolved target.
 * Used to separate a malformed descriptor (caller error) from a well-formed
 * descriptor that names a different target (no evidence for this step).
 */
export function isWalkthroughResolvedTarget(
  value: unknown,
): value is WalkthroughResolvedTarget {
  return normalizeResolvedTarget(value) !== undefined;
}

interface NormalizedRouteBinding {
  readonly target: WalkthroughResolvedTarget;
  readonly routeKind: string;
  readonly assetIds: readonly string[];
}

/**
 * Reads the trusted descriptor envelope through own data properties. The
 * claimed association is normalized too, so an inherited, empty or wrongly
 * typed value refuses instead of behaving like evidence.
 */
function normalizeRouteBinding(
  value: unknown,
): NormalizedRouteBinding | undefined {
  if (!isRecord(value)) return undefined;
  const target = normalizeResolvedTarget(ownValue(value, 'target'));
  const routeKind = ownValue(value, 'routeKind');
  const assetIds = ownValue(value, 'assetIds');
  if (target === undefined) return undefined;
  if (typeof routeKind !== 'string' || routeKind.length === 0) return undefined;
  if (!Array.isArray(assetIds)) return undefined;
  const ids: string[] = [];
  for (const id of assetIds) {
    if (typeof id !== 'string') return undefined;
    ids.push(id);
  }
  return { target, routeKind, assetIds: ids };
}

function equalNormalizedTargets(
  left: WalkthroughResolvedTarget,
  right: WalkthroughResolvedTarget,
): boolean {
  if (left.kind !== right.kind) return false;
  switch (left.kind) {
    case 'query':
      return (
        right.kind === 'query' &&
        left.queryId === right.queryId &&
        equalNamedValueMultisets(left.parameters, right.parameters)
      );
    case 'board':
      return (
        right.kind === 'board' &&
        left.boardId === right.boardId &&
        left.tutorial === right.tutorial &&
        equalNamedValueMultisets(left.parameters, right.parameters)
      );
    case 'card':
      return (
        right.kind === 'card' &&
        left.cardId === right.cardId &&
        equalNamedValueMultisets(left.parameters, right.parameters)
      );
    case 'table-record':
      return (
        right.kind === 'table-record' &&
        left.source === right.source &&
        left.table === right.table &&
        equalNamedValueMultisets(left.key, right.key)
      );
    case 'related':
      return (
        right.kind === 'related' &&
        left.source === right.source &&
        left.table === right.table &&
        left.meaning === right.meaning &&
        equalNamedValueMultisets(left.key, right.key)
      );
    case 'log-source':
      return (
        right.kind === 'log-source' &&
        left.source === right.source &&
        left.stream === right.stream &&
        equalNamedValueMultisets(left.filter, right.filter)
      );
    case 'public-data-provider':
      return (
        right.kind === 'public-data-provider' &&
        left.provider === right.provider
      );
    case 'incident': {
      if (right.kind !== 'incident') return false;
      if (left.incident === null || right.incident === null) {
        return left.incident === null && right.incident === null;
      }
      return (
        left.incident.storeId === right.incident.storeId &&
        left.incident.incidentId === right.incident.incidentId
      );
    }
    case 'check':
      return right.kind === 'check' && left.checkId === right.checkId;
    case 'none':
      return true;
    default:
      return false;
  }
}

function equalNamedValueMultisets(
  left: readonly WalkthroughResolvedNamedValue[],
  right: readonly WalkthroughResolvedNamedValue[],
): boolean {
  if (left.length !== right.length) return false;
  const consumed: boolean[] = right.map(() => false);
  for (const entry of left) {
    const index = right.findIndex(
      (candidate, position) =>
        !consumed[position] &&
        candidate.name === entry.name &&
        equalWalkthroughScalar(entry.value, candidate.value),
    );
    if (index < 0) return false;
    consumed[index] = true;
  }
  return true;
}

const INVALID_OWN_VALUE = Symbol('invalid-own-value');

/**
 * Reads one caller target through own data properties into a fresh resolved
 * target, or `undefined` when the claimed association is malformed. Every
 * optional field is normalized, so an absent field and an own `undefined` are
 * equivalent while an inherited or wrongly typed value is rejected.
 */
function normalizeResolvedTarget(
  value: unknown,
): WalkthroughResolvedTarget | undefined {
  if (!isRecord(value)) return undefined;
  switch (ownValue(value, 'kind')) {
    case 'query': {
      const queryId = ownText(value, 'queryId');
      const parameters = ownNamedValues(value, 'parameters');
      if (queryId === undefined || parameters === undefined) return undefined;
      return { kind: 'query', queryId, parameters };
    }
    case 'board': {
      const boardId = ownText(value, 'boardId');
      const parameters = ownNamedValues(value, 'parameters');
      const tutorial = ownValue(value, 'tutorial');
      if (
        boardId === undefined ||
        parameters === undefined ||
        typeof tutorial !== 'boolean'
      ) {
        return undefined;
      }
      return { kind: 'board', boardId, parameters, tutorial };
    }
    case 'card': {
      const cardId = ownText(value, 'cardId');
      const parameters = ownNamedValues(value, 'parameters');
      if (cardId === undefined || parameters === undefined) return undefined;
      return { kind: 'card', cardId, parameters };
    }
    case 'table-record': {
      const source = ownText(value, 'source');
      const table = ownText(value, 'table');
      const key = ownNamedValues(value, 'key');
      if (source === undefined || table === undefined || key === undefined) {
        return undefined;
      }
      return { kind: 'table-record', source, table, key };
    }
    case 'related': {
      const source = ownText(value, 'source');
      const table = ownText(value, 'table');
      const key = ownNamedValues(value, 'key');
      const meaning = ownOptionalText(value, 'meaning');
      if (
        source === undefined ||
        table === undefined ||
        key === undefined ||
        meaning === INVALID_OWN_VALUE
      ) {
        return undefined;
      }
      return {
        kind: 'related',
        source,
        table,
        key,
        ...(meaning === undefined ? {} : { meaning }),
      };
    }
    case 'log-source': {
      const source = ownText(value, 'source');
      const filter = ownNamedValues(value, 'filter');
      const stream = ownOptionalText(value, 'stream');
      if (
        source === undefined ||
        filter === undefined ||
        stream === INVALID_OWN_VALUE
      ) {
        return undefined;
      }
      return {
        kind: 'log-source',
        source,
        ...(stream === undefined ? {} : { stream }),
        filter,
      };
    }
    case 'public-data-provider': {
      const provider = ownText(value, 'provider');
      if (provider === undefined) return undefined;
      return { kind: 'public-data-provider', provider };
    }
    case 'incident': {
      if (!Object.hasOwn(value, 'incident')) return undefined;
      const claimed = value['incident'];
      if (claimed === null) return { kind: 'incident', incident: null };
      if (!isRecord(claimed)) return undefined;
      const storeId = ownValue(claimed, 'storeId');
      const incidentId = ownValue(claimed, 'incidentId');
      if (!isIdentityText(storeId) || !isIdentityText(incidentId)) {
        return undefined;
      }
      return { kind: 'incident', incident: { storeId, incidentId } };
    }
    case 'check': {
      const checkId = ownText(value, 'checkId');
      if (checkId === undefined) return undefined;
      return { kind: 'check', checkId };
    }
    case 'none':
      return { kind: 'none' };
    default:
      return undefined;
  }
}

function ownValue(record: Record<string, unknown>, key: string): unknown {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

function ownText(
  record: Record<string, unknown>,
  key: string,
): string | undefined {
  const value = ownValue(record, key);
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function ownOptionalText(
  record: Record<string, unknown>,
  key: string,
): string | undefined | typeof INVALID_OWN_VALUE {
  if (!Object.hasOwn(record, key)) return undefined;
  const value = record[key];
  if (value === undefined) return undefined;
  return typeof value === 'string' && value.length > 0
    ? value
    : INVALID_OWN_VALUE;
}

function ownNamedValues(
  record: Record<string, unknown>,
  key: string,
): readonly WalkthroughResolvedNamedValue[] | undefined {
  if (!Object.hasOwn(record, key)) return undefined;
  const list = record[key];
  if (!Array.isArray(list)) return undefined;
  const resolved: WalkthroughResolvedNamedValue[] = [];
  for (const entry of list) {
    if (!isRecord(entry)) return undefined;
    const name = ownValue(entry, 'name');
    if (typeof name !== 'string' || name.length === 0) return undefined;
    const scalar = normalizeScalar(ownValue(entry, 'value'));
    if (scalar === undefined) return undefined;
    resolved.push({ name, value: scalar });
  }
  return resolved;
}

function normalizeScalar(value: unknown): WalkthroughScalar | undefined {
  if (!isRecord(value)) return undefined;
  let scalar: WalkthroughScalar;
  switch (ownValue(value, 'kind')) {
    case 'null':
      scalar = { kind: 'null' };
      break;
    case 'boolean': {
      const flag = ownValue(value, 'value');
      if (typeof flag !== 'boolean') return undefined;
      scalar = { kind: 'boolean', value: flag };
      break;
    }
    case 'number': {
      const lexeme = ownValue(value, 'lexeme');
      if (typeof lexeme !== 'string' || !JSON_NUMBER_PATTERN.test(lexeme)) {
        return undefined;
      }
      scalar = { kind: 'number', lexeme };
      break;
    }
    case 'string': {
      const text = ownValue(value, 'value');
      if (typeof text !== 'string') return undefined;
      scalar = { kind: 'string', value: text };
      break;
    }
    default:
      return undefined;
  }
  return isRepresentableScalar(scalar) ? scalar : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Evaluates one admitted fact or explicit owner answer against the eligible
 * steps of the supplied active chapter.
 *
 * Explore examines every eligible supported step in the active chapter.
 * Guided examines only the declared cursor and earlier declared positions; a
 * missing, foreign or mode-ineligible cursor refuses rather than granting
 * unrestricted access. Neither mode changes the cursor, chapter or progress.
 */
export function evaluateWalkthroughCondition(
  evidence: WalkthroughConditionEvidence,
  declaration: WalkthroughDeclaration,
  context: WalkthroughEvaluationContext,
): WalkthroughConditionEvaluation {
  const contextRefusal = refuseForContext(declaration, context);
  if (contextRefusal !== undefined) return contextRefusal;

  const chapter = resolveWalkthroughChapter(
    declaration.chapters,
    context.activeChapterId,
  );
  if (chapter === undefined) {
    // `refuseForContext` already verified this; keep the type total.
    return { kind: 'refused', reason: 'unknown-chapter' };
  }

  let cursorIndex = -1;
  if (context.mode === 'guided') {
    cursorIndex = chapter.steps.findIndex(
      (step) => step.id === context.cursorStepId,
    );
  }

  const consideredStepIds: string[] = [];
  const matches: WalkthroughConditionMatch[] = [];
  const refusals: WalkthroughStepRefusal[] = [];

  for (const [index, step] of chapter.steps.entries()) {
    if (!step.modes.includes(context.mode)) continue;
    if (context.mode === 'guided' && index > cursorIndex) continue;
    consideredStepIds.push(step.id);
    const outcome = evaluateStep(step, evidence, context, chapter.id);
    if (outcome.kind === 'match') {
      matches.push(outcome.match);
    } else if (outcome.kind === 'refused') {
      refusals.push(outcome.refusal);
    }
  }

  return {
    kind: 'evaluated',
    declarationId: declaration.id,
    declarationRevision: declaration.revision,
    chapterId: chapter.id,
    mode: context.mode,
    cursorStepId: context.cursorStepId,
    declaringProject: cloneProject(context.declaringProject),
    resolvedProject: cloneProject(context.resolvedProject),
    consideredStepIds,
    matches,
    refusals,
  };
}

type StepOutcome =
  | { readonly kind: 'match'; readonly match: WalkthroughConditionMatch }
  | { readonly kind: 'no-match' }
  | { readonly kind: 'refused'; readonly refusal: WalkthroughStepRefusal };

const NO_MATCH: StepOutcome = { kind: 'no-match' };

function evaluateStep(
  step: WalkthroughStep,
  evidence: WalkthroughConditionEvidence,
  context: WalkthroughEvaluationContext,
  chapterId: string,
): StepOutcome {
  const target = step.target;
  const condition = step.done;

  if (step.support !== 'supported')
    return stepRefused(step, 'unsupported-step');
  if (target.support !== 'supported') {
    return stepRefused(step, 'unsupported-target');
  }
  if (condition.support !== 'supported') {
    return stepRefused(step, 'unsupported-condition');
  }
  if (!isOrdinaryTargetKind(target.kind)) {
    return stepRefused(step, 'unsupported-target');
  }
  if (!isOrdinaryConditionKind(condition.kind)) {
    return stepRefused(step, 'unsupported-condition');
  }
  if (step.needs === 'readiness' && context.readiness.kind !== 'ready') {
    return stepRefused(step, 'readiness-blocked');
  }
  if (
    !isCompatibleConditionTarget(condition.kind, target.kind) ||
    (condition.kind === 'board-tutorial' && target.tutorial !== true)
  ) {
    return stepRefused(step, 'incompatible-target');
  }
  if (step.capture !== '' && !CAPTURE_CONDITION_KINDS.has(condition.kind)) {
    return stepRefused(step, 'invalid-declaration');
  }

  switch (condition.kind) {
    case 'route-reached':
      return evaluateRouteReached(step, evidence, context, chapterId);
    case 'parameter-value':
      return evaluateParameterValue(step, evidence, context, chapterId);
    case 'record-selected':
      return evaluateRecordSelected(step, evidence, context, chapterId);
    case 'query-run':
      return evaluateQueryRun(step, evidence, context, chapterId);
    case 'panel-open':
      return evaluatePanelOpen(step, evidence, context, chapterId);
    case 'filter-applied':
      return evaluateFilterApplied(step, evidence, context, chapterId);
    case 'check-run':
      return evaluateCheckRun(step, evidence, context, chapterId);
    case 'incident-open':
      return evaluateIncidentOpen(step, evidence, context, chapterId);
    case 'asset-exists':
      return evaluateAssetExists(step, evidence, context, chapterId);
    case 'board-tutorial':
      return evaluateBoardTutorial(step, evidence, context, chapterId);
    case 'acknowledged':
      return evaluateAcknowledged(step, evidence, context, chapterId);
    default:
      return stepRefused(step, 'unsupported-condition');
  }
}

function evaluateRouteReached(
  step: WalkthroughStep,
  evidence: WalkthroughConditionEvidence,
  context: WalkthroughEvaluationContext,
  chapterId: string,
): StepOutcome {
  if (evidence.kind !== 'activity') return NO_MATCH;
  const activity = evidence.activity;
  if (activity.signal !== 'route.loaded') return NO_MATCH;
  if (!sameResolvedProject(activity.project, context.resolvedProject)) {
    return NO_MATCH;
  }
  const binding = evidence.routeBinding;
  if (binding === undefined) {
    return stepRefused(step, 'missing-route-binding');
  }
  const descriptor = normalizeRouteBinding(binding);
  if (descriptor === undefined) {
    return stepRefused(step, 'invalid-route-binding');
  }
  const resolution = resolveWalkthroughTarget(step.target, context.captures);
  if (resolution.kind !== 'resolved') {
    return stepRefused(
      step,
      resolution.reason === 'unsupported-target'
        ? 'unsupported-target'
        : 'invalid-declaration',
    );
  }
  // A descriptor is only usable when its own route kind and claimed target
  // kind agree; a contradictory envelope refuses for every examined step.
  if (descriptor.routeKind !== descriptor.target.kind) {
    return stepRefused(step, 'invalid-route-binding');
  }
  // The descriptor witnesses only the exact logical target it names: same
  // kind, identity, declared/captured parameters, tutorial flag, key, stream,
  // meaning or incident reference. A same-kind neighbour - or any other
  // route - is a different target and therefore no evidence at all.
  if (!equalWalkthroughResolvedTarget(descriptor.target, resolution.target)) {
    return NO_MATCH;
  }
  if (
    activity.routeKind !== descriptor.routeKind ||
    !sameStringArray(activity.assetIds, descriptor.assetIds)
  ) {
    return NO_MATCH;
  }
  return matched(step, context, chapterId);
}

function evaluateParameterValue(
  step: WalkthroughStep,
  evidence: WalkthroughConditionEvidence,
  context: WalkthroughEvaluationContext,
  chapterId: string,
): StepOutcome {
  if (evidence.kind !== 'activity') return NO_MATCH;
  const activity = evidence.activity;
  if (activity.signal !== 'parameter.set') return NO_MATCH;
  if (!sameResolvedProject(activity.project, context.resolvedProject)) {
    return NO_MATCH;
  }
  const condition = step.done;
  const name = condition.name ?? '';
  if (name === '') return stepRefused(step, 'invalid-declaration');
  const owner = parameterOwner(step.target);
  if (owner === undefined || !isNonEmptyText(owner.ownerId)) {
    return stepRefused(step, 'incompatible-target');
  }
  if (
    activity.owner !== owner.owner ||
    activity.ownerId !== owner.ownerId ||
    activity.name !== name
  ) {
    return NO_MATCH;
  }
  if (
    condition.equals !== undefined &&
    !equalWalkthroughScalar(condition.equals, activity.value)
  ) {
    return NO_MATCH;
  }
  if (step.capture === '') return matched(step, context, chapterId);
  const capture = scalarCapture(step.capture, activity.value, context.captures);
  if (capture === undefined) {
    return stepRefused(step, 'capture-unrepresentable');
  }
  return matched(step, context, chapterId, capture);
}

function evaluateRecordSelected(
  step: WalkthroughStep,
  evidence: WalkthroughConditionEvidence,
  context: WalkthroughEvaluationContext,
  chapterId: string,
): StepOutcome {
  if (evidence.kind !== 'activity') return NO_MATCH;
  const activity = evidence.activity;
  if (activity.signal !== 'record.selected') return NO_MATCH;
  if (!sameResolvedProject(activity.project, context.resolvedProject)) {
    return NO_MATCH;
  }
  const assetOutcome = matchesRecordAsset(
    step.target,
    activity.asset,
    activity.key,
    context.captures,
  );
  if (assetOutcome === 'refused') {
    return stepRefused(step, 'invalid-declaration');
  }
  if (assetOutcome === 'mismatch') return NO_MATCH;

  const condition = step.done;
  const field = condition.field ?? '';
  if (field !== '') {
    if (!Object.hasOwn(activity.row, field)) return NO_MATCH;
    const observed = activity.row[field];
    if (observed === undefined) return NO_MATCH;
    if (
      condition.equals !== undefined &&
      !equalWalkthroughScalar(condition.equals, observed)
    ) {
      return NO_MATCH;
    }
    if (step.capture === '') return matched(step, context, chapterId);
    const capture = scalarCapture(step.capture, observed, context.captures);
    if (capture === undefined) {
      return stepRefused(step, 'capture-unrepresentable');
    }
    return matched(step, context, chapterId, capture);
  }

  // Without a declared field there is no observed scalar to compare against an
  // authored `equals`; guessing one from whole-row serialization is forbidden.
  if (condition.equals !== undefined) {
    return stepRefused(step, 'invalid-declaration');
  }
  if (step.capture === '') return matched(step, context, chapterId);
  const snapshot = recordSnapshot(activity.asset, activity.key, activity.row);
  if (snapshot === undefined) {
    return stepRefused(step, 'capture-unrepresentable');
  }
  const capture = recordCapture(step.capture, snapshot, context.captures);
  if (capture === undefined) {
    return stepRefused(step, 'capture-unrepresentable');
  }
  return matched(step, context, chapterId, capture);
}

function evaluateQueryRun(
  step: WalkthroughStep,
  evidence: WalkthroughConditionEvidence,
  context: WalkthroughEvaluationContext,
  chapterId: string,
): StepOutcome {
  if (evidence.kind !== 'activity') return NO_MATCH;
  const activity = evidence.activity;
  if (activity.signal !== 'query.completed') return NO_MATCH;
  if (!sameResolvedProject(activity.project, context.resolvedProject)) {
    return NO_MATCH;
  }
  if (step.target.kind !== 'query')
    return stepRefused(step, 'incompatible-target');
  if (activity.queryId !== step.target.queryId) return NO_MATCH;
  if (activity.ok !== true) return NO_MATCH;
  if (
    typeof activity.rowCount !== 'number' ||
    !Number.isSafeInteger(activity.rowCount) ||
    activity.rowCount < 0
  ) {
    return stepRefused(step, 'invalid-fact');
  }
  // Omission is the accepted parsed shape, not a fabricated `1`: the owner
  // declares a lower bound only when `minRows` is authored, so `ok` alone
  // holds (including a genuine zero-row completion). A present threshold is
  // compared as an exact canonical integer, never through `Number`.
  const minRows = step.done.minRows;
  if (minRows !== undefined) {
    if (!CANONICAL_INTEGER_PATTERN.test(minRows)) {
      return stepRefused(step, 'invalid-declaration');
    }
    if (compareCanonicalIntegerToSafeInteger(minRows, activity.rowCount) > 0) {
      return NO_MATCH;
    }
  }
  return matched(step, context, chapterId);
}

function evaluatePanelOpen(
  step: WalkthroughStep,
  evidence: WalkthroughConditionEvidence,
  context: WalkthroughEvaluationContext,
  chapterId: string,
): StepOutcome {
  if (evidence.kind !== 'activity') return NO_MATCH;
  const activity = evidence.activity;
  if (activity.signal !== 'panel.opened') return NO_MATCH;
  if (!sameResolvedProject(activity.project, context.resolvedProject)) {
    return NO_MATCH;
  }
  const panel = step.done.panel ?? '';
  if (panel === '') return stepRefused(step, 'invalid-declaration');
  if (activity.panel !== panel) return NO_MATCH;
  const assetOutcome = matchesPanelAsset(
    step.target,
    activity.asset,
    context.captures,
  );
  if (assetOutcome === 'refused') {
    return stepRefused(step, 'invalid-declaration');
  }
  if (assetOutcome === 'mismatch') return NO_MATCH;
  return matched(step, context, chapterId);
}

function evaluateFilterApplied(
  step: WalkthroughStep,
  evidence: WalkthroughConditionEvidence,
  context: WalkthroughEvaluationContext,
  chapterId: string,
): StepOutcome {
  if (evidence.kind !== 'activity') return NO_MATCH;
  const activity = evidence.activity;
  if (activity.signal !== 'filter.applied') return NO_MATCH;
  if (!sameResolvedProject(activity.project, context.resolvedProject)) {
    return NO_MATCH;
  }
  const condition = step.done;
  const field = condition.field ?? '';
  if (field === '') return stepRefused(step, 'invalid-declaration');
  const target = step.target;

  if (target.kind === 'log-source') {
    if (activity.source !== target.source) return NO_MATCH;
    const declaredStream = isNonEmptyText(target.stream)
      ? target.stream
      : undefined;
    const boundStream = isNonEmptyText(evidence.filterStream)
      ? evidence.filterStream
      : undefined;
    const expectedStream = declaredStream ?? boundStream;
    if (expectedStream === undefined) {
      // No invented wildcard: without a declared or trusted native stream
      // binding, only an unstreamed filter fact for this source matches.
      if (activity.stream !== undefined) return NO_MATCH;
    } else if (activity.stream !== expectedStream) {
      return NO_MATCH;
    }
  } else if (target.kind === 'table-record') {
    if (activity.source !== target.source) return NO_MATCH;
    // A table source has no stream identity of its own.
    if (activity.stream !== undefined) return NO_MATCH;
  } else {
    return stepRefused(step, 'incompatible-target');
  }

  if (activity.field !== field) return NO_MATCH;
  if (
    condition.equals !== undefined &&
    !equalWalkthroughScalar(condition.equals, activity.value)
  ) {
    return NO_MATCH;
  }
  return matched(step, context, chapterId);
}

function evaluateCheckRun(
  step: WalkthroughStep,
  evidence: WalkthroughConditionEvidence,
  context: WalkthroughEvaluationContext,
  chapterId: string,
): StepOutcome {
  if (evidence.kind !== 'activity') return NO_MATCH;
  const activity = evidence.activity;
  if (activity.signal !== 'check.completed') return NO_MATCH;
  if (!sameResolvedProject(activity.project, context.resolvedProject)) {
    return NO_MATCH;
  }
  if (step.target.kind !== 'check') {
    return stepRefused(step, 'incompatible-target');
  }
  if (activity.checkId !== step.target.checkId) return NO_MATCH;
  if (activity.outcome !== 'pass' && activity.outcome !== 'fail') {
    return stepRefused(step, 'invalid-fact');
  }
  const declared = step.done.outcome ?? '';
  if (declared !== '' && declared !== activity.outcome) return NO_MATCH;
  return matched(step, context, chapterId);
}

function evaluateIncidentOpen(
  step: WalkthroughStep,
  evidence: WalkthroughConditionEvidence,
  context: WalkthroughEvaluationContext,
  chapterId: string,
): StepOutcome {
  if (evidence.kind !== 'activity') return NO_MATCH;
  const activity = evidence.activity;
  if (activity.signal !== 'incident.opened') return NO_MATCH;
  if (!sameResolvedProject(activity.project, context.resolvedProject)) {
    return NO_MATCH;
  }
  const incident = activity.incident;
  if (
    !isNonEmptyText(incident.storeId) ||
    !isNonEmptyText(incident.incidentId)
  ) {
    return stepRefused(step, 'invalid-fact');
  }
  if (step.target.kind !== 'incident') {
    return stepRefused(step, 'incompatible-target');
  }
  const declaredIncident = resolveIncidentTarget(
    step.target.incident,
    context.captures,
  );
  if (declaredIncident === undefined) {
    return stepRefused(step, 'invalid-declaration');
  }
  if (
    declaredIncident !== null &&
    (declaredIncident.storeId !== incident.storeId ||
      declaredIncident.incidentId !== incident.incidentId)
  ) {
    return NO_MATCH;
  }
  if (step.capture === '') return matched(step, context, chapterId);
  const capture = incidentCapture(step.capture, incident, context.captures);
  if (capture === undefined) {
    return stepRefused(step, 'capture-unrepresentable');
  }
  return matched(step, context, chapterId, capture);
}

function evaluateAssetExists(
  step: WalkthroughStep,
  evidence: WalkthroughConditionEvidence,
  context: WalkthroughEvaluationContext,
  chapterId: string,
): StepOutcome {
  if (evidence.kind !== 'asset-exists') return NO_MATCH;
  const condition = step.done;
  const asset = condition.asset ?? '';
  const id = condition.id ?? '';
  if (asset === '' || id === '') {
    return stepRefused(step, 'invalid-declaration');
  }
  if (
    evidence.existence.kind !== 'exists' &&
    evidence.existence.kind !== 'missing' &&
    evidence.existence.kind !== 'unavailable'
  ) {
    return stepRefused(step, 'invalid-fact');
  }
  if (
    evidence.asset !== asset ||
    evidence.id !== id ||
    !sameResolvedProject(evidence.project, context.resolvedProject)
  ) {
    return NO_MATCH;
  }
  if (evidence.existence.kind !== 'exists') return NO_MATCH;
  return matched(step, context, chapterId);
}

function evaluateBoardTutorial(
  step: WalkthroughStep,
  evidence: WalkthroughConditionEvidence,
  context: WalkthroughEvaluationContext,
  chapterId: string,
): StepOutcome {
  if (evidence.kind !== 'activity') return NO_MATCH;
  const activity = evidence.activity;
  if (activity.signal !== 'board-tutorial.progress') return NO_MATCH;
  if (!sameResolvedProject(activity.project, context.resolvedProject)) {
    return NO_MATCH;
  }
  if (step.target.kind !== 'board' || step.target.tutorial !== true) {
    return stepRefused(step, 'incompatible-target');
  }
  if (activity.boardId !== step.target.boardId) return NO_MATCH;
  if (
    typeof activity.complete !== 'boolean' ||
    !Array.isArray(activity.cards)
  ) {
    return stepRefused(step, 'invalid-fact');
  }
  if (activity.complete) return matched(step, context, chapterId);
  const untilCard = step.done.untilCard ?? '';
  if (untilCard !== '' && activity.cards.includes(untilCard)) {
    return matched(step, context, chapterId);
  }
  return NO_MATCH;
}

function evaluateAcknowledged(
  step: WalkthroughStep,
  evidence: WalkthroughConditionEvidence,
  context: WalkthroughEvaluationContext,
  chapterId: string,
): StepOutcome {
  if (evidence.kind !== 'acknowledged') return NO_MATCH;
  if (evidence.stepId !== step.id) return NO_MATCH;
  if (context.cursorStepId !== step.id) {
    return stepRefused(step, 'not-current');
  }
  return matched(step, context, chapterId);
}

function refuseForContext(
  declaration: WalkthroughDeclaration,
  context: WalkthroughEvaluationContext,
): WalkthroughConditionEvaluation | undefined {
  if (
    context.declarationId !== declaration.id ||
    context.declarationRevision !== declaration.revision
  ) {
    return { kind: 'refused', reason: 'declaration-mismatch' };
  }
  if (
    !isValidProjectRef(context.declaringProject) ||
    !isValidProjectRef(context.resolvedProject)
  ) {
    return { kind: 'refused', reason: 'invalid-project' };
  }
  const admission = context.admission;
  if (admission.kind !== 'allowed') {
    switch (admission.kind) {
      case 'denied':
        return { kind: 'refused', reason: 'admission-denied' };
      case 'unavailable':
        return { kind: 'refused', reason: 'admission-unavailable' };
      case 'stale':
        return { kind: 'refused', reason: 'admission-stale' };
      case 'unsupported':
        return { kind: 'refused', reason: 'admission-unsupported' };
      default:
        return { kind: 'refused', reason: 'invalid-admission' };
    }
  }
  if (context.mode !== 'guided' && context.mode !== 'explore') {
    return { kind: 'refused', reason: 'invalid-mode' };
  }
  const chapter = resolveWalkthroughChapter(
    declaration.chapters,
    context.activeChapterId,
  );
  if (chapter === undefined) {
    return { kind: 'refused', reason: 'unknown-chapter' };
  }
  if (context.mode === 'guided') {
    if (context.cursorStepId === null) {
      return { kind: 'refused', reason: 'invalid-cursor' };
    }
    const cursorStep = chapter.steps.find(
      (step) => step.id === context.cursorStepId,
    );
    if (cursorStep === undefined || !cursorStep.modes.includes('guided')) {
      return { kind: 'refused', reason: 'invalid-cursor' };
    }
  }
  return undefined;
}

function matched(
  step: WalkthroughStep,
  context: WalkthroughEvaluationContext,
  chapterId: string,
  capture?: WalkthroughCapture,
): StepOutcome {
  return {
    kind: 'match',
    match: {
      stepId: step.id,
      conditionKind: step.done.kind,
      declarationId: context.declarationId,
      declarationRevision: context.declarationRevision,
      chapterId,
      mode: context.mode,
      cursorStepId: context.cursorStepId,
      declaringProject: cloneProject(context.declaringProject),
      resolvedProject: cloneProject(context.resolvedProject),
      ...(capture === undefined ? {} : { capture }),
    },
  };
}

function stepRefused(
  step: WalkthroughStep,
  reason: WalkthroughStepRefusalReason,
  detail?: string,
): StepOutcome {
  return {
    kind: 'refused',
    refusal: {
      stepId: step.id,
      reason,
      ...(detail === undefined ? {} : { detail }),
    },
  };
}

const CAPTURE_CONDITION_KINDS = new Set([
  'parameter-value',
  'record-selected',
  'incident-open',
]);

const ORDINARY_TARGET_KINDS = new Set([
  'query',
  'board',
  'card',
  'table-record',
  'related',
  'log-source',
  'public-data-provider',
  'incident',
  'check',
  'none',
]);

const ORDINARY_CONDITION_KINDS = new Set([
  'route-reached',
  'parameter-value',
  'record-selected',
  'query-run',
  'panel-open',
  'filter-applied',
  'check-run',
  'incident-open',
  'asset-exists',
  'board-tutorial',
  'acknowledged',
]);

function isOrdinaryTargetKind(kind: string): boolean {
  return ORDINARY_TARGET_KINDS.has(kind);
}

function isOrdinaryConditionKind(kind: string): boolean {
  return ORDINARY_CONDITION_KINDS.has(kind);
}

function isCompatibleConditionTarget(
  conditionKind: string,
  targetKind: string,
): boolean {
  switch (conditionKind) {
    case 'route-reached':
      return targetKind !== 'none';
    case 'parameter-value':
      return (
        targetKind === 'query' ||
        targetKind === 'board' ||
        targetKind === 'card'
      );
    case 'record-selected':
      return (
        targetKind === 'table-record' ||
        targetKind === 'related' ||
        targetKind === 'query'
      );
    case 'query-run':
      return targetKind === 'query';
    case 'panel-open':
      return (
        targetKind === 'table-record' ||
        targetKind === 'related' ||
        targetKind === 'query'
      );
    case 'filter-applied':
      return targetKind === 'table-record' || targetKind === 'log-source';
    case 'check-run':
      return targetKind === 'check';
    case 'incident-open':
      return targetKind === 'incident';
    case 'asset-exists':
    case 'acknowledged':
      return true;
    case 'board-tutorial':
      return targetKind === 'board';
    default:
      return false;
  }
}

function parameterOwner(
  target: WalkthroughTarget,
): { owner: 'query' | 'board' | 'card'; ownerId: string } | undefined {
  switch (target.kind) {
    case 'query':
      return target.queryId === undefined
        ? undefined
        : { owner: 'query', ownerId: target.queryId };
    case 'board':
      return target.boardId === undefined
        ? undefined
        : { owner: 'board', ownerId: target.boardId };
    case 'card':
      return target.cardId === undefined
        ? undefined
        : { owner: 'card', ownerId: target.cardId };
    default:
      return undefined;
  }
}

type AssetOutcome = 'match' | 'mismatch' | 'refused';

function matchesRecordAsset(
  target: WalkthroughTarget,
  asset: WalkthroughRecordAsset,
  key: Readonly<Record<string, WalkthroughScalar>>,
  captures: readonly WalkthroughCapture[],
): AssetOutcome {
  if (target.kind === 'query') {
    if (!isNonEmptyText(target.queryId)) return 'refused';
    if (asset.kind !== 'query' || asset.queryId !== target.queryId) {
      return 'mismatch';
    }
    // A saved-query target may still declare a key; two records of the same
    // query are different targets and must not cross-credit each other.
    return matchesDeclaredKey(target.key, key, captures);
  }
  if (target.kind !== 'table-record' && target.kind !== 'related') {
    return 'refused';
  }
  if (!isNonEmptyText(target.source) || !isNonEmptyText(target.table)) {
    return 'refused';
  }
  if (
    asset.kind !== 'table' ||
    asset.source !== target.source ||
    asset.table !== target.table
  ) {
    return 'mismatch';
  }
  return matchesDeclaredKey(target.key, key, captures);
}

function matchesPanelAsset(
  target: WalkthroughTarget,
  asset: WalkthroughPanelAsset,
  captures: readonly WalkthroughCapture[],
): AssetOutcome {
  if (target.kind === 'query') {
    if (!isNonEmptyText(target.queryId)) return 'refused';
    return asset.kind === 'query' && asset.queryId === target.queryId
      ? 'match'
      : 'mismatch';
  }
  if (target.kind !== 'table-record' && target.kind !== 'related') {
    return 'refused';
  }
  if (!isNonEmptyText(target.source) || !isNonEmptyText(target.table)) {
    return 'refused';
  }
  if (
    asset.kind !== 'table' ||
    asset.source !== target.source ||
    asset.table !== target.table
  ) {
    return 'mismatch';
  }
  if (!isNonEmptyArray(target.key)) return 'match';
  if (asset.key === undefined) return 'mismatch';
  return matchesDeclaredKey(target.key, asset.key, captures);
}

function matchesDeclaredKey(
  declared: readonly WalkthroughNamedValue[] | undefined,
  observed: Readonly<Record<string, WalkthroughScalar>>,
  captures: readonly WalkthroughCapture[],
): AssetOutcome {
  const resolved = resolveNamedValues(declared, captures);
  if (resolved === undefined) return 'refused';
  for (const entry of resolved) {
    if (!Object.hasOwn(observed, entry.name)) return 'mismatch';
    const value = observed[entry.name];
    if (value === undefined || !equalWalkthroughScalar(entry.value, value)) {
      return 'mismatch';
    }
  }
  return 'match';
}

function resolveNamedValues(
  values: readonly WalkthroughNamedValue[] | undefined,
  captures: readonly WalkthroughCapture[],
): readonly WalkthroughResolvedNamedValue[] | undefined {
  const list = values ?? [];
  const resolved: WalkthroughResolvedNamedValue[] = [];
  for (const entry of list) {
    const value = resolveScalarSlot(entry.value, captures);
    if (value === undefined) return undefined;
    resolved.push({ name: entry.name, value });
  }
  return resolved;
}

function resolveScalarSlot(
  value: WalkthroughValue,
  captures: readonly WalkthroughCapture[],
): WalkthroughScalar | undefined {
  if (value.kind === 'literal') {
    return isRepresentableScalar(value.value)
      ? cloneScalar(value.value)
      : undefined;
  }
  const captured = findCapture(captures, value.capture);
  if (
    captured !== undefined &&
    captured.kind === 'scalar' &&
    isRepresentableScalar(captured.value)
  ) {
    return cloneScalar(captured.value);
  }
  return isRepresentableScalar(value.default)
    ? cloneScalar(value.default)
    : undefined;
}

function resolveIncidentTarget(
  value: WalkthroughValue | undefined,
  captures: readonly WalkthroughCapture[],
): WalkthroughResolvedIncidentReference | undefined {
  if (value === undefined) return null;
  if (value.kind === 'literal') {
    return value.value.kind === 'null' ? null : undefined;
  }
  const captured = findCapture(captures, value.capture);
  if (
    captured !== undefined &&
    captured.kind === 'incident' &&
    isRepresentableIncident(captured.value)
  ) {
    return {
      storeId: captured.value.storeId,
      incidentId: captured.value.incidentId,
    };
  }
  if (value.default.kind === 'null') return null;
  // A non-null scalar cannot name a structured incident reference, and a
  // record capture is never converted into one.
  return undefined;
}

function findCapture(
  captures: readonly WalkthroughCapture[],
  name: string,
): WalkthroughCapture | undefined {
  for (const capture of captures) {
    if (capture.name === name) return capture;
  }
  return undefined;
}

function scalarCapture(
  name: string,
  value: WalkthroughScalar,
  captures: readonly WalkthroughCapture[],
): WalkthroughCapture | undefined {
  if (!captureSlotAvailable(name, captures)) return undefined;
  if (!isRepresentableScalar(value)) return undefined;
  return { kind: 'scalar', name, value: cloneScalar(value) };
}

function incidentCapture(
  name: string,
  value: WalkthroughIncidentCaptureValue,
  captures: readonly WalkthroughCapture[],
): WalkthroughCapture | undefined {
  if (!captureSlotAvailable(name, captures)) return undefined;
  if (!isRepresentableIncident(value)) return undefined;
  return {
    kind: 'incident',
    name,
    value: { storeId: value.storeId, incidentId: value.incidentId },
  };
}

function recordCapture(
  name: string,
  snapshot: WalkthroughRecordSnapshot,
  captures: readonly WalkthroughCapture[],
): WalkthroughCapture | undefined {
  if (!captureSlotAvailable(name, captures)) return undefined;
  const key = cloneScalarMap(snapshot.key);
  const row = cloneScalarMap(snapshot.row);
  if (key === undefined || row === undefined) return undefined;
  return {
    kind: 'record',
    name,
    value: { identity: cloneRecordIdentity(snapshot.identity), key, row },
  };
}

function cloneRecordIdentity(
  identity: WalkthroughRecordIdentity,
): WalkthroughRecordIdentity {
  return identity.kind === 'table'
    ? { kind: 'table', source: identity.source, table: identity.table }
    : { kind: 'query', queryId: identity.queryId };
}

function captureSlotAvailable(
  name: string,
  captures: readonly WalkthroughCapture[],
): boolean {
  if (!ID_PATTERN.test(name)) return false;
  if (captures.some((capture) => capture.name === name)) return true;
  return captures.length < WALKTHROUGH_EVALUATOR_LIMITS.maxCaptures;
}

function recordSnapshot(
  asset: WalkthroughRecordAsset,
  key: Readonly<Record<string, WalkthroughScalar>>,
  row: Readonly<Record<string, WalkthroughScalar>>,
): WalkthroughRecordSnapshot | undefined {
  const identity = recordIdentity(asset);
  if (identity === undefined) return undefined;
  const keyCopy = cloneScalarMap(key);
  const rowCopy = cloneScalarMap(row);
  if (keyCopy === undefined || rowCopy === undefined) return undefined;
  return { identity, key: keyCopy, row: rowCopy };
}

function recordIdentity(
  asset: WalkthroughRecordAsset,
): WalkthroughRecordIdentity | undefined {
  if (asset.kind === 'table') {
    if (!isIdentityText(asset.source) || !isIdentityText(asset.table)) {
      return undefined;
    }
    return { kind: 'table', source: asset.source, table: asset.table };
  }
  if (asset.kind === 'query') {
    if (!isIdentityText(asset.queryId)) return undefined;
    return { kind: 'query', queryId: asset.queryId };
  }
  return undefined;
}

function cloneScalarMap(
  source: Readonly<Record<string, WalkthroughScalar>>,
): Record<string, WalkthroughScalar> | undefined {
  const keys = Object.keys(source);
  if (keys.length > WALKTHROUGH_EVALUATOR_LIMITS.maxMapCells) {
    return undefined;
  }
  const copy: Record<string, WalkthroughScalar> = {};
  for (const key of keys) {
    if (
      key.length === 0 ||
      key.length > WALKTHROUGH_EVALUATOR_LIMITS.maxIdentityChars
    ) {
      return undefined;
    }
    const value = source[key];
    if (value === undefined || !isRepresentableScalar(value)) return undefined;
    defineMapCell(copy, key, cloneScalar(value));
  }
  return copy;
}

/**
 * Own data properties only. `defineProperty` keeps a legitimate `__proto__`,
 * `constructor` or `prototype` column as data, exactly as the accepted store
 * does, and never widens inherited input into row data.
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

function isRepresentableScalar(value: WalkthroughScalar): boolean {
  switch (value.kind) {
    case 'null':
      return true;
    case 'boolean':
      return typeof value.value === 'boolean';
    case 'number':
      return (
        typeof value.lexeme === 'string' &&
        JSON_NUMBER_PATTERN.test(value.lexeme)
      );
    case 'string':
      return (
        typeof value.value === 'string' &&
        !hasUnpairedSurrogate(value.value) &&
        Array.from(value.value).length <=
          WALKTHROUGH_EVALUATOR_LIMITS.maxTextCodePoints
      );
    default:
      return false;
  }
}

function isRepresentableIncident(
  value: WalkthroughIncidentCaptureValue,
): boolean {
  return isIdentityText(value.storeId) && isIdentityText(value.incidentId);
}

function isIdentityText(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= WALKTHROUGH_EVALUATOR_LIMITS.maxIdentityChars
  );
}

function cloneScalar(value: WalkthroughScalar): WalkthroughScalar {
  switch (value.kind) {
    case 'null':
      return { kind: 'null' };
    case 'boolean':
      return { kind: 'boolean', value: value.value };
    case 'number':
      return { kind: 'number', lexeme: value.lexeme };
    case 'string':
      return { kind: 'string', value: value.value };
  }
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

function sameResolvedProject(
  left: WalkthroughActivityProject,
  right: IProjectRef,
): boolean {
  return equalProjectRef(left, right);
}

function sameStringArray(
  left: readonly string[],
  right: readonly string[],
): boolean {
  if (!Array.isArray(left) || !Array.isArray(right)) return false;
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

function isNonEmptyText(value: string | undefined): value is string {
  return typeof value === 'string' && value.length > 0;
}

function isNonEmptyArray(
  value: readonly WalkthroughNamedValue[] | undefined,
): boolean {
  return value !== undefined && value.length > 0;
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

function targetRefused(
  reason: 'unsupported-target' | 'invalid-target',
  detail?: string,
): WalkthroughTargetResolution {
  return {
    kind: 'refused',
    reason,
    ...(detail === undefined ? {} : { detail }),
  };
}

interface DecimalNumber {
  readonly negative: boolean;
  readonly zero: boolean;
  /** Significant digits with no leading or trailing zeros. */
  readonly digits: string;
  /** Power of ten applied to the significant-digit integer. */
  readonly exponent: bigint;
}

function parseDecimalNumber(lexeme: string): DecimalNumber | undefined {
  if (typeof lexeme !== 'string' || !JSON_NUMBER_PATTERN.test(lexeme)) {
    return undefined;
  }
  let rest = lexeme;
  let negative = false;
  if (rest.startsWith('-')) {
    negative = true;
    rest = rest.slice(1);
  }
  let exponentText = '0';
  const exponentIndex = rest.search(/[eE]/u);
  if (exponentIndex >= 0) {
    exponentText = rest.slice(exponentIndex + 1);
    rest = rest.slice(0, exponentIndex);
  }
  const dotIndex = rest.indexOf('.');
  const integerPart = dotIndex < 0 ? rest : rest.slice(0, dotIndex);
  const fractionPart = dotIndex < 0 ? '' : rest.slice(dotIndex + 1);
  let digits = integerPart + fractionPart;
  let firstSignificant = 0;
  while (firstSignificant < digits.length && digits[firstSignificant] === '0') {
    firstSignificant += 1;
  }
  if (firstSignificant === digits.length) {
    return { negative: false, zero: true, digits: '0', exponent: 0n };
  }
  digits = digits.slice(firstSignificant);
  let trailingZeros = 0;
  while (digits.endsWith('0')) {
    digits = digits.slice(0, -1);
    trailingZeros += 1;
  }
  const normalizedExponent = exponentText.startsWith('+')
    ? exponentText.slice(1)
    : exponentText;
  const exponent =
    BigInt(normalizedExponent) -
    BigInt(fractionPart.length) +
    BigInt(trailingZeros);
  return { negative, zero: false, digits, exponent };
}

function compareDecimalNumbers(
  left: DecimalNumber,
  right: DecimalNumber,
): -1 | 0 | 1 {
  if (left.zero && right.zero) return 0;
  if (left.zero) return right.negative ? 1 : -1;
  if (right.zero) return left.negative ? -1 : 1;
  if (left.negative !== right.negative) return left.negative ? -1 : 1;
  const magnitude = compareMagnitudes(left, right);
  return left.negative
    ? magnitude === 0
      ? 0
      : magnitude === 1
        ? -1
        : 1
    : magnitude;
}

function compareMagnitudes(
  left: DecimalNumber,
  right: DecimalNumber,
): -1 | 0 | 1 {
  const leftOrder = left.exponent + BigInt(left.digits.length - 1);
  const rightOrder = right.exponent + BigInt(right.digits.length - 1);
  if (leftOrder !== rightOrder) return leftOrder > rightOrder ? 1 : -1;
  const length = Math.max(left.digits.length, right.digits.length);
  for (let index = 0; index < length; index += 1) {
    const leftDigit = index < left.digits.length ? left.digits[index] : '0';
    const rightDigit = index < right.digits.length ? right.digits[index] : '0';
    if (leftDigit !== rightDigit) {
      return (leftDigit ?? '0') > (rightDigit ?? '0') ? 1 : -1;
    }
  }
  return 0;
}

/**
 * Compares a canonical non-negative integer lexeme with a safe native integer
 * without converting the lexeme to `Number`.
 */
function compareCanonicalIntegerToSafeInteger(
  lexeme: string,
  value: number,
): -1 | 0 | 1 {
  const valueLexeme = value.toString(10);
  if (lexeme.length !== valueLexeme.length) {
    return lexeme.length > valueLexeme.length ? 1 : -1;
  }
  if (lexeme === valueLexeme) return 0;
  return lexeme > valueLexeme ? 1 : -1;
}
