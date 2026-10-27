import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type {
  BoardTutorialProgressActivity,
  CheckCompletedActivity,
  FilterAppliedActivity,
  IncidentOpenedActivity,
  PanelOpenedActivity,
  ParameterSetActivity,
  QueryCompletedActivity,
  RecordSelectedActivity,
  RouteLoadedActivity,
  WalkthroughActivity,
  WalkthroughActivityScalar,
} from '@datatug/product-profiles/tab-runtime';
import type { IProjectRef } from '../core/project-context';
import type { WalkthroughAssetExistence } from './walkthrough-access';
import {
  equalWalkthroughResolvedTarget,
  equalWalkthroughScalar,
  evaluateWalkthroughCondition,
  isWalkthroughResolvedTarget,
  resolveWalkthroughTarget,
  WALKTHROUGH_EVALUATOR_LIMITS,
  type WalkthroughConditionEvaluation,
  type WalkthroughConditionEvidence,
  type WalkthroughEvaluationContext,
  type WalkthroughResolvedTarget,
  type WalkthroughRouteBinding,
  type WalkthroughTargetResolution,
} from './walkthrough-condition-evaluator';
import type {
  WalkthroughChapter,
  WalkthroughCondition,
  WalkthroughDeclaration,
  WalkthroughNamedValue,
  WalkthroughScalar,
  WalkthroughStep,
  WalkthroughSupport,
  WalkthroughTarget,
  WalkthroughValue,
} from './walkthrough-contract';
import type {
  WalkthroughCapture,
  WalkthroughIncidentCaptureValue,
} from './walkthrough-state';
import {
  WALKTHROUGH_STATE_MAX_CAPTURES,
  WALKTHROUGH_STATE_MAX_FIELD_CHARS,
  WALKTHROUGH_STATE_MAX_MAP_CELLS,
  WALKTHROUGH_STATE_MAX_TEXT_CHARS,
  type WalkthroughMode,
} from './walkthrough-state';

const REVISION = 'a'.repeat(64);

const DECLARING: IProjectRef = {
  storeId: 'github.com',
  projectId: 'demo',
};

const RESOLVED: IProjectRef = { ...DECLARING };

const FULL_RESOLVED: IProjectRef = {
  storeId: 'github.com',
  projectId: 'demo',
  branch: 'main',
};

const SHARED_RESOLVED: IProjectRef = {
  storeId: 'firestore',
  projectId: 'demo',
  spaceID: 'space-1',
};

function project(overrides: Partial<IProjectRef> = {}): IProjectRef {
  return { ...RESOLVED, ...overrides };
}

function scalar(value: unknown): WalkthroughScalar {
  if (value === null) return { kind: 'null' };
  if (typeof value === 'boolean') return { kind: 'boolean', value };
  if (typeof value === 'number') {
    return { kind: 'number', lexeme: String(value) };
  }
  if (typeof value === 'string') return { kind: 'string', value };
  throw new Error(`unsupported test scalar: ${String(value)}`);
}

function literal(value: WalkthroughScalar): WalkthroughValue {
  return { kind: 'literal', value };
}

function captured(name: string, fallback: WalkthroughScalar): WalkthroughValue {
  return { kind: 'captured', capture: name, default: fallback };
}

function named(name: string, value: WalkthroughValue): WalkthroughNamedValue {
  return { name, value };
}

function target(
  kind: string,
  overrides: Partial<WalkthroughTarget> = {},
): WalkthroughTarget {
  return { kind, support: 'supported', ...overrides };
}

function condition(
  kind: string,
  overrides: Partial<WalkthroughCondition> = {},
): WalkthroughCondition {
  return { kind, support: 'supported', ...overrides };
}

function step(input: {
  id: string;
  target: WalkthroughTarget;
  done: WalkthroughCondition;
  modes?: readonly string[];
  capture?: string;
  needs?: string;
  support?: WalkthroughSupport;
}): WalkthroughStep {
  return {
    id: input.id,
    title: input.id,
    why: 'why',
    hint: '',
    modes: input.modes ?? ['guided', 'explore'],
    target: input.target,
    done: input.done,
    capture: input.capture ?? '',
    needs: input.needs ?? '',
    support: input.support ?? 'supported',
  };
}

function chapter(
  steps: readonly WalkthroughStep[],
  overrides: Partial<WalkthroughChapter> = {},
): WalkthroughChapter {
  return {
    id: 'chapter-1',
    formerIds: [],
    title: 'Chapter',
    why: 'why',
    requires: 'anonymous',
    requiresReason: '',
    continuesFrom: '',
    steps,
    entryStepId: steps[0]?.id ?? '',
    ...overrides,
  };
}

function declarationOf(
  chapters: readonly WalkthroughChapter[],
  overrides: Partial<WalkthroughDeclaration> = {},
): WalkthroughDeclaration {
  return {
    schema: 'datatug-walkthrough/1',
    id: 'walkthrough-1',
    version: '1',
    title: 'Walkthrough',
    summary: '',
    chapters,
    finish: { kind: 'index' },
    revision: REVISION,
    ...overrides,
  };
}

function context(
  overrides: Partial<WalkthroughEvaluationContext> = {},
): WalkthroughEvaluationContext {
  return {
    declarationId: 'walkthrough-1',
    declarationRevision: REVISION,
    activeChapterId: 'chapter-1',
    mode: 'explore',
    cursorStepId: null,
    declaringProject: DECLARING,
    resolvedProject: RESOLVED,
    admission: { kind: 'allowed' },
    readiness: { kind: 'not-required' },
    completedStepIds: [],
    skippedStepIds: [],
    captures: [],
    ...overrides,
  };
}

function evaluate(
  steps: readonly WalkthroughStep[],
  evidence: WalkthroughConditionEvidence,
  contextOverrides: Partial<WalkthroughEvaluationContext> = {},
  chapterOverrides: Partial<WalkthroughChapter> = {},
): WalkthroughConditionEvaluation {
  return evaluateWalkthroughCondition(
    evidence,
    declarationOf([chapter(steps, chapterOverrides)]),
    context(contextOverrides),
  );
}

function evaluated(
  result: WalkthroughConditionEvaluation,
): Extract<WalkthroughConditionEvaluation, { kind: 'evaluated' }> {
  if (result.kind !== 'evaluated') {
    throw new Error(`expected evaluated, got ${result.kind}`);
  }
  return result;
}

function contextRefused(
  result: WalkthroughConditionEvaluation,
): Extract<WalkthroughConditionEvaluation, { kind: 'refused' }> {
  if (result.kind !== 'refused') {
    throw new Error(`expected refused, got ${result.kind}`);
  }
  return result;
}

function resolvedTarget(
  result: WalkthroughTargetResolution,
): WalkthroughResolvedTarget {
  if (result.kind !== 'resolved') {
    throw new Error(`expected resolved, got ${result.kind}`);
  }
  return result.target;
}

function targetRefusalReason(result: WalkthroughTargetResolution): string {
  if (result.kind !== 'refused') {
    throw new Error(`expected refused, got ${result.kind}`);
  }
  return result.reason;
}

function activityProject(
  overrides: Partial<IProjectRef> = {},
): RouteLoadedActivity['project'] {
  return { ...RESOLVED, ...overrides };
}

function routeLoaded(
  overrides: Partial<RouteLoadedActivity> = {},
): RouteLoadedActivity {
  return {
    signal: 'route.loaded',
    project: activityProject(),
    routeKind: 'query',
    assetIds: ['q1'],
    ...overrides,
  };
}

function parameterSet(
  overrides: Partial<ParameterSetActivity> = {},
): ParameterSetActivity {
  return {
    signal: 'parameter.set',
    project: activityProject(),
    owner: 'query',
    ownerId: 'q1',
    name: 'CustomerID',
    value: scalar('BOTTM'),
    ...overrides,
  };
}

function recordSelected(
  overrides: Partial<RecordSelectedActivity> = {},
): RecordSelectedActivity {
  return {
    signal: 'record.selected',
    project: activityProject(),
    asset: { kind: 'table', source: 'northwind', table: 'Orders' },
    key: { OrderID: scalar(11045) },
    row: { OrderID: scalar(11045), CustomerID: scalar('BOTTM') },
    ...overrides,
  };
}

function queryCompleted(
  overrides: Partial<QueryCompletedActivity> = {},
): QueryCompletedActivity {
  return {
    signal: 'query.completed',
    project: activityProject(),
    queryId: 'q1',
    ok: true,
    rowCount: 1,
    ...overrides,
  };
}

function panelOpened(
  overrides: Partial<PanelOpenedActivity> = {},
): PanelOpenedActivity {
  return {
    signal: 'panel.opened',
    project: activityProject(),
    panel: 'related',
    asset: {
      kind: 'table',
      source: 'northwind',
      table: 'Orders',
      key: { OrderID: scalar(11045) },
    },
    ...overrides,
  };
}

function filterApplied(
  overrides: Partial<FilterAppliedActivity> = {},
): FilterAppliedActivity {
  return {
    signal: 'filter.applied',
    project: activityProject(),
    source: 'northwind',
    field: 'CustomerID',
    value: scalar('BOTTM'),
    ...overrides,
  };
}

function checkCompleted(
  overrides: Partial<CheckCompletedActivity> = {},
): CheckCompletedActivity {
  return {
    signal: 'check.completed',
    project: activityProject(),
    checkId: 'check-1',
    outcome: 'pass',
    ...overrides,
  };
}

function incidentOpened(
  overrides: Partial<IncidentOpenedActivity> = {},
): IncidentOpenedActivity {
  return {
    signal: 'incident.opened',
    project: activityProject(),
    incident: { storeId: 'incident-store', incidentId: 'INC-1' },
    ...overrides,
  };
}

function boardTutorialProgress(
  overrides: Partial<BoardTutorialProgressActivity> = {},
): BoardTutorialProgressActivity {
  return {
    signal: 'board-tutorial.progress',
    project: activityProject(),
    boardId: 'board-1',
    complete: false,
    cards: ['risk-by-country'],
    ...overrides,
  };
}

function activityEvidence(
  activity: WalkthroughActivity,
  overrides: Partial<
    Extract<WalkthroughConditionEvidence, { kind: 'activity' }>
  > = {},
): WalkthroughConditionEvidence {
  return { kind: 'activity', activity, ...overrides };
}

function scalarCapture(
  name: string,
  value: WalkthroughScalar,
): WalkthroughCapture {
  return { kind: 'scalar', name, value };
}

function incidentCapture(
  name: string,
  value: WalkthroughIncidentCaptureValue,
): WalkthroughCapture {
  return { kind: 'incident', name, value };
}

function assetExistsEvidence(
  overrides: Partial<
    Extract<WalkthroughConditionEvidence, { kind: 'asset-exists' }>
  > = {},
): WalkthroughConditionEvidence {
  return {
    kind: 'asset-exists',
    asset: 'query',
    id: 'q1',
    project: RESOLVED,
    existence: { kind: 'exists' },
    ...overrides,
  };
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value as Record<string, unknown>)) {
      deepFreeze(child);
    }
    Object.freeze(value);
  }
  return value;
}

