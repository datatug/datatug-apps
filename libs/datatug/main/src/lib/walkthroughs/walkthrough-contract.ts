/**
 * Pure, closed TypeScript mirror of the ordinary `datatug-walkthrough/1`
 * declaration contract.
 *
 * This module has no Angular, DOM, player, worker, network or storage import.
 * It only describes and normalizes declaration data; it does not navigate,
 * observe activity, record progress, execute SQL/Checks or render UI.
 */
export const WALKTHROUGH_SCHEMA_V1 = 'datatug-walkthrough/1';

export const WALKTHROUGH_LIMITS = Object.freeze({
  maxDeclarationBytes: 64 * 1024,
  maxChapters: 20,
  maxStepsPerChapter: 30,
  maxSteps: 200,
  maxTitleChars: 120,
  maxTextChars: 400,
});

export type WalkthroughSupport = 'supported' | 'needs-newer';

export type WalkthroughScalar =
  | { readonly kind: 'null' }
  | { readonly kind: 'boolean'; readonly value: boolean }
  | { readonly kind: 'number'; readonly lexeme: string }
  | { readonly kind: 'string'; readonly value: string };

export type WalkthroughValue =
  | { readonly kind: 'literal'; readonly value: WalkthroughScalar }
  | {
      readonly kind: 'captured';
      readonly capture: string;
      readonly default: WalkthroughScalar;
    };

export interface WalkthroughNamedValue {
  readonly name: string;
  readonly value: WalkthroughValue;
}

export interface WalkthroughTarget {
  readonly kind: string;
  readonly support: WalkthroughSupport;
  readonly source?: string;
  readonly table?: string;
  readonly key?: readonly WalkthroughNamedValue[];
  readonly queryId?: string;
  readonly parameters?: readonly WalkthroughNamedValue[];
  readonly boardId?: string;
  readonly tutorial?: boolean;
  readonly cardId?: string;
  readonly meaning?: string;
  readonly stream?: string;
  readonly filter?: readonly WalkthroughNamedValue[];
  readonly provider?: string;
  readonly incident?: WalkthroughValue;
  readonly checkId?: string;
}

export interface WalkthroughCondition {
  readonly kind: string;
  readonly support: WalkthroughSupport;
  readonly name?: string;
  readonly equals?: WalkthroughScalar;
  readonly field?: string;
  readonly minRows?: string;
  readonly panel?: string;
  readonly outcome?: string;
  readonly asset?: string;
  readonly id?: string;
  readonly untilCard?: string;
}

export type WalkthroughExit =
  | { readonly kind: 'index' }
  | { readonly kind: 'chapter'; readonly chapter: string }
  | { readonly kind: 'walkthrough'; readonly walkthrough: string }
  | { readonly kind: 'target'; readonly target: WalkthroughTarget };

export interface WalkthroughStep {
  readonly id: string;
  readonly title: string;
  readonly why: string;
  readonly hint: string;
  readonly modes: readonly string[];
  readonly target: WalkthroughTarget;
  readonly done: WalkthroughCondition;
  readonly capture: string;
  readonly needs: string;
  readonly support: WalkthroughSupport;
}

export interface WalkthroughChapter {
  readonly id: string;
  readonly formerIds: readonly string[];
  readonly title: string;
  readonly why: string;
  readonly requires: string;
  readonly requiresReason: string;
  readonly continuesFrom: string;
  readonly readiness?: WalkthroughCondition;
  readonly steps: readonly WalkthroughStep[];
  readonly entryStepId: string;
}

export interface WalkthroughDeclaration {
  readonly schema: string;
  readonly id: string;
  /** Canonical non-negative decimal lexeme; no machine-integer cap. */
  readonly version: string;
  readonly title: string;
  readonly summary: string;
  readonly chapters: readonly WalkthroughChapter[];
  readonly finish: WalkthroughExit;
  /** Lowercase SHA-256 of the exact input bytes. */
  readonly revision: string;
}

export interface WalkthroughParseResult {
  readonly accepted: boolean;
  readonly newerClient: boolean;
  readonly digest: string;
  readonly definition?: WalkthroughDeclaration;
  readonly issues: readonly import('./walkthrough-error').WalkthroughIssue[];
}

/** Exact project-relative declaration location. */
export function walkthroughDeclarationPath(id: string): string {
  return `walkthroughs/${id}/walkthrough.json`;
}

const MODES_DEFAULT: readonly string[] = ['guided', 'explore'];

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

function projectNamedValues(
  values: readonly WalkthroughNamedValue[] | undefined,
): readonly unknown[] {
  const sorted = [...(values ?? [])].sort((left, right) =>
    codePointCompare(left.name, right.name),
  );
  return sorted.map((entry) => ({
    name: entry.name,
    value: projectValue(entry.value),
  }));
}

