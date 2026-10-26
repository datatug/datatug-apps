import {
  WALKTHROUGH_LIMITS,
  WALKTHROUGH_SCHEMA_V1,
  type WalkthroughChapter,
  type WalkthroughCondition,
  type WalkthroughDeclaration,
  type WalkthroughExit,
  type WalkthroughNamedValue,
  type WalkthroughParseResult,
  type WalkthroughScalar,
  type WalkthroughStep,
  type WalkthroughSupport,
  type WalkthroughTarget,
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

const ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,47}$/u;
const NEWER_SCHEMA_PATTERN = /^datatug-walkthrough\/(0|[2-9]|[1-9][0-9]+)$/u;
const CANONICAL_INTEGER_PATTERN = /^(0|[1-9][0-9]*)$/u;

const TOP_LEVEL_FIELDS = new Set([
  'schema',
  'id',
  'version',
  'title',
  'summary',
  'chapters',
  'finish',
]);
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
const VALUE_FIELDS = new Set(['captured', 'default']);
const EXIT_FIELDS = new Set(['chapter', 'walkthrough', 'target', 'index']);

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

const KNOWN_TARGET_KINDS = new Set(Object.keys(TARGET_FIELDS));
const KNOWN_CONDITION_KINDS = new Set(Object.keys(CONDITION_FIELDS));
const CAPTURE_CONDITION_KINDS = new Set([
  'parameter-value',
  'record-selected',
  'incident-open',
]);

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

/**
 * Validates one ordinary /1 declaration. `directoryId` is the `<id>` in
 * `walkthroughs/<id>/walkthrough.json`; it must equal the declaration ID.
 * The input bytes are never retained or mutated.
 */
export function parseWalkthroughDeclaration(
  directoryId: string,
  bytes: Uint8Array,
): WalkthroughParseResult {
  const digest = sha256Hex(bytes);
  if (bytes.byteLength > WALKTHROUGH_LIMITS.maxDeclarationBytes) {
    return refusal(digest, {
      code: WalkthroughIssueCode.tooLarge,
      path: '',
      message: 'declaration exceeds 64 KiB',
    });
  }
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
      bytes,
    );
  } catch {
    return refusal(digest, {
      code: WalkthroughIssueCode.invalidUtf8,
      path: '',
      message: 'declaration must be valid UTF-8',
    });
  }
  let root: WalkthroughJson;
  try {
    root = parseWalkthroughJson(text);
  } catch (error) {
    return refusal(digest, issueOf(error));
  }
  if (root.kind !== 'object') {
    return refusal(digest, {
      code: WalkthroughIssueCode.notObject,
      path: '',
      message: 'declaration root must be a JSON object',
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
  if (schemaValue.value !== WALKTHROUGH_SCHEMA_V1) {
    if (NEWER_SCHEMA_PATTERN.test(schemaValue.value)) {
      return {
        accepted: false,
        newerClient: true,
        digest,
        issues: [],
      };
    }
    return refusal(digest, {
      code: WalkthroughIssueCode.invalidValue,
      path: '/schema',
      message: 'schema must be "datatug-walkthrough/1"',
    });
  }
  const checker = new Checker();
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

function refusal(
  digest: string,
  issue: WalkthroughIssue,
): WalkthroughParseResult {
  return { accepted: false, newerClient: false, digest, issues: [issue] };
}

class Checker {
  readonly issues: WalkthroughIssue[] = [];
  private nextStepOrdinal = 0;
  private readonly chapterIdentities = new Map<string, string>();
  private readonly stepIdentities = new Map<string, string>();
  private readonly captures: CaptureDeclaration[] = [];
  private readonly captureRefs: CaptureReference[] = [];
  private readonly chapterPaths: string[] = [];

  report(code: WalkthroughIssueCode, path: string, message: string): void {
    this.issues.push({ code, path, message });
  }

  declaration(
    root: WalkthroughJson,
    directoryId: string,
  ): WalkthroughDeclaration {
    this.rejectUnknown(root, '', TOP_LEVEL_FIELDS);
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
      schema: WALKTHROUGH_SCHEMA_V1,
      id,
      version,
      title,
      summary,
      chapters,
      finish,
      revision: '',
    };
  }

  private chapter(value: WalkthroughJson, path: string): WalkthroughChapter {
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

  private step(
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
    this.rejectUnknown(value, path, STEP_FIELDS);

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
      if (done.support === 'supported' && !CAPTURE_CONDITION_KINDS.has(done.kind)) {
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

    return { id, title, why, hint, modes, target, done, capture, needs, support };
  }

  private target(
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
    if (!KNOWN_TARGET_KINDS.has(kind)) {
      return { kind, support: 'needs-newer' };
    }
    this.rejectUnknown(value, path, TARGET_FIELDS[kind] ?? new Set<string>());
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
    }
    return { kind, support: 'supported' };
  }

  private condition(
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
    if (!KNOWN_CONDITION_KINDS.has(kind)) {
      return { kind, support: 'needs-newer' };
    }
    this.rejectUnknown(value, path, CONDITION_FIELDS[kind] ?? new Set<string>());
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
      default:
        return { kind, support: 'supported' };
    }
  }

  private exit(value: WalkthroughJson, path: string): WalkthroughExit {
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

  private value(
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

  private scalarValue(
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

  private namedValues(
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

  private checkChapterReferences(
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

  private checkCaptures(): void {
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

  private recordChapterIdentity(name: string, path: string): void {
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

  private rejectUnknown(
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

  private text(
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

  private textLimited(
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

  private requiredId(
    object: WalkthroughJson,
    path: string,
    name: string,
  ): string {
    const text = this.text(object, path, name, true);
    if (!text.ok) return '';
    return this.checkId(text.value, jsonPointerChild(path, name));
  }

  private optionalId(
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

  private idValue(value: WalkthroughJson, path: string): string {
    if (value.kind !== 'string') {
      this.report(WalkthroughIssueCode.invalidType, path, 'must be a string ID');
      return '';
    }
    return this.checkId(value.value, path);
  }

  private checkId(value: string, path: string): string {
    if (!ID_PATTERN.test(value)) {
      this.report(
        WalkthroughIssueCode.invalidValue,
        path,
        'must match ^[a-z0-9][a-z0-9-]{0,47}$',
      );
      return '';
    }
    return value;
  }

  private versionField(object: WalkthroughJson, path: string): string {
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

  private boolField(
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

  private arrayField(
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

  private optionalArray(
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

  private assetString(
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

  private optionalText(
    object: WalkthroughJson,
    path: string,
    name: string,
  ): string {
    return this.text(object, path, name, false).value;
  }

  private enumField(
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

  private optionalInteger(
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

  private optionalLiteral(
    object: WalkthroughJson,
    path: string,
    name: string,
  ): WalkthroughScalar | undefined {
    const value = jsonMember(object, name);
    if (value === undefined) return undefined;
    return this.scalarValue(value, jsonPointerChild(path, name), true);
  }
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