describe('equalWalkthroughScalar exact numeric semantics', () => {
  const equalPairs: readonly (readonly [string, string])[] = [
    ['1', '1.0'],
    ['1', '1e0'],
    ['1', '1E+0'],
    ['-0', '0'],
    ['-0', '0.0'],
    ['0.000', '0'],
    ['0.1', '0.10'],
    ['100', '1e2'],
    ['1.2', '12e-1'],
    ['123.456', '123.4560'],
    ['9007199254740993', '9007199254740993.0'],
    ['123456789012345678901234567890', '123456789012345678901234567890.000'],
    ['1e100000000000000000000', '10e99999999999999999999'],
    ['1e-100000000000000000000', '10e-100000000000000000001'],
  ];

  const unequalPairs: readonly (readonly [string, string])[] = [
    ['1', '1.0000000000000001'],
    ['1', '2'],
    ['-1', '1'],
    ['1', '1e-1'],
    ['9007199254740993', '9007199254740992'],
    ['123456789012345678901234567890', '123456789012345678901234567891'],
    ['1.2', '1.19'],
    ['1e100000000000000000000', '9e99999999999999999999'],
    ['1e-100000000000000000001', '1e-100000000000000000000'],
  ];

  it.each(equalPairs)('treats %s and %s as equal', (left, right) => {
    expect(
      equalWalkthroughScalar(
        { kind: 'number', lexeme: left },
        { kind: 'number', lexeme: right },
      ),
    ).toBe(true);
  });

  it.each(unequalPairs)('treats %s and %s as unequal', (left, right) => {
    expect(
      equalWalkthroughScalar(
        { kind: 'number', lexeme: left },
        { kind: 'number', lexeme: right },
      ),
    ).toBe(false);
  });

  it('never compares across scalar kinds', () => {
    const values: readonly WalkthroughScalar[] = [
      { kind: 'null' },
      { kind: 'boolean', value: false },
      { kind: 'boolean', value: true },
      { kind: 'number', lexeme: '0' },
      { kind: 'number', lexeme: '1' },
      { kind: 'string', value: '' },
      { kind: 'string', value: '0' },
      { kind: 'string', value: '1' },
    ];
    for (const left of values) {
      for (const right of values) {
        const expected =
          left.kind !== right.kind
            ? false
            : left.kind === 'null'
              ? true
              : left.kind === 'boolean'
                ? right.kind === 'boolean' && left.value === right.value
                : left.kind === 'string'
                  ? right.kind === 'string' && left.value === right.value
                  : right.kind === 'number' && left.lexeme === right.lexeme;
        expect(equalWalkthroughScalar(left, right)).toBe(expected);
      }
    }
  });

  it('rejects a malformed number lexeme instead of coercing it', () => {
    expect(
      equalWalkthroughScalar(
        { kind: 'number', lexeme: '01' },
        { kind: 'number', lexeme: '1' },
      ),
    ).toBe(false);
  });
});

describe('resolveWalkthroughTarget', () => {
  it('resolves query parameters, preferring a matching scalar capture', () => {
    const queryTarget = target('query', {
      queryId: 'q1',
      parameters: [
        named('CustomerID', captured('customer', scalar('BOTTM'))),
        named('Region', literal(scalar('North West'))),
      ],
    });
    const result = resolvedTarget(
      resolveWalkthroughTarget(queryTarget, [
        scalarCapture('customer', scalar('ALFKI')),
      ]),
    );
    expect(result).toEqual({
      kind: 'query',
      queryId: 'q1',
      parameters: [
        { name: 'CustomerID', value: scalar('ALFKI') },
        { name: 'Region', value: scalar('North West') },
      ],
    });
  });

  it('uses the mandatory default on a cold call', () => {
    const cardTarget = target('card', {
      cardId: 'card-1',
      parameters: [named('CustomerID', captured('customer', scalar('BOTTM')))],
    });
    expect(resolvedTarget(resolveWalkthroughTarget(cardTarget, []))).toEqual({
      kind: 'card',
      cardId: 'card-1',
      parameters: [{ name: 'CustomerID', value: scalar('BOTTM') }],
    });
  });

  it('falls back to the default for a wrong-kind capture', () => {
    const queryTarget = target('query', {
      queryId: 'q1',
      parameters: [named('CustomerID', captured('customer', scalar('BOTTM')))],
    });
    expect(
      resolvedTarget(
        resolveWalkthroughTarget(queryTarget, [
          incidentCapture('customer', {
            storeId: 'incident-store',
            incidentId: 'INC-1',
          }),
        ]),
      ),
    ).toEqual({
      kind: 'query',
      queryId: 'q1',
      parameters: [{ name: 'CustomerID', value: scalar('BOTTM') }],
    });
    expect(
      resolvedTarget(
        resolveWalkthroughTarget(queryTarget, [
          {
            kind: 'record',
            name: 'customer',
            value: {
              identity: { kind: 'table', source: 'northwind', table: 'Orders' },
              key: { OrderID: scalar(1) },
              row: {},
            },
          },
        ]),
      ),
    ).toEqual({
      kind: 'query',
      queryId: 'q1',
      parameters: [{ name: 'CustomerID', value: scalar('BOTTM') }],
    });
  });

  it('preserves zero, false, empty string and explicit null literals', () => {
    const boardTarget = target('board', {
      boardId: 'board-1',
      tutorial: true,
      parameters: [
        named('zero', literal(scalar(0))),
        named('no', literal(scalar(false))),
        named('empty', literal(scalar(''))),
        named('missing', literal(scalar(null))),
      ],
    });
    expect(resolvedTarget(resolveWalkthroughTarget(boardTarget, []))).toEqual({
      kind: 'board',
      boardId: 'board-1',
      tutorial: true,
      parameters: [
        { name: 'zero', value: { kind: 'number', lexeme: '0' } },
        { name: 'no', value: { kind: 'boolean', value: false } },
        { name: 'empty', value: { kind: 'string', value: '' } },
        { name: 'missing', value: { kind: 'null' } },
      ],
    });
  });

  it('resolves a table-record key and a related meaning', () => {
    const table = target('table-record', {
      source: 'northwind',
      table: 'Orders',
      key: [named('OrderID', literal(scalar(11045)))],
    });
    expect(resolvedTarget(resolveWalkthroughTarget(table, []))).toEqual({
      kind: 'table-record',
      source: 'northwind',
      table: 'Orders',
      key: [{ name: 'OrderID', value: { kind: 'number', lexeme: '11045' } }],
    });

    const relatedWithoutMeaning = target('related', {
      source: 'northwind',
      table: 'Orders',
      key: [named('OrderID', literal(scalar(11045)))],
    });
    const related = resolvedTarget(
      resolveWalkthroughTarget(relatedWithoutMeaning, []),
    );
    expect(related).toEqual({
      kind: 'related',
      source: 'northwind',
      table: 'Orders',
      key: [{ name: 'OrderID', value: { kind: 'number', lexeme: '11045' } }],
    });
    expect('meaning' in related).toBe(false);

    expect(
      resolvedTarget(
        resolveWalkthroughTarget(
          { ...relatedWithoutMeaning, meaning: 'orders' },
          [],
        ),
      ),
    ).toEqual({
      kind: 'related',
      source: 'northwind',
      table: 'Orders',
      key: [{ name: 'OrderID', value: { kind: 'number', lexeme: '11045' } }],
      meaning: 'orders',
    });
  });

  it('preserves log-source stream absence and resolves its filter', () => {
    const withoutStream = target('log-source', {
      source: 'northwind',
      filter: [named('level', literal(scalar('error')))],
    });
    const resolvedWithout = resolvedTarget(
      resolveWalkthroughTarget(withoutStream, []),
    );
    expect(resolvedWithout).toEqual({
      kind: 'log-source',
      source: 'northwind',
      filter: [{ name: 'level', value: { kind: 'string', value: 'error' } }],
    });
    expect('stream' in resolvedWithout).toBe(false);

    expect(
      resolvedTarget(
        resolveWalkthroughTarget({ ...withoutStream, stream: 'stdout' }, []),
      ),
    ).toEqual({
      kind: 'log-source',
      source: 'northwind',
      stream: 'stdout',
      filter: [{ name: 'level', value: { kind: 'string', value: 'error' } }],
    });
  });

  it('resolves the public-data-provider and check targets', () => {
    expect(
      resolvedTarget(
        resolveWalkthroughTarget(
          target('public-data-provider', { provider: 'ovdb' }),
          [],
        ),
      ),
    ).toEqual({ kind: 'public-data-provider', provider: 'ovdb' });
    expect(
      resolvedTarget(
        resolveWalkthroughTarget(target('check', { checkId: 'check-1' }), []),
      ),
    ).toEqual({ kind: 'check', checkId: 'check-1' });
    expect(
      resolvedTarget(resolveWalkthroughTarget(target('none'), [])),
    ).toEqual({ kind: 'none' });
  });

  it('resolves the incident target list fallback and captured reference', () => {
    expect(
      resolvedTarget(resolveWalkthroughTarget(target('incident'), [])),
    ).toEqual({ kind: 'incident', incident: null });
    expect(
      resolvedTarget(
        resolveWalkthroughTarget(
          target('incident', { incident: literal(scalar(null)) }),
          [],
        ),
      ),
    ).toEqual({ kind: 'incident', incident: null });
    expect(
      resolvedTarget(
        resolveWalkthroughTarget(
          target('incident', {
            incident: captured('incident', scalar(null)),
          }),
          [
            incidentCapture('incident', {
              storeId: 'incident-store',
              incidentId: 'INC-1',
            }),
          ],
        ),
      ),
    ).toEqual({
      kind: 'incident',
      incident: { storeId: 'incident-store', incidentId: 'INC-1' },
    });
  });

  it('never converts a record or scalar capture into an incident reference', () => {
    const incidentTarget = target('incident', {
      incident: captured('incident', scalar(null)),
    });
    expect(
      resolvedTarget(
        resolveWalkthroughTarget(incidentTarget, [
          {
            kind: 'record',
            name: 'incident',
            value: {
              identity: { kind: 'query', queryId: 'q1' },
              key: {},
              row: {},
            },
          },
        ]),
      ),
    ).toEqual({ kind: 'incident', incident: null });
    expect(
      resolvedTarget(
        resolveWalkthroughTarget(incidentTarget, [
          scalarCapture('incident', scalar('INC-1')),
        ]),
      ),
    ).toEqual({ kind: 'incident', incident: null });
  });

  it('refuses an incident literal or default that cannot name a reference', () => {
    expect(
      targetRefusalReason(
        resolveWalkthroughTarget(
          target('incident', { incident: literal(scalar('INC-1')) }),
          [],
        ),
      ),
    ).toBe('invalid-target');
    expect(
      targetRefusalReason(
        resolveWalkthroughTarget(
          target('incident', {
            incident: captured('incident', scalar('INC-1')),
          }),
          [],
        ),
      ),
    ).toBe('invalid-target');
  });

  it('refuses unsupported, needs-newer and /2-only target kinds', () => {
    expect(
      targetRefusalReason(
        resolveWalkthroughTarget(
          { kind: 'query', support: 'needs-newer', queryId: 'q1' },
          [],
        ),
      ),
    ).toBe('unsupported-target');
    expect(
      targetRefusalReason(
        resolveWalkthroughTarget(
          { kind: 'challenge', support: 'supported', challengeId: 'c-1' },
          [],
        ),
      ),
    ).toBe('unsupported-target');
    expect(
      targetRefusalReason(
        resolveWalkthroughTarget(
          {
            kind: 'training-case',
            support: 'supported',
            manifestCaseId: 'case-1',
          },
          [],
        ),
      ),
    ).toBe('unsupported-target');
    expect(
      targetRefusalReason(
        resolveWalkthroughTarget(
          { kind: 'future-kind', support: 'supported' },
          [],
        ),
      ),
    ).toBe('unsupported-target');
  });

  it('returns an isolated copy that caller mutation cannot change', () => {
    const parameters = [
      named('CustomerID', literal(scalar('BOTTM'))),
      named('Region', literal(scalar('North West'))),
    ];
    const queryTarget = target('query', { queryId: 'q1', parameters });
    const result = resolvedTarget(resolveWalkthroughTarget(queryTarget, []));
    (parameters[0] as { value: WalkthroughValue }).value = literal(
      scalar('MUTATED'),
    );
    expect(result).toEqual({
      kind: 'query',
      queryId: 'q1',
      parameters: [
        { name: 'CustomerID', value: scalar('BOTTM') },
        { name: 'Region', value: scalar('North West') },
      ],
    });
    (result as { queryId: string }).queryId = 'MUTATED';
    expect(
      resolvedTarget(resolveWalkthroughTarget(queryTarget, [])),
    ).toMatchObject({ queryId: 'q1' });
  });
});

