import {
  WALKTHROUGH_COMPLETION_WHOLE_CHALLENGE,
  WALKTHROUGH_LIMITS,
  WALKTHROUGH_MAX_ATTEMPT_ID_LENGTH,
  WALKTHROUGH_SCHEMA_V1,
  WALKTHROUGH_SCHEMA_V2,
  type WalkthroughAssetReference,
  type WalkthroughChapter,
  type WalkthroughCheckpointMapping,
  type WalkthroughCondition,
  type WalkthroughContentPin,
  type WalkthroughDeclaration,
  type WalkthroughExit,
  type WalkthroughNamedValue,
  type WalkthroughPackageReference,
  type WalkthroughParseResult,
  type WalkthroughScalar,
  type WalkthroughStep,
  type WalkthroughSupport,
  type WalkthroughTarget,
  type WalkthroughTrainingParseResult,
  type WalkthroughValue,
} from './walkthrough-contract';
import { sha256Hex } from './walkthrough-digest';
import {
  WalkthroughIssueCode,
  WalkthroughContractError,
  type WalkthroughIssue,
} from './walkthrough-error';
import {
  jsonHasMember,
  jsonMember,
  jsonPointerChild,
  jsonPointerIndex,
  parseWalkthroughJson,
  type WalkthroughJson,
} from './walkthrough-json';

export const WALKTHROUGH_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,47}$/u;
const NEWER_SCHEMA_PATTERN = /^datatug-walkthrough\/(0|[2-9]|[1-9][0-9]+)$/u;
const CANONICAL_INTEGER_PATTERN = /^(0|[1-9][0-9]*)$/u;
export const WALKTHROUGH_CHALLENGE_ID_PATTERN = /^[a-z][a-z0-9-]{0,63}$/u;
const LOWER_HEX_64 = /^[0-9a-f]{64}$/u;
const HEX_64 = /^[0-9a-fA-F]{64}$/u;
const HEX_40 = /^[0-9a-fA-F]{40}$/u;

const TOP_LEVEL_FIELDS = new Set([
  'schema',
  'id',
  'version',
  'title',
  'summary',
  'chapters',
  'finish',
]);
const TRAINING_TOP_LEVEL_FIELDS = new Set([...TOP_LEVEL_FIELDS, 'trainingPackage', 'narrative']);
const CHAPTER_FIELDS = new Set([
  'id',
  'formerIds',
  'title',
  'why',
  'requires',
  'requiresReason',
  'continuesFrom',
  'readiness',
  'steps',
]);
const STEP_FIELDS = new Set([
  'id',
  'title',
  'why',
  'hint',
  'modes',
  'target',
  'done',
  'capture',
  'needs',
]);
const TRAINING_STEP_FIELDS = new Set([...STEP_FIELDS, 'kind', 'segmentId']);
const VALUE_FIELDS = new Set(['captured', 'default']);
const EXIT_FIELDS = new Set(['chapter', 'walkthrough', 'target', 'index']);
const ASSET_REFERENCE_FIELDS = new Set(['path', 'sha256', 'bytes']);
const PACKAGE_REFERENCE_FIELDS = new Set([
  'id',
  'revision',
  'path',
  'sha256',
  'bytes',
]);
const CONTENT_PIN_GIT_FIELDS = new Set(['kind', 'commit']);
const CONTENT_PIN_DIGEST_FIELDS = new Set(['kind', 'sha256']);
const CHECKPOINT_FIELDS = new Set(['id', 'completion']);

const TARGET_FIELDS: Readonly<Record<string, ReadonlySet<string>>> = {
  'table-record': new Set(['kind', 'source', 'table', 'key']),
  query: new Set(['kind', 'queryId', 'parameters']),
  board: new Set(['kind', 'boardId', 'parameters', 'tutorial']),
  card: new Set(['kind', 'cardId', 'parameters']),
  related: new Set(['kind', 'source', 'table', 'key', 'meaning']),
  'log-source': new Set(['kind', 'source', 'stream', 'filter']),
  'public-data-provider': new Set(['kind', 'provider']),
  incident: new Set(['kind', 'incident']),
  check: new Set(['kind', 'checkId']),
  none: new Set(['kind']),
};

const TRAINING_TARGET_FIELDS: Readonly<Record<string, ReadonlySet<string>>> = {
  challenge: new Set(['kind', 'challengeId', 'revision']),
  'training-case': new Set(['kind', 'manifestCaseId', 'trainingPackage']),
};

const CONDITION_FIELDS: Readonly<Record<string, ReadonlySet<string>>> = {
  'route-reached': new Set(['kind']),
  'parameter-value': new Set(['kind', 'name', 'equals']),
  'record-selected': new Set(['kind', 'field', 'equals']),
  'query-run': new Set(['kind', 'minRows']),
  'panel-open': new Set(['kind', 'panel']),
  'filter-applied': new Set(['kind', 'field', 'equals']),
  'check-run': new Set(['kind', 'outcome']),
  'incident-open': new Set(['kind']),
  'asset-exists': new Set(['kind', 'asset', 'id']),
  'board-tutorial': new Set(['kind', 'untilCard']),
  acknowledged: new Set(['kind']),
};

const TRAINING_CONDITION_FIELDS: Readonly<Record<string, ReadonlySet<string>>> = {
  'dialogue-finished': new Set(['kind']),
  'challenge-passed': new Set(['kind', 'checkpoints']),
};

const KNOWN_TARGET_KINDS = new Set(Object.keys(TARGET_FIELDS));
const KNOWN_CONDITION_KINDS = new Set(Object.keys(CONDITION_FIELDS));
const TRAINING_TARGET_KINDS = new Set([
  ...KNOWN_TARGET_KINDS,
  ...Object.keys(TRAINING_TARGET_FIELDS),
]);
const TRAINING_CONDITION_KINDS = new Set([
  ...KNOWN_CONDITION_KINDS,
  ...Object.keys(TRAINING_CONDITION_FIELDS),
]);
const CAPTURE_CONDITION_KINDS = new Set([
  'parameter-value',
  'record-selected',
  'incident-open',
]);

export type WalkthroughProfile = 'ordinary' | 'training';

interface CaptureDeclaration {
  readonly name: string;
  readonly ordinal: number;
  readonly path: string;
}

interface CaptureReference {
  readonly name: string;
  readonly ordinal: number;
  readonly path: string;
}

/** Canonical non-negative decimal lexeme; keeping the lexeme avoids float loss. */
function canonicalInteger(value: string): boolean {
  return CANONICAL_INTEGER_PATTERN.test(value);
}

function unicodeLength(value: string): number {
  return Array.from(value).length;
}

function codePointCompare(left: string, right: string): number {
  const leftPoints = Array.from(left);
  const rightPoints = Array.from(right);
  const length = Math.min(leftPoints.length, rightPoints.length);
  for (let index = 0; index < length; index += 1) {
    const difference =
      (leftPoints[index]?.codePointAt(0) ?? 0) -
      (rightPoints[index]?.codePointAt(0) ?? 0);
    if (difference !== 0) return difference;
  }
  return leftPoints.length - rightPoints.length;
}

function issueOf(error: unknown): WalkthroughIssue {
  if (error instanceof WalkthroughContractError) return error.issue;
  return {
    code: WalkthroughIssueCode.invalidJson,
    path: '',
    message: 'invalid JSON',
  };
}

/** @internal Strict object decode shared with the registry/envelope parsers. */
export interface WalkthroughDecodedObject {
  readonly root?: WalkthroughJson;
  readonly issue?: WalkthroughIssue;
}

/** @internal Strict object decode shared with the registry/envelope parsers. */
export function decodeWalkthroughJsonObject(
  bytes: Uint8Array,
): WalkthroughDecodedObject {
  if (bytes.byteLength > WALKTHROUGH_LIMITS.maxDeclarationBytes) {
    return {
      issue: {
        code: WalkthroughIssueCode.tooLarge,
        path: '',
        message: 'declaration exceeds 64 KiB',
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
        message: 'declaration must be valid UTF-8',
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
        message: 'declaration root must be a JSON object',
      },
    };
  }
  return { root };
}

/**
 * Validates one ordinary /1 declaration. `directoryId` is the `<id>` in
 * `walkthroughs/<id>/walkthrough.json`; it must equal the declaration ID.
 * The input bytes are never retained or mutated.
 */