function projectScalar(scalar: WalkthroughScalar | undefined): unknown {
  if (scalar === undefined) return null;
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

function projectValue(value: WalkthroughValue): unknown {
  if (value.kind === 'captured') {
    return {
      kind: 'captured',
      capture: value.capture,
      default: projectScalar(value.default),
    };
  }
  return { kind: 'literal', value: projectScalar(value.value) };
}

export function walkthroughTargetProjection(target: WalkthroughTarget): unknown {
  const projected: Record<string, unknown> = {
    kind: target.kind,
    support: target.support,
  };
  switch (target.kind) {
    case 'table-record':
      projected['source'] = target.source ?? '';
      projected['table'] = target.table ?? '';
      projected['key'] = projectNamedValues(target.key);
      break;
    case 'query':
      projected['queryId'] = target.queryId ?? '';
      projected['parameters'] = projectNamedValues(target.parameters);
      break;
    case 'board':
      projected['boardId'] = target.boardId ?? '';
      projected['parameters'] = projectNamedValues(target.parameters);
      projected['tutorial'] = target.tutorial ?? false;
      break;
    case 'card':
      projected['cardId'] = target.cardId ?? '';
      projected['parameters'] = projectNamedValues(target.parameters);
      break;
    case 'related':
      projected['source'] = target.source ?? '';
      projected['table'] = target.table ?? '';
      projected['key'] = projectNamedValues(target.key);
      projected['meaning'] = target.meaning ?? '';
      break;
    case 'log-source':
      projected['source'] = target.source ?? '';
      projected['stream'] = target.stream ?? '';
      projected['filter'] = projectNamedValues(target.filter);
      break;
    case 'public-data-provider':
      projected['provider'] = target.provider ?? '';
      break;
    case 'incident':
      projected['incident'] =
        target.incident === undefined ? null : projectValue(target.incident);
      break;
    case 'check':
      projected['checkId'] = target.checkId ?? '';
      break;
    default:
      break;
  }
  return projected;
}

export function walkthroughConditionProjection(
  condition: WalkthroughCondition,
): unknown {
  const projected: Record<string, unknown> = {
    kind: condition.kind,
    support: condition.support,
  };
  switch (condition.kind) {
    case 'parameter-value':
      projected['name'] = condition.name ?? '';
      projected['equals'] = projectScalar(condition.equals);
      break;
    case 'record-selected':
      projected['field'] = condition.field ?? '';
      projected['equals'] = projectScalar(condition.equals);
      break;
    case 'query-run':
      projected['minRows'] = condition.minRows ?? null;
      break;
    case 'panel-open':
      projected['panel'] = condition.panel ?? '';
      break;
    case 'filter-applied':
      projected['field'] = condition.field ?? '';
      projected['equals'] = projectScalar(condition.equals);
      break;
    case 'check-run':
      projected['outcome'] = condition.outcome ?? null;
      break;
    case 'asset-exists':
      projected['asset'] = condition.asset ?? '';
      projected['id'] = condition.id ?? '';
      break;
    case 'board-tutorial':
      projected['untilCard'] = condition.untilCard ?? '';
      break;
    default:
      break;
  }
  return projected;
}

function projectExit(exit: WalkthroughExit): unknown {
  switch (exit.kind) {
    case 'chapter':
      return { kind: 'chapter', chapter: exit.chapter };
    case 'walkthrough':
      return { kind: 'walkthrough', walkthrough: exit.walkthrough };
    case 'target':
      return { kind: 'target', target: walkthroughTargetProjection(exit.target) };
    case 'index':
      return { kind: 'index' };
  }
}

function projectStep(step: WalkthroughStep): unknown {
  return {
    id: step.id,
    modes: [...step.modes],
    support: step.support,
    capture: step.capture,
    needs: step.needs,
    target: walkthroughTargetProjection(step.target),
    done: walkthroughConditionProjection(step.done),
  };
}

function projectChapter(chapter: WalkthroughChapter): unknown {
  return {
    id: chapter.id,
    formerIds: [...chapter.formerIds],
    requires: chapter.requires,
    requiresReason: chapter.requiresReason,
    continuesFrom: chapter.continuesFrom,
    readiness:
      chapter.readiness === undefined
        ? null
        : walkthroughConditionProjection(chapter.readiness),
    entryStepId: chapter.entryStepId,
    steps: chapter.steps.map(projectStep),
  };
}

/**
 * Stable, language-neutral normalized view shared with the Go contract and the
 * raw-byte conformance corpus. Presentation prose is intentionally omitted.
 */
export function walkthroughProjection(
  declaration: WalkthroughDeclaration,
): Record<string, unknown> {
  return {
    id: declaration.id,
    version: declaration.version,
    summary: declaration.summary,
    chapters: declaration.chapters.map(projectChapter),
    finish: projectExit(declaration.finish),
  };
}

export { MODES_DEFAULT as WALKTHROUGH_DEFAULT_MODES };