describe('evaluateWalkthroughCondition context and admission', () => {
  const steps = [
    step({
      id: 's1',
      target: target('query', { queryId: 'q1' }),
      done: condition('parameter-value', { name: 'CustomerID' }),
    }),
  ];

  it('refuses a declaration identity or revision mismatch', () => {
    expect(
      contextRefused(
        evaluate(steps, activityEvidence(parameterSet()), {
          declarationId: 'other',
        }),
      ).reason,
    ).toBe('declaration-mismatch');
    expect(
      contextRefused(
        evaluate(steps, activityEvidence(parameterSet()), {
          declarationRevision: 'b'.repeat(64),
        }),
      ).reason,
    ).toBe('declaration-mismatch');
  });

  it('refuses an invalid project reference', () => {
    expect(
      contextRefused(
        evaluate(steps, activityEvidence(parameterSet()), {
          resolvedProject: { storeId: '', projectId: 'demo' },
        }),
      ).reason,
    ).toBe('invalid-project');
  });

  it.each([
    ['denied', 'admission-denied'],
    ['unavailable', 'admission-unavailable'],
    ['stale', 'admission-stale'],
    ['unsupported', 'admission-unsupported'],
  ] as const)('refuses a %s admission', (kind, reason) => {
    expect(
      contextRefused(
        evaluate(steps, activityEvidence(parameterSet()), {
          admission: { kind },
        }),
      ).reason,
    ).toBe(reason);
  });

  it('refuses an invalid mode and an unknown chapter', () => {
    expect(
      contextRefused(
        evaluate(steps, activityEvidence(parameterSet()), {
          mode: 'invalid' as WalkthroughMode,
        }),
      ).reason,
    ).toBe('invalid-mode');
    expect(
      contextRefused(
        evaluate(steps, activityEvidence(parameterSet()), {
          activeChapterId: 'missing',
        }),
      ).reason,
    ).toBe('unknown-chapter');
  });

  it('resolves a chapter through a declared former id', () => {
    const declaration = declarationOf([
      chapter(steps, { formerIds: ['old-chapter'] }),
    ]);
    const result = evaluated(
      evaluateWalkthroughCondition(
        activityEvidence(parameterSet()),
        declaration,
        context({ activeChapterId: 'old-chapter' }),
      ),
    );
    expect(result.chapterId).toBe('chapter-1');
    expect(result.matches.map((match) => match.stepId)).toEqual(['s1']);
  });

  it('refuses Guided with a missing, foreign or mode-ineligible cursor', () => {
    expect(
      contextRefused(
        evaluate(steps, activityEvidence(parameterSet()), {
          mode: 'guided',
          cursorStepId: null,
        }),
      ).reason,
    ).toBe('invalid-cursor');
    expect(
      contextRefused(
        evaluate(steps, activityEvidence(parameterSet()), {
          mode: 'guided',
          cursorStepId: 's2',
        }),
      ).reason,
    ).toBe('invalid-cursor');

    const exploreOnly = [
      step({
        id: 's1',
        target: target('query', { queryId: 'q1' }),
        done: condition('parameter-value', { name: 'CustomerID' }),
        modes: ['explore'],
      }),
    ];
    expect(
      contextRefused(
        evaluate(exploreOnly, activityEvidence(parameterSet()), {
          mode: 'guided',
          cursorStepId: 's1',
        }),
      ).reason,
    ).toBe('invalid-cursor');
  });
});

describe('exact project and target identity', () => {
  it('matches only an exact five-field project reference', () => {
    const steps = [
      step({
        id: 's1',
        target: target('query', { queryId: 'q1' }),
        done: condition('parameter-value', { name: 'CustomerID' }),
      }),
    ];

    const mismatches: readonly IProjectRef[] = [
      { storeId: 'github', projectId: 'demo', branch: 'main' },
      { storeId: 'github.com', projectId: 'other', branch: 'main' },
      { storeId: 'github.com', projectId: 'demo', branch: 'dev' },
      { storeId: 'firestore', projectId: 'demo', spaceID: 'space-1' },
    ];
    for (const activityProjectRef of mismatches) {
      const result = evaluated(
        evaluate(
          steps,
          activityEvidence(
            parameterSet({ project: activityProject(activityProjectRef) }),
          ),
          { resolvedProject: RESOLVED },
        ),
      );
      expect(result.matches).toEqual([]);
    }

    const shared = evaluated(
      evaluate(
        steps,
        activityEvidence(
          parameterSet({ project: activityProject(SHARED_RESOLVED) }),
        ),
        { resolvedProject: SHARED_RESOLVED },
      ),
    );
    expect(shared.matches.map((match) => match.stepId)).toEqual(['s1']);

    // Absence is significant: a branch-bearing ref is not the bare ref.
    const absenceMismatch = evaluated(
      evaluate(
        steps,
        activityEvidence(
          parameterSet({ project: activityProject(FULL_RESOLVED) }),
        ),
        { resolvedProject: RESOLVED },
      ),
    );
    expect(absenceMismatch.matches).toEqual([]);
  });

  it('requires the target owner, ownerId and parameter name', () => {
    const steps = [
      step({
        id: 's1',
        target: target('board', { boardId: 'board-1' }),
        done: condition('parameter-value', { name: 'region' }),
      }),
    ];
    expect(
      evaluated(
        evaluate(
          steps,
          activityEvidence(
            parameterSet({
              owner: 'board',
              ownerId: 'board-1',
              name: 'region',
            }),
          ),
        ),
      ).matches.map((match) => match.stepId),
    ).toEqual(['s1']);
    for (const activity of [
      parameterSet({ owner: 'query', ownerId: 'board-1', name: 'region' }),
      parameterSet({ owner: 'board', ownerId: 'board-2', name: 'region' }),
      parameterSet({ owner: 'board', ownerId: 'board-1', name: 'other' }),
    ]) {
      expect(
        evaluated(evaluate(steps, activityEvidence(activity))).matches,
      ).toEqual([]);
    }
  });
});

describe('Guided and Explore eligibility', () => {
  function matchingSteps(count: number): WalkthroughStep[] {
    return Array.from({ length: count }, (_, index) =>
      step({
        id: `s${index + 1}`,
        target: target('query', { queryId: 'q1' }),
        done: condition('parameter-value', { name: 'CustomerID' }),
      }),
    );
  }

  it('explores every eligible step in the active chapter only', () => {
    const active = matchingSteps(2);
    const other = step({
      id: 'other',
      target: target('query', { queryId: 'q1' }),
      done: condition('parameter-value', { name: 'CustomerID' }),
    });
    const result = evaluated(
      evaluateWalkthroughCondition(
        activityEvidence(parameterSet()),
        declarationOf([chapter(active), chapter([other], { id: 'chapter-2' })]),
        context({ mode: 'explore', cursorStepId: 's1' }),
      ),
    );
    expect(result.consideredStepIds).toEqual(['s1', 's2']);
    expect(result.matches.map((match) => match.stepId)).toEqual(['s1', 's2']);
  });

  it('limits Guided to the cursor and earlier declared positions', () => {
    const steps = matchingSteps(3);
    const atFirst = evaluated(
      evaluate(steps, activityEvidence(parameterSet()), {
        mode: 'guided',
        cursorStepId: 's1',
      }),
    );
    expect(atFirst.matches.map((match) => match.stepId)).toEqual(['s1']);
    expect(atFirst.consideredStepIds).toEqual(['s1']);

    const atSecond = evaluated(
      evaluate(steps, activityEvidence(parameterSet()), {
        mode: 'guided',
        cursorStepId: 's2',
      }),
    );
    expect(atSecond.matches.map((match) => match.stepId)).toEqual(['s1', 's2']);
    expect(atSecond.consideredStepIds).toEqual(['s1', 's2']);
  });

  it('omits steps whose modes exclude the active mode', () => {
    const steps = [
      step({
        id: 'guided-only',
        target: target('query', { queryId: 'q1' }),
        done: condition('parameter-value', { name: 'CustomerID' }),
        modes: ['guided'],
      }),
      step({
        id: 'explore-only',
        target: target('query', { queryId: 'q1' }),
        done: condition('parameter-value', { name: 'CustomerID' }),
        modes: ['explore'],
      }),
    ];
    const explore = evaluated(
      evaluate(steps, activityEvidence(parameterSet())),
    );
    expect(explore.consideredStepIds).toEqual(['explore-only']);

    const guidedEligible = evaluated(
      evaluate(steps, activityEvidence(parameterSet()), {
        mode: 'guided',
        cursorStepId: 'guided-only',
      }),
    );
    expect(guidedEligible.consideredStepIds).toEqual(['guided-only']);
  });

  it('keeps completed and skipped revisits eligible without inferring progress', () => {
    const steps = matchingSteps(2);
    const result = evaluated(
      evaluate(steps, activityEvidence(parameterSet()), {
        completedStepIds: ['s1'],
        skippedStepIds: ['s2'],
      }),
    );
    expect(result.matches.map((match) => match.stepId)).toEqual(['s1', 's2']);
    expect(result.cursorStepId).toBeNull();
    expect(result).not.toHaveProperty('completed');
    expect(result).not.toHaveProperty('next');
  });

  it('never advances the supplied cursor or chapter', () => {
    const steps = matchingSteps(2);
    const supplied = context({
      mode: 'guided',
      cursorStepId: 's1',
      completedStepIds: [],
    });
    const snapshot = JSON.parse(JSON.stringify(supplied));
    const result = evaluated(
      evaluateWalkthroughCondition(
        activityEvidence(parameterSet()),
        declarationOf([chapter(steps)]),
        supplied,
      ),
    );
    expect(result.cursorStepId).toBe('s1');
    expect(result.chapterId).toBe('chapter-1');
    expect(supplied).toEqual(snapshot);
  });
});