interface ProfileParseResult {
  readonly accepted: boolean;
  readonly newerClient: boolean;
  readonly digest: string;
  readonly definition?: CheckerDeclaration;
  readonly issues: readonly WalkthroughIssue[];
}

/**
 * Validates one ordinary /1 declaration. `directoryId` is the `<id>` in
 * `walkthroughs/<id>/walkthrough.json`; it must equal the declaration ID. The
 * input bytes are never retained or mutated. A /2 declaration is reported as a
 * newer-client result exactly as before the explicit /2 entry point existed.
 */
export function parseWalkthroughDeclaration(
  directoryId: string,
  bytes: Uint8Array,
): WalkthroughParseResult {
  return parseWithProfile(directoryId, bytes, 'ordinary') as WalkthroughParseResult;
}

/**
 * Validates one explicit datatug-walkthrough/2 declaration. It shares the
 * ordinary JSON/variant machinery without widening ordinary /1 admission. The
 * returned definition is structurally valid only: package, Case, challenge and
 * source-context authority still require `resolveWalkthroughTraining`.
 */
export function parseWalkthroughTrainingDeclaration(
  directoryId: string,
  bytes: Uint8Array,
): WalkthroughTrainingParseResult {
  return parseWithProfile(
    directoryId,
    bytes,
    'training',
  ) as unknown as WalkthroughTrainingParseResult;
}

function parseWithProfile(
  directoryId: string,
  bytes: Uint8Array,
  profile: WalkthroughProfile,
): ProfileParseResult {
  const digest = sha256Hex(bytes);
  const decoded = decodeWalkthroughJsonObject(bytes);
  if (decoded.issue !== undefined) {
    return refusal(digest, decoded.issue);
  }
  const root = decoded.root;
  if (root === undefined) {
    return refusal(digest, {
      code: WalkthroughIssueCode.invalidJson,
      path: '',
      message: 'invalid JSON',
    });
  }
  const schemaValue = jsonMember(root, 'schema');
  if (schemaValue === undefined) {
    return refusal(digest, {
      code: WalkthroughIssueCode.missingField,
      path: '/schema',
      message: 'required field is missing',
    });
  }
  if (schemaValue.kind !== 'string') {
    return refusal(digest, {
      code: WalkthroughIssueCode.invalidType,
      path: '/schema',
      message: 'schema must be a string',
    });
  }
  const expectedSchema =
    profile === 'training' ? WALKTHROUGH_SCHEMA_V2 : WALKTHROUGH_SCHEMA_V1;
  if (schemaValue.value !== expectedSchema) {
    const newer =
      profile === 'training'
        ? isLaterMajor(schemaValue.value, '2')
        : NEWER_SCHEMA_PATTERN.test(schemaValue.value);
    if (newer) {
      return { accepted: false, newerClient: true, digest, issues: [] };
    }
    return refusal(digest, {
      code: WalkthroughIssueCode.invalidValue,
      path: '/schema',
      message: `schema must be "${expectedSchema}"`,
    });
  }
  const checker = new Checker(profile);
  const definition = checker.declaration(root, directoryId);
  if (checker.issues.length === 0) {
    return {
      accepted: true,
      newerClient: false,
      digest,
      definition: { ...definition, revision: digest },
      issues: [],
    };
  }
  return {
    accepted: false,
    newerClient: false,
    digest,
    issues: checker.issues,
  };
}

function schemaMajor(schema: string): string | undefined {
  if (!NEWER_SCHEMA_PATTERN.test(schema)) return undefined;
  return schema.slice('datatug-walkthrough/'.length);
}

function isLaterMajor(schema: string, bound: string): boolean {
  const major = schemaMajor(schema);
  if (major === undefined) return false;
  if (major.length !== bound.length) return major.length > bound.length;
  return major > bound;
}

function refusal(digest: string, issue: WalkthroughIssue): ProfileParseResult {
  return { accepted: false, newerClient: false, digest, issues: [issue] };
}

/** @internal Shared closed-shape machinery; not part of the documented API. */
export interface CheckerDeclaration extends WalkthroughDeclaration {
  readonly trainingPackage?: WalkthroughPackageReference;
  readonly narrative?: WalkthroughAssetReference;
}

/** @internal Shared closed-shape machinery; not part of the documented API. */
export class Checker {

  readonly issues: WalkthroughIssue[] = [];
  nextStepOrdinal = 0;
  readonly chapterIdentities = new Map<string, string>();
  readonly stepIdentities = new Map<string, string>();
  readonly captures: CaptureDeclaration[] = [];
  readonly captureRefs: CaptureReference[] = [];
  readonly chapterPaths: string[] = [];
  trainingPackage: WalkthroughPackageReference | undefined;

  constructor(readonly profile: WalkthroughProfile = 'ordinary') {}

  report(code: WalkthroughIssueCode, path: string, message: string): void {
    this.issues.push({ code, path, message });
  }

  declaration(
    root: WalkthroughJson,
    directoryId: string,
  ): CheckerDeclaration {
    this.rejectUnknown(
      root,
      '',
      this.profile === 'training' ? TRAINING_TOP_LEVEL_FIELDS : TOP_LEVEL_FIELDS,
    );
    const id = this.requiredId(root, '', 'id');
    if (id !== '' && id !== directoryId) {
      this.report(
        WalkthroughIssueCode.invalidValue,
        '/id',
        `declaration id "${id}" must equal directory id "${directoryId}"`,
      );
    }
    const version = this.versionField(root, '');
    const title = this.textLimited(root, '', 'title', 120, true);
    const summary = this.textLimited(root, '', 'summary', 0, false);

    let trainingPackage: WalkthroughPackageReference | undefined;
    let narrative: WalkthroughAssetReference | undefined;
    if (this.profile === 'training') {
      const packageValue = jsonMember(root, 'trainingPackage');
      if (packageValue === undefined) {
        this.report(
          WalkthroughIssueCode.missingField,
          '/trainingPackage',
          'required field is missing',
        );
      } else {
        trainingPackage = this.packageReference(packageValue, '/trainingPackage');
        this.trainingPackage = trainingPackage;
      }
      const narrativeValue = jsonMember(root, 'narrative');
      if (narrativeValue === undefined) {
        this.report(
          WalkthroughIssueCode.missingField,
          '/narrative',
          'required field is missing',
        );
      } else {
        narrative = this.assetReference(narrativeValue, '/narrative');
      }
    }

    const chapters: WalkthroughChapter[] = [];
    const chapterValues = this.arrayField(root, '', 'chapters', true, 1, 20);
    let totalSteps = 0;
    for (const [index, chapterValue] of (chapterValues ?? []).entries()) {
      const path = jsonPointerIndex('/chapters', index);
      this.chapterPaths.push(path);
      const chapter = this.chapter(chapterValue, path);
      totalSteps += chapter.steps.length;
      chapters.push(chapter);
    }
    if (totalSteps > WALKTHROUGH_LIMITS.maxSteps) {
      this.report(
        WalkthroughIssueCode.tooMany,
        '/chapters',
        `walkthrough declares ${totalSteps} steps; the maximum is ${WALKTHROUGH_LIMITS.maxSteps}`,
      );
    }

    let finish: WalkthroughExit = { kind: 'index' };
    const finishValue = jsonMember(root, 'finish');
    if (finishValue !== undefined) {
      finish = this.exit(finishValue, '/finish');
    }

    this.checkChapterReferences(chapters, finish);
    this.checkCaptures();
    return {
      schema:
        this.profile === 'training'
          ? WALKTHROUGH_SCHEMA_V2
          : WALKTHROUGH_SCHEMA_V1,
      id,
      version,
      title,
      summary,
      chapters,
      finish,
      revision: '',
      ...(trainingPackage === undefined ? {} : { trainingPackage }),
      ...(narrative === undefined ? {} : { narrative }),
    };
  }