describe('route-reached', () => {
  function boardTargetOf(
    boardId: string,
    overrides: Partial<WalkthroughTarget> = {},
  ): WalkthroughTarget {
    return target('board', { boardId, ...overrides });
  }

  function routeStep(id: string, declared: WalkthroughTarget): WalkthroughStep {
    return step({ id, target: declared, done: condition('route-reached') });
  }

  function boardBinding(
    boardId: string,
    overrides: Partial<WalkthroughRouteBinding> = {},
  ): WalkthroughRouteBinding {
    return {
      target: { kind: 'board', boardId, parameters: [], tutorial: false },
      routeKind: 'board',
      assetIds: [boardId],
      ...overrides,
    };
  }

  function boardFact(boardId: string): RouteLoadedActivity {
    return routeLoaded({ routeKind: 'board', assetIds: [boardId] });
  }

  const steps = [routeStep('s1', boardTargetOf('board-1'))];
  const binding = boardBinding('board-1');

  /**
   * Credits every examined step from one fact whose descriptor is associated
   * with the resolved target of `declared[0]`. Each caller authors the whole
   * disposition it expects; nothing here is derived from the evaluator.
   */
  function creditedStepIds(
    declared: readonly WalkthroughTarget[],
    options: {
      readonly captures?: readonly WalkthroughCapture[];
      readonly bound?: WalkthroughResolvedTarget;
      readonly assetIds?: readonly string[];
    } = {},
  ): string[] {
    const captures = options.captures ?? [];
    const resolvedBinding =
      options.bound ??
      resolvedTarget(
        resolveWalkthroughTarget(declared[0] as WalkthroughTarget, captures),
      );
    const assetIds = options.assetIds ?? ['native-asset-1'];
    const described = declared.map((declaredTarget, index) =>
      routeStep(`step-${index + 1}`, declaredTarget),
    );
    return evaluated(
      evaluate(
        described,
        activityEvidence(
          routeLoaded({
            routeKind: resolvedBinding.kind,
            assetIds: [...assetIds],
          }),
          {
            routeBinding: {
              target: resolvedBinding,
              routeKind: resolvedBinding.kind,
              assetIds: [...assetIds],
            },
          },
        ),
        { captures },
      ),
    ).matches.map((match) => match.stepId);
  }

  it('requires the exact trusted binding and route payload', () => {
    const matchedResult = evaluated(
      evaluate(
        steps,
        activityEvidence(boardFact('board-1'), { routeBinding: binding }),
      ),
    );
    expect(matchedResult.matches.map((match) => match.stepId)).toEqual(['s1']);

    for (const activity of [
      routeLoaded({ routeKind: 'query', assetIds: ['board-1'] }),
      routeLoaded({ routeKind: 'board', assetIds: ['board-2'] }),
      routeLoaded({ routeKind: 'board', assetIds: [] }),
      routeLoaded({ routeKind: 'board', assetIds: ['board-1', 'board-2'] }),
    ]) {
      expect(
        evaluated(
          evaluate(
            steps,
            activityEvidence(activity, { routeBinding: binding }),
          ),
        ).matches,
      ).toEqual([]);
    }
  });

  it('refuses a missing binding or a malformed association', () => {
    expect(
      evaluated(evaluate(steps, activityEvidence(routeLoaded()))).refusals,
    ).toEqual([{ stepId: 's1', reason: 'missing-route-binding' }]);

    const inheritedBinding: WalkthroughRouteBinding = Object.assign(
      Object.create({
        target: {
          kind: 'board',
          boardId: 'board-1',
          parameters: [],
          tutorial: false,
        },
      }),
      { routeKind: 'board', assetIds: ['board-1'] },
    );
    const malformed: readonly unknown[] = [
      { routeKind: 'board', assetIds: ['board-1'] },
      {
        target: { kind: 'board', boardId: 'board-1', parameters: [] },
        routeKind: 'board',
        assetIds: ['board-1'],
      },
      {
        target: {
          kind: 'board',
          boardId: 'board-1',
          parameters: [],
          tutorial: 'yes',
        },
        routeKind: 'board',
        assetIds: ['board-1'],
      },
      {
        target: {
          kind: 'board',
          boardId: 'board-1',
          parameters: [{ name: 'p', value: { kind: 'number', lexeme: '1.' } }],
          tutorial: false,
        },
        routeKind: 'board',
        assetIds: ['board-1'],
      },
      { target: binding.target, routeKind: '', assetIds: ['board-1'] },
      { target: binding.target, routeKind: 'board', assetIds: 'board-1' },
      { ...binding, routeKind: 'query' },
      inheritedBinding,
    ];
    for (const candidate of malformed) {
      expect(
        evaluated(
          evaluate(
            steps,
            activityEvidence(routeLoaded(), {
              routeBinding: candidate as WalkthroughRouteBinding,
            }),
          ),
        ).refusals,
      ).toEqual([{ stepId: 's1', reason: 'invalid-route-binding' }]);
    }
  });

  it('never matches a non-route activity or a none target', () => {
    expect(
      evaluated(
        evaluate(
          steps,
          activityEvidence(parameterSet(), { routeBinding: binding }),
        ),
      ).matches,
    ).toEqual([]);
    const noneStep = [
      step({
        id: 's1',
        target: target('none'),
        done: condition('route-reached'),
      }),
    ];
    expect(
      evaluated(evaluate(noneStep, activityEvidence(routeLoaded()))).refusals,
    ).toEqual([{ stepId: 's1', reason: 'incompatible-target' }]);
  });

  it('credits only the step whose own target the descriptor names', () => {
    const adjacent = [
      routeStep('board-one', boardTargetOf('board-1')),
      routeStep('board-two', boardTargetOf('board-2')),
    ];
    const factForBoardOne = activityEvidence(boardFact('board-1'), {
      routeBinding: boardBinding('board-1'),
    });
    expect(
      evaluated(evaluate(adjacent, factForBoardOne)).matches.map(
        (match) => match.stepId,
      ),
    ).toEqual(['board-one']);
    // Declaration order is irrelevant: the descriptor still names one target.
    expect(
      evaluated(evaluate([...adjacent].reverse(), factForBoardOne)).matches.map(
        (match) => match.stepId,
      ),
    ).toEqual(['board-one']);
    // A descriptor naming board-2 is no witness for either board-1 step, and
    // the route payload must agree with the descriptor as well.
    expect(
      evaluated(
        evaluate(
          adjacent,
          activityEvidence(boardFact('board-1'), {
            routeBinding: boardBinding('board-2'),
          }),
        ),
      ).matches,
    ).toEqual([]);
    expect(
      evaluated(
        evaluate(
          adjacent,
          activityEvidence(boardFact('board-2'), {
            routeBinding: boardBinding('board-2'),
          }),
        ),
      ).matches.map((match) => match.stepId),
    ).toEqual(['board-two']);
    // A self-consistent descriptor for another kind is evidence for nothing
    // here, but it is a well-formed binding rather than a malformed one.
    const otherKind = evaluated(
      evaluate(
        steps,
        activityEvidence(boardFact('board-1'), {
          routeBinding: {
            target: { kind: 'query', queryId: 'q1', parameters: [] },
            routeKind: 'query',
            assetIds: ['q1'],
          },
        }),
      ),
    );
    expect(otherKind.matches).toEqual([]);
    expect(otherKind.refusals).toEqual([]);
  });

  it('cannot cross-credit current or earlier Guided steps', () => {
    const guided = [
      routeStep('board-one', boardTargetOf('board-1')),
      routeStep('board-two', boardTargetOf('board-2')),
    ];
    const atBoardTwo = evaluated(
      evaluate(
        guided,
        activityEvidence(boardFact('board-1'), {
          routeBinding: boardBinding('board-1'),
        }),
        { mode: 'guided', cursorStepId: 'board-two' },
      ),
    );
    expect(atBoardTwo.consideredStepIds).toEqual(['board-one', 'board-two']);
    expect(atBoardTwo.matches.map((match) => match.stepId)).toEqual([
      'board-one',
    ]);
    const atBoardOne = evaluated(
      evaluate(
        guided,
        activityEvidence(boardFact('board-2'), {
          routeBinding: boardBinding('board-2'),
        }),
        { mode: 'guided', cursorStepId: 'board-one' },
      ),
    );
    expect(atBoardOne.consideredStepIds).toEqual(['board-one']);
    expect(atBoardOne.matches).toEqual([]);
  });

  it('separates the same asset reached with different declared values', () => {
    const botm = boardTargetOf('board-1', {
      parameters: [named('CustomerID', literal(scalar('BOTTM')))],
    });
    const alfki = boardTargetOf('board-1', {
      parameters: [named('CustomerID', literal(scalar('ALFKI')))],
    });
    expect(creditedStepIds([botm, alfki])).toEqual(['step-1']);
    expect(creditedStepIds([alfki, botm])).toEqual(['step-1']);

    const tutorial = boardTargetOf('board-1', { tutorial: true });
    const plain = boardTargetOf('board-1');
    expect(creditedStepIds([plain, tutorial])).toEqual(['step-1']);
    expect(creditedStepIds([tutorial, plain])).toEqual(['step-1']);
  });

  it('resolves declared values from current captures, not from the default', () => {
    const capturedBoard = boardTargetOf('board-1', {
      parameters: [named('CustomerID', captured('customer', scalar('BOTTM')))],
    });
    const withAlfki = {
      captures: [scalarCapture('customer', scalar('ALFKI'))],
    };
    const boundToAlfki: WalkthroughResolvedTarget = {
      kind: 'board',
      boardId: 'board-1',
      parameters: [{ name: 'CustomerID', value: scalar('ALFKI') }],
      tutorial: false,
    };
    expect(
      creditedStepIds([capturedBoard], {
        ...withAlfki,
        bound: boundToAlfki,
      }),
    ).toEqual(['step-1']);
    // The declared default is not the resolved target while a capture exists.
    expect(
      creditedStepIds([capturedBoard], {
        ...withAlfki,
        bound: {
          kind: 'board',
          boardId: 'board-1',
          parameters: [{ name: 'CustomerID', value: scalar('BOTTM') }],
          tutorial: false,
        },
      }),
    ).toEqual([]);
  });

  it('may credit every eligible step that resolves to the same exact target', () => {
    expect(
      creditedStepIds([boardTargetOf('board-1'), boardTargetOf('board-1')]),
    ).toEqual(['step-1', 'step-2']);
  });

  it('compares own association fields only', () => {
    expect(isWalkthroughResolvedTarget(binding.target)).toBe(true);
    expect(
      isWalkthroughResolvedTarget({
        kind: 'board',
        boardId: 'board-1',
        parameters: [],
      }),
    ).toBe(false);
    const inheritedTarget = Object.assign(Object.create({ tutorial: false }), {
      kind: 'board',
      boardId: 'board-1',
      parameters: [],
    });
    expect(isWalkthroughResolvedTarget(inheritedTarget)).toBe(false);
    const left: WalkthroughResolvedTarget = {
      kind: 'board',
      boardId: 'board-1',
      parameters: [
        { name: 'a', value: scalar(1) },
        { name: 'b', value: scalar(2) },
      ],
      tutorial: false,
    };
    const samePairsOtherOrder: WalkthroughResolvedTarget = {
      kind: 'board',
      boardId: 'board-1',
      parameters: [
        { name: 'b', value: scalar(2) },
        { name: 'a', value: scalar(1) },
      ],
      tutorial: false,
    };
    expect(equalWalkthroughResolvedTarget(left, samePairsOtherOrder)).toBe(
      true,
    );
    expect(
      equalWalkthroughResolvedTarget(left, {
        ...samePairsOtherOrder,
        parameters: [{ name: 'a', value: scalar('1') }],
      }),
    ).toBe(false);
    expect(
      equalWalkthroughResolvedTarget(left, { ...left, tutorial: true }),
    ).toBe(false);
  });

  it('never cross-credits another target of the same kind', () => {
    const orderKey = (id: number) => [named('OrderID', literal(scalar(id)))];
    const table = (source: string, name: string, id: number) =>
      target('table-record', { source, table: name, key: orderKey(id) });
    const related = (meaning: string) =>
      target('related', {
        source: 'northwind',
        table: 'Orders',
        meaning,
        key: orderKey(1),
      });
    const log = (stream: string, level: string) =>
      target('log-source', {
        source: 'northwind',
        stream,
        filter: [named('level', literal(scalar(level)))],
      });
    const incident = (name: string) =>
      target('incident', { incident: captured(name, scalar(null)) });
    const incidentCaptures: readonly WalkthroughCapture[] = [
      incidentCapture('incident-a', {
        storeId: 'store-1',
        incidentId: 'INC-1',
      }),
      incidentCapture('incident-b', {
        storeId: 'store-2',
        incidentId: 'INC-2',
      }),
    ];

    const cases: readonly (readonly [
      WalkthroughTarget,
      WalkthroughTarget,
      (readonly WalkthroughCapture[])?,
    ])[] = [
      [target('query', { queryId: 'q1' }), target('query', { queryId: 'q2' })],
      [
        target('card', { cardId: 'card-1' }),
        target('card', { cardId: 'card-2' }),
      ],
      [
        target('check', { checkId: 'check-1' }),
        target('check', { checkId: 'check-2' }),
      ],
      [
        target('public-data-provider', { provider: 'provider-1' }),
        target('public-data-provider', { provider: 'provider-2' }),
      ],
      [table('northwind', 'Orders', 1), table('northwind', 'Customers', 1)],
      [table('northwind', 'Orders', 1), table('other', 'Orders', 1)],
      [table('northwind', 'Orders', 1), table('northwind', 'Orders', 2)],
      [related('customer'), related('employee')],
      [log('stdout', 'error'), log('stderr', 'error')],
      [log('stdout', 'error'), log('stdout', 'warn')],
      [incident('incident-a'), incident('incident-b'), incidentCaptures],
      [incident('incident-b'), incident('list-only'), incidentCaptures],
    ];

    for (const [boundTarget, sibling, captures] of cases) {
      expect(
        creditedStepIds([boundTarget, sibling], {
          captures: captures ?? [],
        }),
      ).toEqual(['step-1']);
      expect(
        creditedStepIds([sibling, boundTarget], {
          captures: captures ?? [],
        }),
      ).toEqual(['step-1']);
    }
  });
});