  chapter(value: WalkthroughJson, path: string): WalkthroughChapter {
    if (value.kind !== 'object') {
      this.report(WalkthroughIssueCode.invalidType, path, 'must be a JSON object');
      return emptyChapter();
    }
    this.rejectUnknown(value, path, CHAPTER_FIELDS);

    const id = this.requiredId(value, path, 'id');
    this.recordChapterIdentity(id, jsonPointerChild(path, 'id'));

    const formerIds: string[] = [];
    const formerValues = this.optionalArray(value, path, 'formerIds');
    for (const [index, formerValue] of (formerValues ?? []).entries()) {
      const formerPath = jsonPointerIndex(
        jsonPointerChild(path, 'formerIds'),
        index,
      );
      const former = this.idValue(formerValue, formerPath);
      if (former !== '') {
        formerIds.push(former);
        this.recordChapterIdentity(former, formerPath);
      }
    }
    const title = this.textLimited(value, path, 'title', 120, true);
    const why = this.textLimited(value, path, 'why', 400, true);

    let requires = 'anonymous';
    const requiresValue = jsonMember(value, 'requires');
    if (requiresValue !== undefined) {
      if (requiresValue.kind !== 'string') {
        this.report(
          WalkthroughIssueCode.invalidType,
          jsonPointerChild(path, 'requires'),
          'must be a string',
        );
      } else if (
        requiresValue.value !== 'anonymous' &&
        requiresValue.value !== 'signed-in' &&
        requiresValue.value !== 'training-copy'
      ) {
        this.report(
          WalkthroughIssueCode.invalidValue,
          jsonPointerChild(path, 'requires'),
          'requires must be anonymous, signed-in or training-copy',
        );
      } else {
        requires = requiresValue.value;
      }
    }
    const requiresReason = this.textLimited(
      value,
      path,
      'requiresReason',
      400,
      false,
    );
    if (requires !== 'anonymous') {
      const reasonValue = jsonMember(value, 'requiresReason');
      if (reasonValue === undefined) {
        this.report(
          WalkthroughIssueCode.missingField,
          jsonPointerChild(path, 'requiresReason'),
          'requiresReason is required for a gated chapter',
        );
      } else if (reasonValue.kind === 'string' && reasonValue.value === '') {
        this.report(
          WalkthroughIssueCode.invalidValue,
          jsonPointerChild(path, 'requiresReason'),
          'requiresReason must not be empty',
        );
      }
    }

    const continuesFrom = this.optionalId(value, path, 'continuesFrom');

    let readiness: WalkthroughCondition | undefined;
    let readinessPresent = false;
    const readinessValue = jsonMember(value, 'readiness');
    if (readinessValue !== undefined) {
      readinessPresent = true;
      const condition = this.condition(
        readinessValue,
        jsonPointerChild(path, 'readiness'),
      );
      if (condition.support !== 'supported' || condition.kind !== 'asset-exists') {
        this.report(
          WalkthroughIssueCode.invalidValue,
          jsonPointerChild(jsonPointerChild(path, 'readiness'), 'kind'),
          'readiness must be an asset-exists condition',
        );
      }
      readiness = condition;
    }

    const steps: WalkthroughStep[] = [];
    const stepValues = this.arrayField(value, path, 'steps', true, 1, 30);
    for (const [index, stepValue] of (stepValues ?? []).entries()) {
      steps.push(
        this.step(
          stepValue,
          jsonPointerIndex(jsonPointerChild(path, 'steps'), index),
          readinessPresent,
        ),
      );
    }
    if (this.profile === 'training') {
      this.checkChapterCheckpoints(steps, path);
    }
    let entryStepId = '';
    let entryFound = false;
    if (steps.length > 0) {
      for (const [index, stepValue] of steps.entries()) {
        if (!stepValue.modes.includes('explore')) continue;
        entryFound = true;
        entryStepId = stepValue.id;
        if (stepValue.target.support === 'supported' && stepValue.target.kind === 'none') {
          this.report(
            WalkthroughIssueCode.invalidEntryTarget,
            `${jsonPointerIndex(jsonPointerChild(path, 'steps'), index)}/target`,
            'the first Explore entry target must not be none',
          );
        }
        break;
      }
      if (!entryFound) {
        this.report(
          WalkthroughIssueCode.missingExploreEntry,
          jsonPointerChild(path, 'steps'),
          'chapter has no step available in explore mode',
        );
      }
    }

    return {
      id,
      formerIds,
      title,
      why,
      requires,
      requiresReason,
      continuesFrom,
      ...(readiness === undefined ? {} : { readiness }),
      steps,
      entryStepId,
    };
  }

  step(
    value: WalkthroughJson,
    path: string,
    chapterHasReadiness: boolean,
  ): WalkthroughStep {
    let modes: string[] = ['guided', 'explore'];
    let id = '';
    let title = '';
    let why = '';
    let hint = '';
    let target: WalkthroughTarget = { kind: '', support: 'needs-newer' };
    let done: WalkthroughCondition = { kind: '', support: 'needs-newer' };
    let capture = '';
    let needs = '';
    if (value.kind !== 'object') {
      this.report(WalkthroughIssueCode.invalidType, path, 'must be a JSON object');
      this.nextStepOrdinal += 1;
      return {
        id,
        title,
        why,
        hint,
        modes,
        target,
        done,
        capture,
        needs,
        support: 'supported',
      };
    }
    const ordinal = this.nextStepOrdinal;
    this.nextStepOrdinal += 1;
    this.rejectUnknown(
      value,
      path,
      this.profile === 'training' ? TRAINING_STEP_FIELDS : STEP_FIELDS,
    );
    const kind = this.profile === 'training' ? this.parseStepKind(value, path) : '';

    id = this.requiredId(value, path, 'id');
    if (id !== '') {
      const existing = this.stepIdentities.get(id);
      if (existing !== undefined) {
        this.report(
          WalkthroughIssueCode.duplicateId,
          jsonPointerChild(path, 'id'),
          `step id "${id}" is already declared at ${existing}`,
        );
      } else {
        this.stepIdentities.set(id, jsonPointerChild(path, 'id'));
      }
    }
    title = this.textLimited(value, path, 'title', 120, true);
    why = this.textLimited(value, path, 'why', 400, true);
    hint = this.textLimited(value, path, 'hint', 400, false);

    const modesValue = jsonMember(value, 'modes');
    if (modesValue !== undefined) {
      if (modesValue.kind !== 'array') {
        this.report(
          WalkthroughIssueCode.invalidType,
          jsonPointerChild(path, 'modes'),
          'modes must be an array',
        );
      } else {
        const parsedModes: string[] = [];
        for (const [index, modeValue] of modesValue.items.entries()) {
          const modePath = jsonPointerIndex(jsonPointerChild(path, 'modes'), index);
          if (modeValue.kind !== 'string') {
            this.report(WalkthroughIssueCode.invalidType, modePath, 'mode must be a string');
            continue;
          }
          if (modeValue.value !== 'guided' && modeValue.value !== 'explore') {
            this.report(
              WalkthroughIssueCode.invalidValue,
              modePath,
              'mode must be guided or explore',
            );
            continue;
          }
          parsedModes.push(modeValue.value);
        }
        modes = parsedModes;
      }
    }

    const targetValue = jsonMember(value, 'target');
    if (targetValue === undefined) {
      this.report(
        WalkthroughIssueCode.missingField,
        jsonPointerChild(path, 'target'),
        'required field is missing',
      );
    } else {
      target = this.target(targetValue, jsonPointerChild(path, 'target'), ordinal);
    }
    const doneValue = jsonMember(value, 'done');
    if (doneValue === undefined) {
      this.report(
        WalkthroughIssueCode.missingField,
        jsonPointerChild(path, 'done'),
        'required field is missing',
      );
    } else {
      done = this.condition(doneValue, jsonPointerChild(path, 'done'));
    }

    const support: WalkthroughSupport =
      target.support === 'supported' && done.support === 'supported'
        ? 'supported'
        : 'needs-newer';

    capture = this.optionalId(value, path, 'capture');
    if (capture !== '') {
      if (kind === 'scripted-dialogue') {
        this.report(
          WalkthroughIssueCode.captureNotAllowed,
          jsonPointerChild(path, 'capture'),
          'a scripted-dialogue step cannot capture',
        );
      } else if (kind === 'challenge') {
        this.report(
          WalkthroughIssueCode.captureNotAllowed,
          jsonPointerChild(path, 'capture'),
          'a challenge step cannot capture',
        );
      } else if (
        done.support === 'supported' &&
        !CAPTURE_CONDITION_KINDS.has(done.kind)
      ) {
        this.report(
          WalkthroughIssueCode.captureNotAllowed,
          jsonPointerChild(path, 'capture'),
          'capture is allowed only on parameter-value, record-selected and incident-open',
        );
      }
      this.captures.push({
        name: capture,
        ordinal,
        path: jsonPointerChild(path, 'capture'),
      });
    }

    const needsValue = jsonMember(value, 'needs');
    if (needsValue !== undefined) {
      if (needsValue.kind !== 'string') {
        this.report(
          WalkthroughIssueCode.invalidType,
          jsonPointerChild(path, 'needs'),
          'must be a string',
        );
      } else if (needsValue.value !== 'readiness') {
        this.report(
          WalkthroughIssueCode.invalidValue,
          jsonPointerChild(path, 'needs'),
          'needs must be readiness',
        );
      } else {
        needs = needsValue.value;
        if (!chapterHasReadiness) {
          this.report(
            WalkthroughIssueCode.invalidReference,
            jsonPointerChild(path, 'needs'),
            'needs readiness requires the chapter to declare readiness',
          );
        }
      }
    }

    return {
      id,
      title,
      why,
      hint,
      modes,
      target,
      done,
      capture,
      needs,
      support,
      ...(this.profile === 'training'
        ? {
            kind,
            segmentId: this.checkStepVariant(
              value,
              path,
              kind,
              target,
              done,
              capture,
              needs,
            ),
          }
        : {}),
    };
  }

  /**
   * Applies the closed /2 step-kind registry. An unknown kind is reported and
   * an empty kind stops further variant checks.
   */
  parseStepKind(value: WalkthroughJson, path: string): string {
    let kind = 'standard';
    const kindValue = jsonMember(value, 'kind');
    if (kindValue !== undefined) {
      if (kindValue.kind !== 'string') {
        this.report(
          WalkthroughIssueCode.invalidType,
          jsonPointerChild(path, 'kind'),
          'must be a string',
        );
        return '';
      }
      if (
        kindValue.value !== 'standard' &&
        kindValue.value !== 'scripted-dialogue' &&
        kindValue.value !== 'challenge'
      ) {
        this.report(
          WalkthroughIssueCode.invalidValue,
          jsonPointerChild(path, 'kind'),
          'step kind must be standard, scripted-dialogue or challenge',
        );
        return '';
      }
      kind = kindValue.value;
    }
    return kind;
  }

  /**
   * Applies the exact /2 variant pairings. An unknown target or condition kind
   * keeps the ordinary step-local newer-client policy.
   */
  checkStepVariant(
    value: WalkthroughJson,
    path: string,
    kind: string,
    target: WalkthroughTarget,
    done: WalkthroughCondition,
    capture: string,
    needs: string,
  ): string {
    if (kind === '') return '';
    const segmentId = this.optionalId(value, path, 'segmentId');
    const segmentPresent = jsonHasMember(value, 'segmentId');
    switch (kind) {
      case 'standard':
        if (segmentPresent) {
          this.report(
            WalkthroughIssueCode.invalidValue,
            jsonPointerChild(path, 'segmentId'),
            'segmentId is allowed only on a scripted-dialogue step',
          );
        }
        if (target.support === 'supported' && target.kind === 'challenge') {
          this.report(
            WalkthroughIssueCode.invalidValue,
            jsonPointerChild(jsonPointerChild(path, 'target'), 'kind'),
            'a challenge target requires a challenge step',
          );
        }
        if (
          done.support === 'supported' &&
          (done.kind === 'challenge-passed' ||
            done.kind === 'dialogue-finished')
        ) {
          this.report(
            WalkthroughIssueCode.invalidValue,
            jsonPointerChild(jsonPointerChild(path, 'done'), 'kind'),
            `${done.kind} requires a scripted-dialogue or challenge step`,
          );
        }
        break;
      case 'scripted-dialogue':
        if (!segmentPresent) {
          this.report(
            WalkthroughIssueCode.missingField,
            jsonPointerChild(path, 'segmentId'),
            'required field is missing',
          );
        }
        if (target.support === 'supported' && target.kind !== 'none') {
          this.report(
            WalkthroughIssueCode.invalidValue,
            jsonPointerChild(jsonPointerChild(path, 'target'), 'kind'),
            'a scripted-dialogue target must be none',
          );
        }
        if (done.support === 'supported' && done.kind !== 'dialogue-finished') {
          this.report(
            WalkthroughIssueCode.invalidValue,
            jsonPointerChild(jsonPointerChild(path, 'done'), 'kind'),
            'a scripted-dialogue done must be dialogue-finished',
          );
        }
        if (needs !== '') {
          this.report(
            WalkthroughIssueCode.invalidValue,
            jsonPointerChild(path, 'needs'),
            'needs is not allowed on a scripted-dialogue step',
          );
        }
        break;
      case 'challenge':
        if (segmentPresent) {
          this.report(
            WalkthroughIssueCode.invalidValue,
            jsonPointerChild(path, 'segmentId'),
            'segmentId is allowed only on a scripted-dialogue step',
          );
        }
        if (target.support === 'supported' && target.kind !== 'challenge') {
          this.report(
            WalkthroughIssueCode.invalidValue,
            jsonPointerChild(jsonPointerChild(path, 'target'), 'kind'),
            'a challenge step target must be a challenge target',
          );
        }
        if (done.support === 'supported' && done.kind !== 'challenge-passed') {
          this.report(
            WalkthroughIssueCode.invalidValue,
            jsonPointerChild(jsonPointerChild(path, 'done'), 'kind'),
            'a challenge step done must be challenge-passed',
          );
        }
        break;
    }
    return segmentId;
  }

  /** Rejects a checkpoint id repeated within one chapter. */
  checkChapterCheckpoints(steps: readonly WalkthroughStep[], path: string): void {
    const seen = new Map<string, string>();
    const stepsPath = jsonPointerChild(path, 'steps');
    for (const [stepIndex, step] of steps.entries()) {
      const checkpoints = step.done.checkpoints;
      if (step.done.kind !== 'challenge-passed' || checkpoints === undefined) {
        continue;
      }
      const checkpointsPath = jsonPointerChild(
        jsonPointerChild(jsonPointerIndex(stepsPath, stepIndex), 'done'),
        'checkpoints',
      );
      for (const [checkpointIndex, checkpoint] of checkpoints.entries()) {
        if (checkpoint.id === '') continue;
        const checkpointPath = `${jsonPointerIndex(checkpointsPath, checkpointIndex)}/id`;
        const existing = seen.get(checkpoint.id);
        if (existing !== undefined) {
          this.report(
            WalkthroughIssueCode.duplicateId,
            checkpointPath,
            `checkpoint id "${checkpoint.id}" is already declared at ${existing}`,
          );
          continue;
        }
        seen.set(checkpoint.id, checkpointPath);
      }
    }
  }