describe('parameter-value', () => {
  function parameterSteps(): WalkthroughStep[] {
    return [
      step({
        id: 's1',
        target: target('query', { queryId: 'q1' }),
        done: condition('parameter-value', { name: 'CustomerID' }),
        capture: 'customer',
      }),
    ];
  }

  it('captures the actual scalar, preserving the native lexeme', () => {
    const result = evaluated(
      evaluate(
        parameterSteps(),
        activityEvidence(
          parameterSet({ value: { kind: 'number', lexeme: '1.0' } }),
        ),
      ),
    );
    expect(result.matches).toEqual([
      expect.objectContaining({
        stepId: 's1',
        capture: scalarCapture('customer', { kind: 'number', lexeme: '1.0' }),
      }),
    ]);
  });

  it('treats an omitted equals as presence-only and compares huge numbers exactly', () => {
    const presenceOnly = [
      step({
        id: 's1',
        target: target('query', { queryId: 'q1' }),
        done: condition('parameter-value', { name: 'CustomerID' }),
      }),
    ];
    expect(
      evaluated(
        evaluate(
          presenceOnly,
          activityEvidence(
            parameterSet({
              value: {
                kind: 'number',
                lexeme: '1e100000000000000000000',
              },
            }),
          ),
        ),
      ).matches.map((match) => match.stepId),
    ).toEqual(['s1']);

    const hugeEquals = [
      step({
        id: 's1',
        target: target('query', { queryId: 'q1' }),
        done: condition('parameter-value', {
          name: 'CustomerID',
          equals: { kind: 'number', lexeme: '1e100000000000000000000' },
        }),
      }),
    ];
    expect(
      evaluated(
        evaluate(
          hugeEquals,
          activityEvidence(
            parameterSet({
              value: {
                kind: 'number',
                lexeme: '10e99999999999999999999',
              },
            }),
          ),
        ),
      ).matches.map((match) => match.stepId),
    ).toEqual(['s1']);
    expect(
      evaluated(
        evaluate(
          hugeEquals,
          activityEvidence(
            parameterSet({
              value: {
                kind: 'number',
                lexeme: '1e100000000000000000001',
              },
            }),
          ),
        ),
      ).matches,
    ).toEqual([]);
  });

  it('compares an optional equals with typed exact semantics', () => {
    const equalsSteps = [
      step({
        id: 's1',
        target: target('query', { queryId: 'q1' }),
        done: condition('parameter-value', {
          name: 'CustomerID',
          equals: scalar('BOTTM'),
        }),
      }),
    ];
    expect(
      evaluated(
        evaluate(
          equalsSteps,
          activityEvidence(parameterSet({ value: scalar('BOTTM') })),
        ),
      ).matches.map((match) => match.stepId),
    ).toEqual(['s1']);
    for (const value of [
      scalar('ALFKI'),
      scalar('BOTTM '),
      scalar(0),
      scalar(false),
      scalar(null),
    ]) {
      expect(
        evaluated(
          evaluate(equalsSteps, activityEvidence(parameterSet({ value }))),
        ).matches,
      ).toEqual([]);
    }
    const numberEquals = [
      step({
        id: 's1',
        target: target('query', { queryId: 'q1' }),
        done: condition('parameter-value', {
          name: 'CustomerID',
          equals: { kind: 'number', lexeme: '1.0' },
        }),
      }),
    ];
    expect(
      evaluated(
        evaluate(
          numberEquals,
          activityEvidence(
            parameterSet({ value: { kind: 'number', lexeme: '1e0' } }),
          ),
        ),
      ).matches.map((match) => match.stepId),
    ).toEqual(['s1']);
    expect(
      evaluated(
        evaluate(
          numberEquals,
          activityEvidence(parameterSet({ value: scalar('1') })),
        ),
      ).matches,
    ).toEqual([]);
  });
});

describe('record-selected', () => {
  const tableTarget = target('table-record', {
    source: 'northwind',
    table: 'Orders',
    key: [named('OrderID', literal(scalar(11045)))],
  });

  it('matches the declared table and key, then compares and captures a field', () => {
    const steps = [
      step({
        id: 's1',
        target: tableTarget,
        done: condition('record-selected', {
          field: 'CustomerID',
          equals: scalar('BOTTM'),
        }),
        capture: 'customer',
      }),
    ];
    expect(
      evaluated(evaluate(steps, activityEvidence(recordSelected()))).matches,
    ).toEqual([
      expect.objectContaining({
        stepId: 's1',
        capture: scalarCapture('customer', scalar('BOTTM')),
      }),
    ]);
    for (const activity of [
      recordSelected({ key: { OrderID: scalar(11046) } }),
      recordSelected({
        asset: { kind: 'table', source: 'northwind', table: 'Customers' },
      }),
      recordSelected({
        asset: { kind: 'query', queryId: 'q1' },
      }),
      recordSelected({ row: { CustomerID: scalar('ALFKI') } }),
      recordSelected({ row: {} }),
    ]) {
      expect(
        evaluated(evaluate(steps, activityEvidence(activity))).matches,
      ).toEqual([]);
    }
  });

  it('matches a saved query result by queryId', () => {
    const steps = [
      step({
        id: 's1',
        target: target('query', { queryId: 'q1' }),
        done: condition('record-selected', { field: 'CustomerID' }),
      }),
    ];
    expect(
      evaluated(
        evaluate(
          steps,
          activityEvidence(
            recordSelected({ asset: { kind: 'query', queryId: 'q1' } }),
          ),
        ),
      ).matches.map((match) => match.stepId),
    ).toEqual(['s1']);
    expect(
      evaluated(
        evaluate(
          steps,
          activityEvidence(
            recordSelected({ asset: { kind: 'query', queryId: 'q2' } }),
          ),
        ),
      ).matches,
    ).toEqual([]);
  });

  it('requires own-property membership, never inherited data', () => {
    const steps = [
      step({
        id: 's1',
        target: target('table-record', {
          source: 'northwind',
          table: 'Orders',
        }),
        done: condition('record-selected', { field: 'CustomerID' }),
      }),
    ];
    const inheritedRow = Object.create({
      CustomerID: scalar('BOTTM'),
    }) as Record<string, WalkthroughActivityScalar>;
    inheritedRow['OrderID'] = scalar(11045);
    expect(
      evaluated(
        evaluate(
          steps,
          activityEvidence(recordSelected({ row: inheritedRow })),
        ),
      ).matches,
    ).toEqual([]);

    const protoRow: Record<string, WalkthroughActivityScalar> = {};
    Object.defineProperty(protoRow, '__proto__', {
      value: scalar('BOTTM'),
      enumerable: true,
      configurable: true,
      writable: true,
    });
    const protoSteps = [
      step({
        id: 's1',
        target: target('table-record', {
          source: 'northwind',
          table: 'Orders',
        }),
        done: condition('record-selected', { field: '__proto__' }),
      }),
    ];
    expect(
      evaluated(
        evaluate(
          protoSteps,
          activityEvidence(recordSelected({ row: protoRow })),
        ),
      ).matches.map((match) => match.stepId),
    ).toEqual(['s1']);
  });

  it('distinguishes a missing field from an explicit null', () => {
    const steps = [
      step({
        id: 's1',
        target: target('table-record', {
          source: 'northwind',
          table: 'Orders',
        }),
        done: condition('record-selected', {
          field: 'CustomerID',
          equals: scalar(null),
        }),
      }),
    ];
    expect(
      evaluated(
        evaluate(
          steps,
          activityEvidence(
            recordSelected({ row: { CustomerID: scalar(null) } }),
          ),
        ),
      ).matches.map((match) => match.stepId),
    ).toEqual(['s1']);
    expect(
      evaluated(evaluate(steps, activityEvidence(recordSelected({ row: {} }))))
        .matches,
    ).toEqual([]);
  });

  it('captures the structured record without a field', () => {
    const steps = [
      step({
        id: 's1',
        target: target('table-record', {
          source: 'northwind',
          table: 'Orders',
        }),
        done: condition('record-selected'),
        capture: 'order',
      }),
    ];
    const activity = recordSelected();
    const result = evaluated(evaluate(steps, activityEvidence(activity)));
    const expectedCapture: WalkthroughCapture = {
      kind: 'record',
      name: 'order',
      value: {
        identity: { kind: 'table', source: 'northwind', table: 'Orders' },
        key: { OrderID: scalar(11045) },
        row: {
          OrderID: scalar(11045),
          CustomerID: scalar('BOTTM'),
        },
      },
    };
    expect(result.matches).toEqual([
      expect.objectContaining({ stepId: 's1', capture: expectedCapture }),
    ]);
    (activity.row as Record<string, WalkthroughActivityScalar>)['CustomerID'] =
      scalar('MUTATED');
    (activity.key as Record<string, WalkthroughActivityScalar>)['OrderID'] =
      scalar(999);
    expect(result.matches[0]?.capture).toEqual(expectedCapture);
  });

  it('refuses an equals without a field instead of guessing from a row', () => {
    const steps = [
      step({
        id: 's1',
        target: target('table-record', {
          source: 'northwind',
          table: 'Orders',
        }),
        done: condition('record-selected', { equals: scalar('BOTTM') }),
      }),
    ];
    expect(
      evaluated(evaluate(steps, activityEvidence(recordSelected()))).refusals,
    ).toEqual([{ stepId: 's1', reason: 'invalid-declaration' }]);
  });

  it('refuses an oversized full-row capture without truncating it', () => {
    const row: Record<string, WalkthroughActivityScalar> = {};
    for (
      let index = 0;
      index <= WALKTHROUGH_EVALUATOR_LIMITS.maxMapCells;
      index += 1
    ) {
      row[`c${index}`] = scalar(index);
    }
    const steps = [
      step({
        id: 's1',
        target: target('table-record', {
          source: 'northwind',
          table: 'Orders',
        }),
        done: condition('record-selected'),
        capture: 'order',
      }),
    ];
    const result = evaluated(
      evaluate(steps, activityEvidence(recordSelected({ row }))),
    );
    expect(result.matches).toEqual([]);
    expect(result.refusals).toEqual([
      { stepId: 's1', reason: 'capture-unrepresentable' },
    ]);
  });
});

describe('query-run', () => {
  const steps = [
    step({
      id: 's1',
      target: target('query', { queryId: 'q1' }),
      done: condition('query-run', { minRows: '1' }),
    }),
  ];

  it('requires ok, the exact query and the canonical minimum rows', () => {
    expect(
      evaluated(
        evaluate(steps, activityEvidence(queryCompleted({ rowCount: 1 }))),
      ).matches.map((match) => match.stepId),
    ).toEqual(['s1']);
    expect(
      evaluated(
        evaluate(steps, activityEvidence(queryCompleted({ rowCount: 0 }))),
      ).matches,
    ).toEqual([]);
    expect(
      evaluated(
        evaluate(steps, activityEvidence(queryCompleted({ ok: false }))),
      ).matches,
    ).toEqual([]);
    expect(
      evaluated(
        evaluate(steps, activityEvidence(queryCompleted({ queryId: 'q2' }))),
      ).matches,
    ).toEqual([]);
  });

  it('keeps omitted minRows as omission rather than inventing a field', () => {
    const omitted = [
      step({
        id: 's1',
        target: target('query', { queryId: 'q1' }),
        done: condition('query-run'),
      }),
    ];
    expect(
      evaluated(
        evaluate(omitted, activityEvidence(queryCompleted({ rowCount: 0 }))),
      ).matches.map((match) => match.stepId),
    ).toEqual(['s1']);
    expect(
      evaluated(
        evaluate(omitted, activityEvidence(queryCompleted({ ok: false }))),
      ).matches,
    ).toEqual([]);
  });

  it('compares huge thresholds without Number rounding', () => {
    const huge = [
      step({
        id: 's1',
        target: target('query', { queryId: 'q1' }),
        done: condition('query-run', {
          minRows: '999999999999999999999999999999',
        }),
      }),
    ];
    expect(
      evaluated(
        evaluate(huge, activityEvidence(queryCompleted({ rowCount: 1 }))),
      ).matches,
    ).toEqual([]);

    const safeBoundary = [
      step({
        id: 's1',
        target: target('query', { queryId: 'q1' }),
        done: condition('query-run', { minRows: '9007199254740991' }),
      }),
    ];
    expect(
      evaluated(
        evaluate(
          safeBoundary,
          activityEvidence(queryCompleted({ rowCount: 9007199254740991 })),
        ),
      ).matches.map((match) => match.stepId),
    ).toEqual(['s1']);
    expect(
      evaluated(
        evaluate(
          safeBoundary,
          activityEvidence(queryCompleted({ rowCount: 9007199254740990 })),
        ),
      ).matches,
    ).toEqual([]);

    const justOver = [
      step({
        id: 's1',
        target: target('query', { queryId: 'q1' }),
        done: condition('query-run', { minRows: '9007199254740992' }),
      }),
    ];
    expect(
      evaluated(
        evaluate(
          justOver,
          activityEvidence(queryCompleted({ rowCount: 9007199254740991 })),
        ),
      ).matches,
    ).toEqual([]);
  });

  it('refuses an unsafe or non-integer row count', () => {
    for (const rowCount of [
      -1,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      1e21,
    ]) {
      expect(
        evaluated(
          evaluate(steps, activityEvidence(queryCompleted({ rowCount }))),
        ).refusals,
      ).toEqual([{ stepId: 's1', reason: 'invalid-fact' }]);
    }
  });
});

describe('panel-open', () => {
  it('matches the exact panel and table asset key', () => {
    const steps = [
      step({
        id: 's1',
        target: target('table-record', {
          source: 'northwind',
          table: 'Orders',
          key: [named('OrderID', literal(scalar(11045)))],
        }),
        done: condition('panel-open', { panel: 'related' }),
      }),
    ];
    expect(
      evaluated(evaluate(steps, activityEvidence(panelOpened()))).matches.map(
        (match) => match.stepId,
      ),
    ).toEqual(['s1']);
    for (const activity of [
      panelOpened({ panel: 'record-details' }),
      panelOpened({
        asset: { kind: 'table', source: 'northwind', table: 'Customers' },
      }),
      panelOpened({
        asset: {
          kind: 'table',
          source: 'northwind',
          table: 'Orders',
          key: { OrderID: scalar(11046) },
        },
      }),
      panelOpened({
        asset: {
          kind: 'table',
          source: 'northwind',
          table: 'Orders',
        },
      }),
      panelOpened({ asset: { kind: 'query', queryId: 'q1' } }),
    ]) {
      expect(
        evaluated(evaluate(steps, activityEvidence(activity))).matches,
      ).toEqual([]);
    }
  });

  it('matches a query asset and never credits a generic route', () => {
    const steps = [
      step({
        id: 's1',
        target: target('query', { queryId: 'q1' }),
        done: condition('panel-open', { panel: 'query-inspection' }),
      }),
    ];
    expect(
      evaluated(
        evaluate(
          steps,
          activityEvidence(
            panelOpened({
              panel: 'query-inspection',
              asset: { kind: 'query', queryId: 'q1' },
            }),
          ),
        ),
      ).matches.map((match) => match.stepId),
    ).toEqual(['s1']);
    expect(
      evaluated(
        evaluate(steps, activityEvidence(routeLoaded({ assetIds: ['q1'] }))),
      ).matches,
    ).toEqual([]);
  });
});

describe('filter-applied', () => {
  it('matches the declared log source, stream, field and literal', () => {
    const steps = [
      step({
        id: 's1',
        target: target('log-source', {
          source: 'northwind',
          stream: 'stdout',
        }),
        done: condition('filter-applied', {
          field: 'level',
          equals: scalar('error'),
        }),
      }),
    ];
    expect(
      evaluated(
        evaluate(
          steps,
          activityEvidence(
            filterApplied({
              field: 'level',
              value: scalar('error'),
              stream: 'stdout',
            }),
          ),
        ),
      ).matches.map((match) => match.stepId),
    ).toEqual(['s1']);
    for (const activity of [
      filterApplied({
        field: 'level',
        value: scalar('warn'),
        stream: 'stdout',
      }),
      filterApplied({
        field: 'message',
        value: scalar('error'),
        stream: 'stdout',
      }),
      filterApplied({
        field: 'level',
        value: scalar('error'),
        stream: 'stderr',
      }),
      filterApplied({
        field: 'level',
        value: scalar('error'),
        source: 'other',
        stream: 'stdout',
      }),
    ]) {
      expect(
        evaluated(evaluate(steps, activityEvidence(activity))).matches,
      ).toEqual([]);
    }
  });

  it('follows a trusted native stream binding when the target omits one', () => {
    const steps = [
      step({
        id: 's1',
        target: target('log-source', { source: 'northwind' }),
        done: condition('filter-applied', { field: 'level' }),
      }),
    ];
    expect(
      evaluated(
        evaluate(
          steps,
          activityEvidence(
            filterApplied({ field: 'level', stream: 'stdout' }),
            { filterStream: 'stdout' },
          ),
        ),
      ).matches.map((match) => match.stepId),
    ).toEqual(['s1']);
    expect(
      evaluated(
        evaluate(
          steps,
          activityEvidence(filterApplied({ field: 'level', stream: 'stdout' })),
        ),
      ).matches,
    ).toEqual([]);
    expect(
      evaluated(
        evaluate(
          steps,
          activityEvidence(
            filterApplied({ field: 'level', stream: 'stderr' }),
            { filterStream: 'stdout' },
          ),
        ),
      ).matches,
    ).toEqual([]);
  });

  it('matches a table source filter but not quick-search or stream noise', () => {
    const steps = [
      step({
        id: 's1',
        target: target('table-record', {
          source: 'northwind',
          table: 'Orders',
        }),
        done: condition('filter-applied', { field: 'CustomerID' }),
      }),
    ];
    expect(
      evaluated(
        evaluate(
          steps,
          activityEvidence(filterApplied({ field: 'CustomerID' })),
        ),
      ).matches.map((match) => match.stepId),
    ).toEqual(['s1']);
    expect(
      evaluated(
        evaluate(
          steps,
          activityEvidence(
            filterApplied({ field: 'CustomerID', stream: 'stdout' }),
          ),
        ),
      ).matches,
    ).toEqual([]);
    expect(
      evaluated(
        evaluate(
          steps,
          activityEvidence(
            filterApplied({ field: 'search', value: scalar('BOT') }),
          ),
        ),
      ).matches,
    ).toEqual([]);
  });
});