  target(
    value: WalkthroughJson,
    path: string,
    ordinal: number,
  ): WalkthroughTarget {
    if (value.kind !== 'object') {
      this.report(WalkthroughIssueCode.invalidType, path, 'must be a JSON object');
      return { kind: '', support: 'needs-newer' };
    }
    const kindValue = jsonMember(value, 'kind');
    if (kindValue === undefined) {
      this.report(
        WalkthroughIssueCode.missingField,
        jsonPointerChild(path, 'kind'),
        'required field is missing',
      );
      return { kind: '', support: 'needs-newer' };
    }
    if (kindValue.kind !== 'string') {
      this.report(
        WalkthroughIssueCode.invalidType,
        jsonPointerChild(path, 'kind'),
        'kind must be a string',
      );
      return { kind: '', support: 'needs-newer' };
    }
    const kind = kindValue.value;
    const knownKinds =
      this.profile === 'training' ? TRAINING_TARGET_KINDS : KNOWN_TARGET_KINDS;
    if (!knownKinds.has(kind)) {
      return { kind, support: 'needs-newer' };
    }
    this.rejectUnknown(
      value,
      path,
      TARGET_FIELDS[kind] ?? TRAINING_TARGET_FIELDS[kind] ?? new Set<string>(),
    );
    switch (kind) {
      case 'table-record':
        return {
          kind,
          support: 'supported',
          source: this.assetString(value, path, 'source', true),
          table: this.assetString(value, path, 'table', true),
          key: this.namedValues(value, path, 'key', false, ordinal, false),
        };
      case 'query':
        return {
          kind,
          support: 'supported',
          queryId: this.assetString(value, path, 'queryId', true),
          parameters: this.namedValues(value, path, 'parameters', false, ordinal, false),
        };
      case 'board':
        return {
          kind,
          support: 'supported',
          boardId: this.assetString(value, path, 'boardId', true),
          parameters: this.namedValues(value, path, 'parameters', false, ordinal, false),
          tutorial: this.boolField(value, path, 'tutorial', false) ?? false,
        };
      case 'card':
        return {
          kind,
          support: 'supported',
          cardId: this.assetString(value, path, 'cardId', true),
          parameters: this.namedValues(value, path, 'parameters', false, ordinal, false),
        };
      case 'related':
        return {
          kind,
          support: 'supported',
          source: this.assetString(value, path, 'source', true),
          table: this.assetString(value, path, 'table', true),
          key: this.namedValues(value, path, 'key', true, ordinal, false),
          meaning: this.optionalText(value, path, 'meaning'),
        };
      case 'log-source':
        return {
          kind,
          support: 'supported',
          source: this.assetString(value, path, 'source', true),
          stream: this.optionalText(value, path, 'stream'),
          filter: this.namedValues(value, path, 'filter', false, ordinal, false),
        };
      case 'public-data-provider':
        return {
          kind,
          support: 'supported',
          provider: this.assetString(value, path, 'provider', true),
        };
      case 'incident': {
        const incidentValue = jsonMember(value, 'incident');
        return {
          kind,
          support: 'supported',
          ...(incidentValue === undefined
            ? {}
            : {
                incident: this.value(
                  incidentValue,
                  jsonPointerChild(path, 'incident'),
                  ordinal,
                  true,
                ),
              }),
        };
      }
      case 'check':
        return {
          kind,
          support: 'supported',
          checkId: this.assetString(value, path, 'checkId', true),
        };
      case 'none':
        return { kind, support: 'supported' };
      case 'challenge':
        return {
          kind,
          support: 'supported',
          challengeId: this.challengeId(value, path),
          revision: this.challengeRevisionNamed(value, path, 'revision'),
        };
      case 'training-case': {
        const parsed = {
          manifestCaseId: this.requiredId(value, path, 'manifestCaseId'),
          trainingPackage: this.packageReferenceField(
            value,
            path,
            'trainingPackage',
          ),
        };
        const declared = this.trainingPackage;
        if (
          declared !== undefined &&
          declared.path !== '' &&
          parsed.trainingPackage.path !== '' &&
          !samePackageReference(declared, parsed.trainingPackage)
        ) {
          this.report(
            WalkthroughIssueCode.mismatch,
            jsonPointerChild(
              jsonPointerChild(path, 'trainingPackage'),
              'id',
            ),
            'training-case trainingPackage must equal the declaration trainingPackage field for field',
          );
        }
        return { kind, support: 'supported', ...parsed };
      }
    }
    return { kind, support: 'supported' };
  }

  condition(
    value: WalkthroughJson,
    path: string,
  ): WalkthroughCondition {
    if (value.kind !== 'object') {
      this.report(WalkthroughIssueCode.invalidType, path, 'must be a JSON object');
      return { kind: '', support: 'needs-newer' };
    }
    const kindValue = jsonMember(value, 'kind');
    if (kindValue === undefined) {
      this.report(
        WalkthroughIssueCode.missingField,
        jsonPointerChild(path, 'kind'),
        'required field is missing',
      );
      return { kind: '', support: 'needs-newer' };
    }
    if (kindValue.kind !== 'string') {
      this.report(
        WalkthroughIssueCode.invalidType,
        jsonPointerChild(path, 'kind'),
        'kind must be a string',
      );
      return { kind: '', support: 'needs-newer' };
    }
    const kind = kindValue.value;
    const knownKinds =
      this.profile === 'training'
        ? TRAINING_CONDITION_KINDS
        : KNOWN_CONDITION_KINDS;
    if (!knownKinds.has(kind)) {
      return { kind, support: 'needs-newer' };
    }
    this.rejectUnknown(
      value,
      path,
      CONDITION_FIELDS[kind] ??
        TRAINING_CONDITION_FIELDS[kind] ??
        new Set<string>(),
    );
    switch (kind) {
      case 'parameter-value': {
        const equals = this.optionalLiteral(value, path, 'equals');
        return {
          kind,
          support: 'supported',
          name: this.assetString(value, path, 'name', true),
          ...(equals === undefined ? {} : { equals }),
        };
      }
      case 'record-selected': {
        const equals = this.optionalLiteral(value, path, 'equals');
        return {
          kind,
          support: 'supported',
          field: this.optionalText(value, path, 'field'),
          ...(equals === undefined ? {} : { equals }),
        };
      }
      case 'query-run': {
        const minRows = this.optionalInteger(value, path, 'minRows');
        return {
          kind,
          support: 'supported',
          ...(minRows === undefined ? {} : { minRows }),
        };
      }
      case 'panel-open':
        return {
          kind,
          support: 'supported',
          panel: this.enumField(value, path, 'panel', true, [
            'related',
            'record-details',
            'query-inspection',
            'log-entry',
          ]),
        };
      case 'filter-applied': {
        const equals = this.optionalLiteral(value, path, 'equals');
        return {
          kind,
          support: 'supported',
          field: this.assetString(value, path, 'field', true),
          ...(equals === undefined ? {} : { equals }),
        };
      }
      case 'check-run': {
        const outcome = this.enumField(value, path, 'outcome', false, [
          'pass',
          'fail',
        ]);
        return {
          kind,
          support: 'supported',
          ...(outcome === '' ? {} : { outcome }),
        };
      }
      case 'asset-exists':
        return {
          kind,
          support: 'supported',
          asset: this.enumField(value, path, 'asset', true, [
            'query',
            'board',
            'card',
            'check',
            'meaning-mapping',
            'incident',
          ]),
          id: this.assetString(value, path, 'id', true),
        };
      case 'board-tutorial':
        return {
          kind,
          support: 'supported',
          untilCard: this.optionalText(value, path, 'untilCard'),
        };
      case 'dialogue-finished':
        return { kind, support: 'supported' };
      case 'challenge-passed':
        return {
          kind,
          support: 'supported',
          checkpoints: this.checkpointMappings(value, path),
        };
      default:
        return { kind, support: 'supported' };
    }
  }

  /** Parses exactly one closed {id, completion: whole-challenge} mapping. */
  checkpointMappings(
    object: WalkthroughJson,
    path: string,
  ): readonly WalkthroughCheckpointMapping[] {
    const values = this.arrayField(object, path, 'checkpoints', true, 1, 1);
    const mappings: WalkthroughCheckpointMapping[] = [];
    for (const [index, value] of (values ?? []).entries()) {
      const mappingPath = jsonPointerIndex(
        jsonPointerChild(path, 'checkpoints'),
        index,
      );
      if (value.kind !== 'object') {
        this.report(
          WalkthroughIssueCode.invalidType,
          mappingPath,
          'must be a JSON object',
        );
        continue;
      }
      this.rejectUnknown(value, mappingPath, CHECKPOINT_FIELDS);
      mappings.push({
        id: this.requiredId(value, mappingPath, 'id'),
        completion: this.enumField(value, mappingPath, 'completion', true, [
          WALKTHROUGH_COMPLETION_WHOLE_CHALLENGE,
        ]),
      });
    }
    return mappings;
  }