describe('check-run', () => {
  const steps = [
    step({
      id: 's1',
      target: target('check', { checkId: 'check-1' }),
      done: condition('check-run'),
    }),
  ];

  it('accepts either admitted outcome and an exact Check ID', () => {
    for (const outcome of ['pass', 'fail'] as const) {
      expect(
        evaluated(
          evaluate(steps, activityEvidence(checkCompleted({ outcome }))),
        ).matches.map((match) => match.stepId),
      ).toEqual(['s1']);
    }
    expect(
      evaluated(
        evaluate(steps, activityEvidence(checkCompleted({ checkId: 'other' }))),
      ).matches,
    ).toEqual([]);
  });

  it('honours a declared outcome and refuses a non-outcome fact', () => {
    const declared = [
      step({
        id: 's1',
        target: target('check', { checkId: 'check-1' }),
        done: condition('check-run', { outcome: 'fail' }),
      }),
    ];
    expect(
      evaluated(
        evaluate(
          declared,
          activityEvidence(checkCompleted({ outcome: 'pass' })),
        ),
      ).matches,
    ).toEqual([]);
    expect(
      evaluated(
        evaluate(
          declared,
          activityEvidence(checkCompleted({ outcome: 'fail' })),
        ),
      ).matches.map((match) => match.stepId),
    ).toEqual(['s1']);
    expect(
      evaluated(
        evaluate(
          declared,
          activityEvidence(
            checkCompleted({ outcome: 'pending' as 'pass' | 'fail' }),
          ),
        ),
      ).refusals,
    ).toEqual([{ stepId: 's1', reason: 'invalid-fact' }]);
  });
});

describe('incident-open', () => {
  it('matches the resolved project list fallback and captures the reference', () => {
    const steps = [
      step({
        id: 's1',
        target: target('incident'),
        done: condition('incident-open'),
        capture: 'incident',
      }),
    ];
    expect(
      evaluated(evaluate(steps, activityEvidence(incidentOpened()))).matches,
    ).toEqual([
      expect.objectContaining({
        stepId: 's1',
        capture: incidentCapture('incident', {
          storeId: 'incident-store',
          incidentId: 'INC-1',
        }),
      }),
    ]);
    expect(
      evaluated(
        evaluate(
          steps,
          activityEvidence(
            incidentOpened({
              project: activityProject({ projectId: 'other' }),
            }),
          ),
        ),
      ).matches,
    ).toEqual([]);
  });

  it('constrains an explicit captured incident target', () => {
    const steps = [
      step({
        id: 's1',
        target: target('incident', {
          incident: captured('incident', scalar(null)),
        }),
        done: condition('incident-open'),
      }),
    ];
    const captures = [
      incidentCapture('incident', {
        storeId: 'incident-store',
        incidentId: 'INC-1',
      }),
    ];
    expect(
      evaluated(
        evaluate(steps, activityEvidence(incidentOpened()), { captures }),
      ).matches.map((match) => match.stepId),
    ).toEqual(['s1']);
    expect(
      evaluated(
        evaluate(
          steps,
          activityEvidence(
            incidentOpened({
              incident: { storeId: 'incident-store', incidentId: 'INC-2' },
            }),
          ),
          { captures },
        ),
      ).matches,
    ).toEqual([]);
  });

  it('refuses a malformed incident reference and a >128 capture identity', () => {
    const steps = [
      step({
        id: 's1',
        target: target('incident'),
        done: condition('incident-open'),
        capture: 'incident',
      }),
    ];
    expect(
      evaluated(
        evaluate(
          steps,
          activityEvidence(
            incidentOpened({
              incident: { storeId: '', incidentId: 'INC-1' },
            }),
          ),
        ),
      ).refusals,
    ).toEqual([{ stepId: 's1', reason: 'invalid-fact' }]);
    expect(
      evaluated(
        evaluate(
          steps,
          activityEvidence(
            incidentOpened({
              incident: {
                storeId: 's'.repeat(
                  WALKTHROUGH_EVALUATOR_LIMITS.maxIdentityChars + 1,
                ),
                incidentId: 'INC-1',
              },
            }),
          ),
        ),
      ).refusals,
    ).toEqual([{ stepId: 's1', reason: 'capture-unrepresentable' }]);
  });
});

describe('asset-exists evidence', () => {
  const steps = [
    step({
      id: 's1',
      target: target('query', { queryId: 'q1' }),
      done: condition('asset-exists', { asset: 'board', id: 'board-1' }),
    }),
  ];

  it('matches only an exact exists answer for the exact key', () => {
    expect(
      evaluated(
        evaluate(steps, assetExistsEvidence({ asset: 'board', id: 'board-1' })),
      ).matches.map((match) => match.stepId),
    ).toEqual(['s1']);
    for (const existence of [
      { kind: 'missing' },
      { kind: 'unavailable', ownerDependency: 'owner' },
    ] as WalkthroughAssetExistence[]) {
      expect(
        evaluated(
          evaluate(
            steps,
            assetExistsEvidence({
              asset: 'board',
              id: 'board-1',
              existence,
            }),
          ),
        ).matches,
      ).toEqual([]);
    }
    for (const evidence of [
      assetExistsEvidence({ asset: 'card', id: 'board-1' }),
      assetExistsEvidence({ asset: 'board', id: 'board-2' }),
      assetExistsEvidence({
        asset: 'board',
        id: 'board-1',
        project: FULL_RESOLVED,
      }),
    ]) {
      expect(evaluated(evaluate(steps, evidence)).matches).toEqual([]);
    }
  });

  it('is never supplied by an activity signal', () => {
    expect(
      evaluated(evaluate(steps, activityEvidence(routeLoaded()))).matches,
    ).toEqual([]);
  });

  it('refuses an unknown existence kind instead of inventing one', () => {
    expect(
      evaluated(
        evaluate(
          steps,
          assetExistsEvidence({
            asset: 'board',
            id: 'board-1',
            existence: { kind: 'future-kind' as 'missing' },
          }),
        ),
      ).refusals,
    ).toEqual([{ stepId: 's1', reason: 'invalid-fact' }]);
  });
});

describe('board-tutorial', () => {
  const target = {
    kind: 'board',
    support: 'supported',
    boardId: 'board-1',
    tutorial: true,
  } as WalkthroughTarget;

  it('matches complete or the declared working-copy card only', () => {
    const steps = [
      step({
        id: 's1',
        target,
        done: condition('board-tutorial', { untilCard: 'risk-by-country' }),
      }),
    ];
    expect(
      evaluated(
        evaluate(
          steps,
          activityEvidence(
            boardTutorialProgress({ complete: true, cards: [] }),
          ),
        ),
      ).matches.map((match) => match.stepId),
    ).toEqual(['s1']);
    expect(
      evaluated(
        evaluate(steps, activityEvidence(boardTutorialProgress())),
      ).matches.map((match) => match.stepId),
    ).toEqual(['s1']);
    expect(
      evaluated(
        evaluate(
          steps,
          activityEvidence(
            boardTutorialProgress({
              complete: false,
              cards: ['other-card'],
            }),
          ),
        ),
      ).matches,
    ).toEqual([]);
    expect(
      evaluated(
        evaluate(
          steps,
          activityEvidence(boardTutorialProgress({ boardId: 'board-2' })),
        ),
      ).matches,
    ).toEqual([]);
  });

  it('refuses a tutorial condition on a non-tutorial board target', () => {
    const steps = [
      step({
        id: 's1',
        target: { ...target, tutorial: false },
        done: condition('board-tutorial'),
      }),
    ];
    expect(
      evaluated(evaluate(steps, activityEvidence(boardTutorialProgress())))
        .refusals,
    ).toEqual([{ stepId: 's1', reason: 'incompatible-target' }]);
  });
});

describe('acknowledged', () => {
  function steps(): WalkthroughStep[] {
    return [
      step({
        id: 's1',
        target: target('none'),
        done: condition('acknowledged'),
      }),
      step({
        id: 's2',
        target: target('none'),
        done: condition('acknowledged'),
      }),
    ];
  }

  it('matches only the exact current step from an explicit intent', () => {
    expect(
      evaluated(
        evaluate(
          steps(),
          { kind: 'acknowledged', stepId: 's1' },
          { mode: 'guided', cursorStepId: 's1' },
        ),
      ).matches.map((match) => match.stepId),
    ).toEqual(['s1']);
    expect(
      evaluated(
        evaluate(
          steps(),
          { kind: 'acknowledged', stepId: 's2' },
          { mode: 'guided', cursorStepId: 's1' },
        ),
      ).matches,
    ).toEqual([]);
  });

  it('refuses an acknowledgement for an eligible non-current step', () => {
    const result = evaluated(
      evaluate(
        steps(),
        { kind: 'acknowledged', stepId: 's2' },
        { mode: 'explore', cursorStepId: 's1' },
      ),
    );
    expect(result.matches).toEqual([]);
    expect(result.refusals).toEqual([{ stepId: 's2', reason: 'not-current' }]);
  });

  it('is never derived from ordinary activity', () => {
    expect(
      evaluated(
        evaluate(steps(), activityEvidence(parameterSet()), {
          mode: 'guided',
          cursorStepId: 's1',
        }),
      ).matches,
    ).toEqual([]);
  });
});