  exit(value: WalkthroughJson, path: string): WalkthroughExit {
    if (value.kind !== 'object') {
      this.report(WalkthroughIssueCode.invalidType, path, 'must be a JSON object');
      return { kind: 'index' };
    }
    this.rejectUnknown(value, path, EXIT_FIELDS);
    let count = 0;
    for (const name of EXIT_FIELDS) {
      if (jsonHasMember(value, name)) count += 1;
    }
    if (count !== 1) {
      this.report(
        WalkthroughIssueCode.invalidValue,
        path,
        'exactly one exit variant is required',
      );
    }
    if (jsonHasMember(value, 'chapter')) {
      return { kind: 'chapter', chapter: this.requiredId(value, path, 'chapter') };
    }
    if (jsonHasMember(value, 'walkthrough')) {
      return {
        kind: 'walkthrough',
        walkthrough: this.requiredId(value, path, 'walkthrough'),
      };
    }
    const targetValue = jsonMember(value, 'target');
    if (targetValue !== undefined) {
      return {
        kind: 'target',
        target: this.target(targetValue, jsonPointerChild(path, 'target'), this.nextStepOrdinal),
      };
    }
    if (jsonHasMember(value, 'index')) {
      const index = this.boolField(value, path, 'index', true);
      if (index !== undefined && !index) {
        this.report(
          WalkthroughIssueCode.invalidValue,
          jsonPointerChild(path, 'index'),
          'index must be true',
        );
      }
      return { kind: 'index' };
    }
    return { kind: 'index' };
  }

  value(
    value: WalkthroughJson,
    path: string,
    ordinal: number,
    allowNullDefault: boolean,
  ): WalkthroughValue {
    if (value.kind === 'object') {
      this.rejectUnknown(value, path, VALUE_FIELDS);
      const capturedValue = jsonMember(value, 'captured');
      const defaultValue = jsonMember(value, 'default');
      if (capturedValue === undefined && defaultValue === undefined) {
        this.report(
          WalkthroughIssueCode.invalidType,
          path,
          'must be a JSON scalar or a {captured, default} object',
        );
        return { kind: 'literal', value: { kind: 'null' } };
      }
      if (capturedValue === undefined) {
        this.report(
          WalkthroughIssueCode.missingField,
          jsonPointerChild(path, 'captured'),
          'required field is missing',
        );
        return { kind: 'literal', value: { kind: 'null' } };
      }
      if (capturedValue.kind !== 'string') {
        this.report(
          WalkthroughIssueCode.invalidType,
          jsonPointerChild(path, 'captured'),
          'must be a string',
        );
        return { kind: 'literal', value: { kind: 'null' } };
      }
      const capture = this.checkId(
        capturedValue.value,
        jsonPointerChild(path, 'captured'),
      );
      if (capture !== '') {
        this.captureRefs.push({
          name: capture,
          ordinal,
          path: jsonPointerChild(path, 'captured'),
        });
      }
      if (defaultValue === undefined) {
        this.report(
          WalkthroughIssueCode.missingDefault,
          jsonPointerChild(path, 'default'),
          'a captured value requires a literal default',
        );
        return {
          kind: 'captured',
          capture,
          default: { kind: 'null' },
        };
      }
      return {
        kind: 'captured',
        capture,
        default: this.scalarValue(
          defaultValue,
          jsonPointerChild(path, 'default'),
          allowNullDefault,
        ),
      };
    }
    if (value.kind === 'array') {
      this.report(
        WalkthroughIssueCode.invalidType,
        path,
        'must be a JSON scalar or a {captured, default} object',
      );
      return { kind: 'literal', value: { kind: 'null' } };
    }
    return {
      kind: 'literal',
      value: this.scalarValue(value, path, true),
    };
  }

  scalarValue(
    value: WalkthroughJson,
    path: string,
    allowNull: boolean,
  ): WalkthroughScalar {
    switch (value.kind) {
      case 'null':
        if (!allowNull) {
          this.report(
            WalkthroughIssueCode.invalidValue,
            path,
            'null is not allowed here',
          );
        }
        return { kind: 'null' };
      case 'boolean':
        return { kind: 'boolean', value: value.value };
      case 'number':
        return { kind: 'number', lexeme: value.lexeme };
      case 'string':
        return { kind: 'string', value: value.value };
      default:
        this.report(
          WalkthroughIssueCode.invalidType,
          path,
          'must be a JSON scalar',
        );
        return { kind: 'null' };
    }
  }

  namedValues(
    object: WalkthroughJson,
    path: string,
    name: string,
    required: boolean,
    ordinal: number,
    allowNullDefault: boolean,
  ): readonly WalkthroughNamedValue[] {
    const value = jsonMember(object, name);
    if (value === undefined) {
      if (required) {
        this.report(
          WalkthroughIssueCode.missingField,
          jsonPointerChild(path, name),
          'required field is missing',
        );
      }
      return [];
    }
    if (value.kind !== 'object') {
      this.report(
        WalkthroughIssueCode.invalidType,
        jsonPointerChild(path, name),
        'must be a JSON object',
      );
      return [];
    }
    const values: WalkthroughNamedValue[] = value.members.map((member) => ({
      name: member.key,
      value: this.value(
        member.value,
        jsonPointerChild(jsonPointerChild(path, name), member.key),
        ordinal,
        allowNullDefault,
      ),
    }));
    values.sort((left, right) => codePointCompare(left.name, right.name));
    return values;
  }

  checkChapterReferences(
    chapters: readonly WalkthroughChapter[],
    finish: WalkthroughExit,
  ): void {
    const index = new Map<string, number>();
    for (const [position, chapter] of chapters.entries()) {
      if (chapter.id !== '' && !index.has(chapter.id)) {
        index.set(chapter.id, position);
      }
    }
    for (const [position, chapter] of chapters.entries()) {
      const path = this.chapterPaths[position] ?? '';
      if (chapter.continuesFrom !== '') {
        const target = index.get(chapter.continuesFrom);
        if (target === undefined || target >= position) {
          this.report(
            WalkthroughIssueCode.invalidReference,
            jsonPointerChild(path, 'continuesFrom'),
            'continuesFrom must name an earlier chapter',
          );
        }
      }
      if (chapter.readiness !== undefined && chapter.continuesFrom === '') {
        this.report(
          WalkthroughIssueCode.missingField,
          jsonPointerChild(path, 'continuesFrom'),
          'readiness requires continuesFrom',
        );
      }
    }
    if (finish.kind === 'chapter' && !index.has(finish.chapter)) {
      this.report(
        WalkthroughIssueCode.invalidReference,
        '/finish/chapter',
        'finish chapter reference does not resolve',
      );
    }
  }

  checkCaptures(): void {
    const seen = new Map<string, CaptureDeclaration>();
    const first = new Map<string, CaptureDeclaration>();
    for (const declaration of this.captures) {
      const existing = seen.get(declaration.name);
      if (existing !== undefined) {
        this.report(
          WalkthroughIssueCode.duplicateId,
          declaration.path,
          `capture "${declaration.name}" is already declared at ${existing.path}`,
        );
        continue;
      }
      seen.set(declaration.name, declaration);
      first.set(declaration.name, declaration);
    }
    for (const reference of this.captureRefs) {
      const producer = first.get(reference.name);
      if (producer === undefined) {
        this.report(
          WalkthroughIssueCode.unknownCapture,
          reference.path,
          `captured value "${reference.name}" has no producer`,
        );
        continue;
      }
      if (producer.ordinal >= reference.ordinal) {
        this.report(
          WalkthroughIssueCode.captureNotEarlier,
          reference.path,
          `captured value "${reference.name}" is produced at ${producer.path} or later`,
        );
      }
    }
  }

  recordChapterIdentity(name: string, path: string): void {
    if (name === '') return;
    const existing = this.chapterIdentities.get(name);
    if (existing !== undefined) {
      this.report(
        WalkthroughIssueCode.duplicateId,
        path,
        `chapter identity "${name}" is already declared at ${existing}`,
      );
      return;
    }
    this.chapterIdentities.set(name, path);
  }

  rejectUnknown(
    object: WalkthroughJson,
    path: string,
    allowed: ReadonlySet<string>,
  ): void {
    if (object.kind !== 'object') return;
    for (const member of object.members) {
      if (!allowed.has(member.key)) {
        this.report(
          WalkthroughIssueCode.unknownField,
          jsonPointerChild(path, member.key),
          `unknown field "${member.key}"`,
        );
      }
    }
  }

  text(
    object: WalkthroughJson,
    path: string,
    name: string,
    required: boolean,
  ): { readonly value: string; readonly ok: boolean } {
    const value = jsonMember(object, name);
    if (value === undefined) {
      if (required) {
        this.report(
          WalkthroughIssueCode.missingField,
          jsonPointerChild(path, name),
          'required field is missing',
        );
        return { value: '', ok: false };
      }
      return { value: '', ok: true };
    }
    if (value.kind !== 'string') {
      this.report(
        WalkthroughIssueCode.invalidType,
        jsonPointerChild(path, name),
        'must be a string',
      );
      return { value: '', ok: false };
    }
    return { value: value.value, ok: true };
  }

  textLimited(
    object: WalkthroughJson,
    path: string,
    name: string,
    maxChars: number,
    required: boolean,
  ): string {
    const text = this.text(object, path, name, required);
    if (!text.ok) return '';
    if (maxChars > 0 && unicodeLength(text.value) > maxChars) {
      this.report(
        WalkthroughIssueCode.tooLong,
        jsonPointerChild(path, name),
        `must be at most ${maxChars} characters`,
      );
    }
    return text.value;
  }

  requiredId(
    object: WalkthroughJson,
    path: string,
    name: string,
  ): string {
    const text = this.text(object, path, name, true);
    if (!text.ok) return '';
    return this.checkId(text.value, jsonPointerChild(path, name));
  }

  optionalId(
    object: WalkthroughJson,
    path: string,
    name: string,
  ): string {
    const value = jsonMember(object, name);
    if (value === undefined) return '';
    if (value.kind !== 'string') {
      this.report(
        WalkthroughIssueCode.invalidType,
        jsonPointerChild(path, name),
        'must be a string',
      );
      return '';
    }
    return this.checkId(value.value, jsonPointerChild(path, name));
  }

  idValue(value: WalkthroughJson, path: string): string {
    if (value.kind !== 'string') {
      this.report(WalkthroughIssueCode.invalidType, path, 'must be a string ID');
      return '';
    }
    return this.checkId(value.value, path);
  }

  checkId(value: string, path: string): string {
    if (!WALKTHROUGH_ID_PATTERN.test(value)) {
      this.report(
        WalkthroughIssueCode.invalidValue,
        path,
        'must match ^[a-z0-9][a-z0-9-]{0,47}$',
      );
      return '';
    }
    return value;
  }

  versionField(object: WalkthroughJson, path: string): string {
    const value = jsonMember(object, 'version');
    if (value === undefined) {
      this.report(
        WalkthroughIssueCode.missingField,
        jsonPointerChild(path, 'version'),
        'required field is missing',
      );
      return '';
    }
    if (value.kind !== 'number') {
      this.report(
        WalkthroughIssueCode.invalidType,
        jsonPointerChild(path, 'version'),
        'must be a number',
      );
      return '';
    }
    const fieldPath = jsonPointerChild(path, 'version');
    if (!canonicalInteger(value.lexeme)) {
      this.report(
        WalkthroughIssueCode.invalidValue,
        fieldPath,
        'must be a canonical integer',
      );
      return '';
    }
    if (value.lexeme === '0') {
      this.report(WalkthroughIssueCode.invalidValue, fieldPath, 'must be at least 1');
      return '';
    }
    return value.lexeme;
  }

  boolField(
    object: WalkthroughJson,
    path: string,
    name: string,
    required: boolean,
  ): boolean | undefined {
    const value = jsonMember(object, name);
    if (value === undefined) {
      if (required) {
        this.report(
          WalkthroughIssueCode.missingField,
          jsonPointerChild(path, name),
          'required field is missing',
        );
      }
      return undefined;
    }
    if (value.kind !== 'boolean') {
      this.report(
        WalkthroughIssueCode.invalidType,
        jsonPointerChild(path, name),
        'must be a boolean',
      );
      return undefined;
    }
    return value.value;
  }

  arrayField(
    object: WalkthroughJson,
    path: string,
    name: string,
    required: boolean,
    min: number,
    max: number,
  ): readonly WalkthroughJson[] | undefined {
    const value = jsonMember(object, name);
    if (value === undefined) {
      if (required) {
        this.report(
          WalkthroughIssueCode.missingField,
          jsonPointerChild(path, name),
          'required field is missing',
        );
      }
      return undefined;
    }
    if (value.kind !== 'array') {
      this.report(
        WalkthroughIssueCode.invalidType,
        jsonPointerChild(path, name),
        'must be an array',
      );
      return undefined;
    }
    if (value.items.length < min) {
      this.report(
        WalkthroughIssueCode.tooMany,
        jsonPointerChild(path, name),
        `must contain at least ${min} items`,
      );
    }
    if (max > 0 && value.items.length > max) {
      this.report(
        WalkthroughIssueCode.tooMany,
        jsonPointerChild(path, name),
        `must contain at most ${max} items`,
      );
    }
    return value.items;
  }

  optionalArray(
    object: WalkthroughJson,
    path: string,
    name: string,
  ): readonly WalkthroughJson[] | undefined {
    const value = jsonMember(object, name);
    if (value === undefined) return undefined;
    if (value.kind !== 'array') {
      this.report(
        WalkthroughIssueCode.invalidType,
        jsonPointerChild(path, name),
        'must be an array',
      );
      return undefined;
    }
    return value.items;
  }