describe('readiness and unsupported declarations', () => {
  it('blocks only steps that declare needs: readiness', () => {
    const steps = [
      step({
        id: 'dependent',
        target: target('query', { queryId: 'q1' }),
        done: condition('parameter-value', { name: 'CustomerID' }),
        needs: 'readiness',
      }),
      step({
        id: 'independent',
        target: target('query', { queryId: 'q1' }),
        done: condition('parameter-value', { name: 'CustomerID' }),
      }),
    ];
    const blocked = evaluated(
      evaluate(steps, activityEvidence(parameterSet()), {
        readiness: { kind: 'blocked', existence: { kind: 'missing' } },
      }),
    );
    expect(blocked.matches.map((match) => match.stepId)).toEqual([
      'independent',
    ]);
    expect(blocked.refusals).toEqual([
      { stepId: 'dependent', reason: 'readiness-blocked' },
    ]);

    const ready = evaluated(
      evaluate(steps, activityEvidence(parameterSet()), {
        readiness: { kind: 'ready' },
      }),
    );
    expect(ready.matches.map((match) => match.stepId)).toEqual([
      'dependent',
      'independent',
    ]);

    const notRequired = evaluated(
      evaluate(steps, activityEvidence(parameterSet()), {
        readiness: { kind: 'not-required' },
      }),
    );
    expect(notRequired.matches.map((match) => match.stepId)).toEqual([
      'independent',
    ]);
  });

  it('reports needs-newer and unknown kinds without a capture', () => {
    const cases: readonly WalkthroughStep[] = [
      step({
        id: 'step-newer',
        target: target('query', { queryId: 'q1' }),
        done: condition('parameter-value', { name: 'CustomerID' }),
        support: 'needs-newer',
        capture: 'customer',
      }),
      step({
        id: 'target-newer',
        target: { kind: 'query', support: 'needs-newer', queryId: 'q1' },
        done: condition('parameter-value', { name: 'CustomerID' }),
        capture: 'customer',
      }),
      step({
        id: 'condition-newer',
        target: target('query', { queryId: 'q1' }),
        done: {
          kind: 'parameter-value',
          support: 'needs-newer',
          name: 'CustomerID',
        },
        capture: 'customer',
      }),
      step({
        id: 'unknown-condition',
        target: target('query', { queryId: 'q1' }),
        done: { kind: 'future-condition', support: 'supported' },
        capture: 'customer',
      }),
      step({
        id: 'two-only-target',
        target: { kind: 'challenge', support: 'supported', challengeId: 'c-1' },
        done: condition('route-reached'),
        capture: 'customer',
      }),
    ];
    const result = evaluated(evaluate(cases, activityEvidence(parameterSet())));
    expect(result.matches).toEqual([]);
    expect(result.refusals).toEqual([
      { stepId: 'step-newer', reason: 'unsupported-step' },
      { stepId: 'target-newer', reason: 'unsupported-target' },
      { stepId: 'condition-newer', reason: 'unsupported-condition' },
      { stepId: 'unknown-condition', reason: 'unsupported-condition' },
      { stepId: 'two-only-target', reason: 'unsupported-target' },
    ]);
  });
});

describe('capture bounds and representability', () => {
  it('keeps the local mirrors equal to the accepted store bounds', () => {
    expect(WALKTHROUGH_EVALUATOR_LIMITS.maxCaptures).toBe(
      WALKTHROUGH_STATE_MAX_CAPTURES,
    );
    expect(WALKTHROUGH_EVALUATOR_LIMITS.maxMapCells).toBe(
      WALKTHROUGH_STATE_MAX_MAP_CELLS,
    );
    expect(WALKTHROUGH_EVALUATOR_LIMITS.maxTextCodePoints).toBe(
      WALKTHROUGH_STATE_MAX_TEXT_CHARS,
    );
    expect(WALKTHROUGH_EVALUATOR_LIMITS.maxIdentityChars).toBe(
      WALKTHROUGH_STATE_MAX_FIELD_CHARS,
    );
  });

  function captureStep(): WalkthroughStep {
    return step({
      id: 's1',
      target: target('query', { queryId: 'q1' }),
      done: condition('parameter-value', { name: 'CustomerID' }),
      capture: 'customer',
    });
  }

  it('refuses a new capture past the 32-capture bound but replaces a name', () => {
    const captures: WalkthroughCapture[] = Array.from(
      { length: WALKTHROUGH_EVALUATOR_LIMITS.maxCaptures },
      (_, index) => scalarCapture(`c${index}`, scalar(index)),
    );
    expect(
      evaluated(
        evaluate([captureStep()], activityEvidence(parameterSet()), {
          captures,
        }),
      ).refusals,
    ).toEqual([{ stepId: 's1', reason: 'capture-unrepresentable' }]);

    const replacing = captures.map((capture) =>
      capture.name === 'c0' ? scalarCapture('customer', scalar(0)) : capture,
    );
    expect(
      evaluated(
        evaluate([captureStep()], activityEvidence(parameterSet()), {
          captures: replacing,
        }),
      ).matches,
    ).toEqual([
      expect.objectContaining({
        stepId: 's1',
        capture: scalarCapture('customer', scalar('BOTTM')),
      }),
    ]);
  });

  it('accepts 4096 code points and refuses 4097 or an unpaired surrogate', () => {
    function captureString(value: string): WalkthroughConditionEvaluation {
      return evaluate(
        [captureStep()],
        activityEvidence(parameterSet({ value: { kind: 'string', value } })),
      );
    }
    expect(evaluated(captureString('x'.repeat(4096))).matches).toHaveLength(1);
    expect(evaluated(captureString('x'.repeat(4097))).refusals).toEqual([
      { stepId: 's1', reason: 'capture-unrepresentable' },
    ]);
    expect(evaluated(captureString('😀'.repeat(4096))).matches).toHaveLength(1);
    expect(evaluated(captureString('😀'.repeat(4097))).refusals).toEqual([
      { stepId: 's1', reason: 'capture-unrepresentable' },
    ]);
    expect(evaluated(captureString('\ud800')).refusals).toEqual([
      { stepId: 's1', reason: 'capture-unrepresentable' },
    ]);
  });

  it('refuses an invalid capture name and an oversized map field name', () => {
    const invalidName = step({
      id: 's1',
      target: target('query', { queryId: 'q1' }),
      done: condition('parameter-value', { name: 'CustomerID' }),
      capture: 'Customer',
    });
    expect(
      evaluated(evaluate([invalidName], activityEvidence(parameterSet())))
        .refusals,
    ).toEqual([{ stepId: 's1', reason: 'capture-unrepresentable' }]);

    const row: Record<string, WalkthroughActivityScalar> = {};
    row['f'.repeat(WALKTHROUGH_EVALUATOR_LIMITS.maxIdentityChars + 1)] =
      scalar('x');
    const recordStep = step({
      id: 's1',
      target: target('table-record', {
        source: 'northwind',
        table: 'Orders',
      }),
      done: condition('record-selected'),
      capture: 'order',
    });
    expect(
      evaluated(
        evaluate([recordStep], activityEvidence(recordSelected({ row }))),
      ).refusals,
    ).toEqual([{ stepId: 's1', reason: 'capture-unrepresentable' }]);
  });
});

describe('determinism and defensive isolation', () => {
  it('is deterministic for repeated and deeply frozen inputs', () => {
    const declaration = deepFreeze(
      declarationOf([
        chapter([
          step({
            id: 's1',
            target: target('query', { queryId: 'q1' }),
            done: condition('parameter-value', { name: 'CustomerID' }),
            capture: 'customer',
          }),
        ]),
      ]),
    );
    const supplied = deepFreeze(
      context({ mode: 'guided', cursorStepId: 's1' }),
    );
    const evidence = deepFreeze(activityEvidence(parameterSet()));
    const first = evaluateWalkthroughCondition(evidence, declaration, supplied);
    const second = evaluateWalkthroughCondition(
      evidence,
      declaration,
      supplied,
    );
    expect(second).toEqual(first);
  });

  it('does not alias caller or returned mutable structures', () => {
    const declaration = declarationOf([
      chapter([
        step({
          id: 's1',
          target: target('query', { queryId: 'q1' }),
          done: condition('parameter-value', { name: 'CustomerID' }),
          capture: 'customer',
        }),
      ]),
    ]);
    const supplied = context({ mode: 'guided', cursorStepId: 's1' });
    const result = evaluateWalkthroughCondition(
      activityEvidence(parameterSet()),
      declaration,
      supplied,
    );
    const seen = evaluated(result);
    const capture = seen.matches[0]?.capture as Extract<
      WalkthroughCapture,
      { kind: 'scalar' }
    >;
    (capture.value as { kind: 'string'; value: string }).value = 'MUTATED';
    (seen.matches[0] as { stepId: string }).stepId = 'MUTATED';
    (seen.declaringProject as { projectId: string }).projectId = 'MUTATED';

    const again = evaluated(
      evaluateWalkthroughCondition(
        activityEvidence(parameterSet()),
        declaration,
        supplied,
      ),
    );
    expect(again.matches[0]?.stepId).toBe('s1');
    expect(again.declaringProject).toEqual(DECLARING);
    expect(again.matches[0]?.capture).toEqual(
      scalarCapture('customer', scalar('BOTTM')),
    );
  });

  it('returns copies of project refs in every proposal', () => {
    const supplied = context({ mode: 'guided', cursorStepId: 's1' });
    const result = evaluated(
      evaluate(
        [
          step({
            id: 's1',
            target: target('query', { queryId: 'q1' }),
            done: condition('parameter-value', { name: 'CustomerID' }),
          }),
        ],
        activityEvidence(parameterSet()),
        supplied,
      ),
    );
    expect(result.resolvedProject).not.toBe(supplied.resolvedProject);
    expect(result.declaringProject).not.toBe(supplied.declaringProject);
    expect(result.matches[0]?.resolvedProject).not.toBe(result.resolvedProject);
  });
});

function readEvaluatorSource(): string {
  const candidates = [
    join(
      process.cwd(),
      'src',
      'lib',
      'walkthroughs',
      'walkthrough-condition-evaluator.ts',
    ),
    join(
      process.cwd(),
      'libs',
      'datatug',
      'main',
      'src',
      'lib',
      'walkthroughs',
      'walkthrough-condition-evaluator.ts',
    ),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return readFileSync(candidate, 'utf8');
  }
  throw new Error('walkthrough evaluator source not found');
}

describe('static purity and no state ownership', () => {
  const source = readEvaluatorSource();

  it('imports only the pure project helper at runtime', () => {
    const runtimeImports = [
      ...source.matchAll(/^import\s+(?!type\b)[\s\S]*?from\s+'([^']+)';/gmu),
    ].map((match) => match[1]);
    expect(runtimeImports.sort()).toEqual(
      ['../core/project-context', './walkthrough-access'].sort(),
    );
  });

  it('has a closed, framework-free import graph', () => {
    const specifiers = [
      ...source.matchAll(
        /^import\s+(?:type\s+)?\{[\s\S]*?\}\s+from\s+'([^']+)';/gmu,
      ),
    ].map((match) => match[1]);
    expect(specifiers.sort()).toEqual(
      [
        '../core/project-context',
        '@datatug/product-profiles/tab-runtime',
        './walkthrough-access',
        './walkthrough-contract',
        './walkthrough-state',
      ].sort(),
    );
  });

  it('never reaches a framework, router, bus, storage, time or IO seam', () => {
    const forbidden = [
      '@angular/',
      "from 'rxjs",
      'from "rxjs',
      'InjectionToken',
      'inject(',
      'sessionStorage',
      'localStorage',
      'indexedDB',
      'XMLHttpRequest',
      'fetch(',
      'console.',
      'document.',
      'window.',
      'navigator.',
      'performance.now',
      'Date.now',
      'new Date',
      'setTimeout',
      'setInterval',
      'requestAnimationFrame',
      'Math.random',
      'WalkthroughActivityChannel',
      'WalkthroughStateStore',
      'WalkthroughProgressStore',
      '.subscribe(',
      '.publish(',
    ];
    for (const token of forbidden) {
      expect(source).not.toContain(token);
    }
  });

  it('never mutates progress or captures through a store method', () => {
    expect(source).not.toMatch(
      /\.(setCapture|removeCapture|complete|skip|moveTo|restart|openProgress|writeIfGeneration|writeActivePointer|clearActivePointer)\s*\(/u,
    );
  });
});