  assetString(
    object: WalkthroughJson,
    path: string,
    name: string,
    required: boolean,
  ): string {
    const text = this.text(object, path, name, required);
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

  optionalText(
    object: WalkthroughJson,
    path: string,
    name: string,
  ): string {
    return this.text(object, path, name, false).value;
  }

  enumField(
    object: WalkthroughJson,
    path: string,
    name: string,
    required: boolean,
    allowed: readonly string[],
  ): string {
    const value = jsonMember(object, name);
    if (value === undefined) {
      if (required) {
        this.report(
          WalkthroughIssueCode.missingField,
          jsonPointerChild(path, name),
          'required field is missing',
        );
      }
      return '';
    }
    if (value.kind !== 'string') {
      this.report(
        WalkthroughIssueCode.invalidType,
        jsonPointerChild(path, name),
        'must be a string',
      );
      return '';
    }
    if (allowed.includes(value.value)) return value.value;
    this.report(
      WalkthroughIssueCode.invalidValue,
      jsonPointerChild(path, name),
      `must be one of ${allowed.join(', ')}`,
    );
    return '';
  }

  optionalInteger(
    object: WalkthroughJson,
    path: string,
    name: string,
  ): string | undefined {
    const value = jsonMember(object, name);
    if (value === undefined) return undefined;
    if (value.kind !== 'number') {
      this.report(
        WalkthroughIssueCode.invalidType,
        jsonPointerChild(path, name),
        'must be a number',
      );
      return undefined;
    }
    if (!canonicalInteger(value.lexeme)) {
      this.report(
        WalkthroughIssueCode.invalidValue,
        jsonPointerChild(path, name),
        'must be a canonical non-negative integer',
      );
      return undefined;
    }
    return value.lexeme;
  }

  optionalLiteral(
    object: WalkthroughJson,
    path: string,
    name: string,
  ): WalkthroughScalar | undefined {
    const value = jsonMember(object, name);
    if (value === undefined) return undefined;
    return this.scalarValue(value, jsonPointerChild(path, name), true);
  }
  /** Parses exactly {path, sha256, bytes}. */
  assetReference(value: WalkthroughJson, path: string): WalkthroughAssetReference {
    if (value.kind !== 'object') {
      this.report(WalkthroughIssueCode.invalidType, path, 'must be a JSON object');
      return { path: '', sha256: '', bytes: '' };
    }
    this.rejectUnknown(value, path, ASSET_REFERENCE_FIELDS);
    return {
      path: this.assetPath(value, path, 'path', true),
      sha256: this.lowerDigest(value, path, 'sha256', true),
      bytes: this.positiveInteger(value, path, 'bytes', true),
    };
  }

  /** Parses exactly {id, revision, path, sha256, bytes}. */
  packageReference(
    value: WalkthroughJson,
    path: string,
  ): WalkthroughPackageReference {
    if (value.kind !== 'object') {
      this.report(WalkthroughIssueCode.invalidType, path, 'must be a JSON object');
      return { id: '', revision: '', path: '', sha256: '', bytes: '' };
    }
    this.rejectUnknown(value, path, PACKAGE_REFERENCE_FIELDS);
    return {
      id: this.requiredId(value, path, 'id'),
      revision: this.positiveInteger(value, path, 'revision', true),
      path: this.assetPath(value, path, 'path', true),
      sha256: this.lowerDigest(value, path, 'sha256', true),
      bytes: this.positiveInteger(value, path, 'bytes', true),
    };
  }

  packageReferenceField(
    object: WalkthroughJson,
    path: string,
    name: string,
  ): WalkthroughPackageReference {
    const value = jsonMember(object, name);
    if (value === undefined) {
      this.report(
        WalkthroughIssueCode.missingField,
        jsonPointerChild(path, name),
        'required field is missing',
      );
      return { id: '', revision: '', path: '', sha256: '', bytes: '' };
    }
    return this.packageReference(value, jsonPointerChild(path, name));
  }

  /** Parses exactly one {kind: git, commit} or {kind: digest, sha256}. */
  contentPin(value: WalkthroughJson, path: string): WalkthroughContentPin {
    if (value.kind !== 'object') {
      this.report(WalkthroughIssueCode.invalidType, path, 'must be a JSON object');
      return { kind: 'digest', sha256: '' };
    }
    const kindValue = jsonMember(value, 'kind');
    if (kindValue === undefined) {
      this.report(
        WalkthroughIssueCode.missingField,
        jsonPointerChild(path, 'kind'),
        'required field is missing',
      );
      return { kind: 'digest', sha256: '' };
    }
    if (kindValue.kind !== 'string') {
      this.report(
        WalkthroughIssueCode.invalidType,
        jsonPointerChild(path, 'kind'),
        'must be a string',
      );
      return { kind: 'digest', sha256: '' };
    }
    if (kindValue.value === 'git') {
      this.rejectUnknown(value, path, CONTENT_PIN_GIT_FIELDS);
      const commit = this.text(value, path, 'commit', true);
      if (!commit.ok) return { kind: 'git', commit: '' };
      if (!HEX_40.test(commit.value)) {
        this.report(
          WalkthroughIssueCode.invalidValue,
          jsonPointerChild(path, 'commit'),
          'must be a 40-character hexadecimal commit',
        );
        return { kind: 'git', commit: '' };
      }
      return { kind: 'git', commit: commit.value.toLowerCase() };
    }
    if (kindValue.value === 'digest') {
      this.rejectUnknown(value, path, CONTENT_PIN_DIGEST_FIELDS);
      return {
        kind: 'digest',
        sha256: this.lowerDigest(value, path, 'sha256', true),
      };
    }
    this.report(
      WalkthroughIssueCode.invalidValue,
      jsonPointerChild(path, 'kind'),
      'kind must be git or digest',
    );
    return { kind: 'digest', sha256: '' };
  }

  assetPath(
    object: WalkthroughJson,
    path: string,
    name: string,
    required: boolean,
  ): string {
    const text = this.text(object, path, name, required);
    if (!text.ok) return '';
    if (!validAssetPath(text.value)) {
      this.report(
        WalkthroughIssueCode.invalidPath,
        jsonPointerChild(path, name),
        'must be a safe project-relative path without empty, . or .. segments, backslash, scheme, query or fragment',
      );
      return '';
    }
    return text.value;
  }

  lowerDigest(
    object: WalkthroughJson,
    path: string,
    name: string,
    required: boolean,
  ): string {
    const text = this.text(object, path, name, required);
    if (!text.ok) return '';
    if (!LOWER_HEX_64.test(text.value)) {
      this.report(
        WalkthroughIssueCode.invalidValue,
        jsonPointerChild(path, name),
        'must be 64 lowercase hexadecimal characters',
      );
      return '';
    }
    return text.value;
  }

  hexDigest(
    object: WalkthroughJson,
    path: string,
    name: string,
    required: boolean,
  ): string {
    const text = this.text(object, path, name, required);
    if (!text.ok) return '';
    if (!HEX_64.test(text.value)) {
      this.report(
        WalkthroughIssueCode.invalidValue,
        jsonPointerChild(path, name),
        'must be 64 hexadecimal characters',
      );
      return '';
    }
    return text.value.toLowerCase();
  }

  /** Canonical positive decimal lexeme with no machine-integer cap. */
  positiveInteger(
    object: WalkthroughJson,
    path: string,
    name: string,
    required: boolean,
  ): string {
    const value = jsonMember(object, name);
    if (value === undefined) {
      if (required) {
        this.report(
          WalkthroughIssueCode.missingField,
          jsonPointerChild(path, name),
          'required field is missing',
        );
      }
      return '';
    }
    if (value.kind !== 'number') {
      this.report(
        WalkthroughIssueCode.invalidType,
        jsonPointerChild(path, name),
        'must be a number',
      );
      return '';
    }
    if (!canonicalInteger(value.lexeme) || value.lexeme === '0') {
      this.report(
        WalkthroughIssueCode.invalidValue,
        jsonPointerChild(path, name),
        'must be a positive canonical integer',
      );
      return '';
    }
    return value.lexeme;
  }

  challengeId(object: WalkthroughJson, path: string): string {
    const text = this.text(object, path, 'challengeId', true);
    if (!text.ok) return '';
    if (!WALKTHROUGH_CHALLENGE_ID_PATTERN.test(text.value)) {
      this.report(
        WalkthroughIssueCode.invalidValue,
        jsonPointerChild(path, 'challengeId'),
        'must match ^[a-z][a-z0-9-]{0,63}$',
      );
      return '';
    }
    return text.value;
  }

  challengeRevisionNamed(
    object: WalkthroughJson,
    path: string,
    name: string,
  ): string {
    const revision = this.positiveInteger(object, path, name, true);
    if (revision === '') return '';
    if (!walkthroughIntegerAtMost(revision, '1000000')) {
      this.report(
        WalkthroughIssueCode.invalidValue,
        jsonPointerChild(path, name),
        'must be between 1 and 1000000',
      );
      return '';
    }
    return revision;
  }

  attemptID(object: WalkthroughJson, path: string): string {
    const text = this.text(object, path, 'attemptId', true);
    if (!text.ok) return '';
    if (!isValidWalkthroughAttemptId(text.value)) {
      this.report(
        WalkthroughIssueCode.invalidValue,
        jsonPointerChild(path, 'attemptId'),
        'must be 1..128 printable ASCII characters',
      );
      return '';
    }
    return text.value;
  }

  requiredBool(
    object: WalkthroughJson,
    path: string,
    name: string,
  ): boolean | undefined {
    const value = jsonMember(object, name);
    if (value === undefined) {
      this.report(
        WalkthroughIssueCode.missingField,
        jsonPointerChild(path, name),
        'required field is missing',
      );
      return undefined;
    }
    if (value.kind !== 'boolean') {
      this.report(
        WalkthroughIssueCode.invalidType,
        jsonPointerChild(path, name),
        'must be a boolean',
      );
      return undefined;
    }
    return value.value;
  }
}

function samePackageReference(
  left: WalkthroughPackageReference,
  right: WalkthroughPackageReference,
): boolean {
  return (
    left.id === right.id &&
    left.revision === right.revision &&
    left.path === right.path &&
    left.sha256 === right.sha256 &&
    left.bytes === right.bytes
  );
}

function validAssetPath(path: string): boolean {
  if (
    path === '' ||
    path.startsWith('/') ||
    /[\\?#]/u.test(path) ||
    /^[A-Za-z][A-Za-z0-9+.-]*:/u.test(path)
  ) {
    return false;
  }
  for (let index = 0; index < path.length; index += 1) {
    const code = path.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) return false;
  }
  for (const segment of path.split('/')) {
    if (
      segment === '' ||
      segment === '.' ||
      segment === '..' ||
      segment !== segment.trim()
    ) {
      return false;
    }
  }
  return true;
}

export function walkthroughIntegerAtMost(value: string, bound: string): boolean {
  if (value.length !== bound.length) return value.length < bound.length;
  return value <= bound;
}

export function isValidWalkthroughAttemptId(value: string): boolean {
  if (value.length === 0 || value.length > WALKTHROUGH_MAX_ATTEMPT_ID_LENGTH) {
    return false;
  }
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code > 0x7e) return false;
  }
  return true;
}

function emptyChapter(): WalkthroughChapter {
  return {
    id: '',
    formerIds: [],
    title: '',
    why: '',
    requires: 'anonymous',
    requiresReason: '',
    continuesFrom: '',
    steps: [],
    entryStepId: '',
  };
}
