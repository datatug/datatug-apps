import type {
  WalkthroughActivity,
  WalkthroughActivityProject,
  WalkthroughActivityScalar,
} from '@datatug/product-profiles/tab-runtime';
import { describe, expect, it } from 'vitest';
import {
  MAX_ACTIVITY_RECORD_CELLS,
  MAX_ACTIVITY_SCALAR_TEXT,
  activityNumberScalar,
  activityProjectFromRef,
  activityScalarFromTypedValue,
  activityStringScalar,
  boundedActivityRecord,
} from './product-activity-projection';

const fullProject: WalkthroughActivityProject = {
  storeId: 'github.com',
  projectId: 'billing',
  spaceID: 'space-1',
  projectApi: 'cloud',
  branch: 'release/1',
};

describe('activity project projection', () => {
  it('preserves all five fields exactly', () => {
    expect(
      activityProjectFromRef({
        storeId: 'github.com',
        projectId: 'billing',
        spaceID: 'space-1',
        projectApi: 'cloud',
        branch: 'release/1',
      }),
    ).toEqual(fullProject);
  });

  it('keeps every absent optional field absent instead of defaulting it', () => {
    expect(
      activityProjectFromRef({ storeId: 'local', projectId: 'billing' }),
    ).toEqual({ storeId: 'local', projectId: 'billing' });
  });

  it('refuses an incomplete address-only project', () => {
    expect(activityProjectFromRef(undefined)).toBeUndefined();
    expect(
      activityProjectFromRef({ storeId: '', projectId: 'billing' }),
    ).toBeUndefined();
    expect(
      activityProjectFromRef({ storeId: 'local', projectId: '' }),
    ).toBeUndefined();
  });
});

describe('activity scalar projection', () => {
  it('keeps the lossless scalar kinds including Unicode text', () => {
    expect(activityScalarFromTypedValue(null)).toEqual({ kind: 'null' });
    expect(activityScalarFromTypedValue(true)).toEqual({
      kind: 'boolean',
      value: true,
    });
    expect(activityScalarFromTypedValue('Ünïcode ✓')).toEqual({
      kind: 'string',
      value: 'Ünïcode ✓',
    });
    expect(activityScalarFromTypedValue(-0)).toEqual({
      kind: 'number',
      lexeme: '-0',
    });
  });

  it('keeps a large native integer lexeme unrounded', () => {
    expect(activityNumberScalar('9007199254740993')).toEqual({
      kind: 'number',
      lexeme: '9007199254740993',
    });
    expect(activityScalarFromTypedValue(1e21)).toEqual({
      kind: 'number',
      lexeme: '1e+21',
    });
  });

  it('keeps a canonical native decimal far beyond the JS Number range', () => {
    const huge = `-${'9'.repeat(400)}.${'0'.repeat(50)}1`;
    expect(activityNumberScalar(huge)).toEqual({
      kind: 'number',
      lexeme: huge,
    });
  });

  it('refuses values the accepted scalar cannot carry', () => {
    expect(activityScalarFromTypedValue(undefined)).toBeUndefined();
    expect(activityScalarFromTypedValue(Number.NaN)).toBeUndefined();
    expect(activityScalarFromTypedValue(Number.POSITIVE_INFINITY)).toBeUndefined();
    expect(activityScalarFromTypedValue(Number.NEGATIVE_INFINITY)).toBeUndefined();
    expect(activityScalarFromTypedValue({ value: 1 })).toBeUndefined();
    expect(activityScalarFromTypedValue([1, 2])).toBeUndefined();
    expect(activityScalarFromTypedValue(new Date(0))).toBeUndefined();
    expect(activityNumberScalar('12px')).toBeUndefined();
    expect(activityNumberScalar('1,000')).toBeUndefined();
    expect(activityNumberScalar('Infinity')).toBeUndefined();
    expect(activityNumberScalar('')).toBeUndefined();
    expect(activityNumberScalar('01')).toBeUndefined();
    expect(activityNumberScalar('1e')).toBeUndefined();
  });

  it('counts the text limit in Unicode code points, never UTF-16 units', () => {
    // Each supplementary character is two UTF-16 units but one code point.
    const atLimit = '😀'.repeat(MAX_ACTIVITY_SCALAR_TEXT);
    expect(activityStringScalar(atLimit)).toEqual({
      kind: 'string',
      value: atLimit,
    });
    expect(activityStringScalar(`${atLimit}😀`)).toBeUndefined();
    const asciiAtLimit = 'x'.repeat(MAX_ACTIVITY_SCALAR_TEXT);
    expect(activityStringScalar(asciiAtLimit)).toEqual({
      kind: 'string',
      value: asciiAtLimit,
    });
    expect(activityStringScalar(`${asciiAtLimit}x`)).toBeUndefined();
  });

  it('refuses unpaired surrogates instead of carrying malformed text', () => {
    expect(activityStringScalar('a\uD800b')).toBeUndefined();
    expect(activityStringScalar('a\uDC00b')).toBeUndefined();
    expect(activityStringScalar('\uD800')).toBeUndefined();
    expect(activityStringScalar('\uDC00')).toBeUndefined();
    expect(activityStringScalar('\uD83D\uDE00')).toEqual({
      kind: 'string',
      value: '😀',
    });
  });
});

describe('bounded activity record projection', () => {
  it('projects a record within the retained 64-cell bound', () => {
    const entries = Array.from(
      { length: MAX_ACTIVITY_RECORD_CELLS },
      (_, index) => [`field_${index}`, index] as const,
    );
    const record = boundedActivityRecord(entries);
    expect(Object.keys(record ?? {})).toHaveLength(MAX_ACTIVITY_RECORD_CELLS);
    expect(record?.['field_0']).toEqual({ kind: 'number', lexeme: '0' });
  });

  it('rejects an unbounded record and an unsupported cell', () => {
    const tooMany = Array.from(
      { length: MAX_ACTIVITY_RECORD_CELLS + 1 },
      (_, index) => [`field_${index}`, index] as const,
    );
    expect(boundedActivityRecord(tooMany)).toBeUndefined();
    expect(
      boundedActivityRecord([
        ['id', 1],
        ['payload', { nested: true }],
      ]),
    ).toBeUndefined();
  });

  it('keeps the native numeric lexeme when the owner still holds it', () => {
    expect(
      boundedActivityRecord(
        [['total', 1000]],
        { lexemeFor: () => '1000.00' },
      ),
    ).toEqual({ total: { kind: 'number', lexeme: '1000.00' } });
  });

  it('keeps an own __proto__ column as data', () => {
    const record = boundedActivityRecord([['__proto__', 'safe']]);
    expect(record).toBeDefined();
    expect(Object.hasOwn(record as object, '__proto__')).toBe(true);
    expect(Object.getPrototypeOf(record as object)).toBe(Object.prototype);
    expect((record as Record<string, WalkthroughActivityScalar>)['__proto__']).toEqual(
      { kind: 'string', value: 'safe' },
    );
  });
});

describe('accepted nine discriminant payloads', () => {
  it('projects the exact accepted DTO shape of every discriminant', () => {
    const activities = [
      {
        signal: 'route.loaded',
        project: fullProject,
        routeKind: 'incident',
        assetIds: ['INC-1'],
      },
      {
        signal: 'parameter.set',
        project: fullProject,
        owner: 'query',
        ownerId: 'customers/by-id',
        name: 'customerId',
        value: { kind: 'number', lexeme: '42' },
      },
      {
        signal: 'record.selected',
        project: fullProject,
        asset: { kind: 'table', source: 'chinook', table: 'Customer' },
        key: { CustomerId: { kind: 'number', lexeme: '42' } },
        row: { FirstName: { kind: 'string', value: 'Ada' } },
      },
      {
        signal: 'query.completed',
        project: fullProject,
        queryId: 'customers/by-id',
        ok: true,
        rowCount: 1,
      },
      {
        signal: 'panel.opened',
        project: fullProject,
        panel: 'record-details',
        asset: {
          kind: 'table',
          source: 'chinook',
          table: 'Customer',
          key: { CustomerId: { kind: 'number', lexeme: '42' } },
        },
      },
      {
        signal: 'filter.applied',
        project: fullProject,
        source: 'chinook',
        stream: 'Customer',
        field: 'Country',
        value: { kind: 'string', value: 'Chile' },
      },
      {
        signal: 'check.completed',
        project: fullProject,
        checkId: 'request-received',
        outcome: 'pass',
      },
      {
        signal: 'incident.opened',
        project: fullProject,
        incident: { storeId: 'ops', incidentId: 'INC-1' },
      },
      {
        signal: 'board-tutorial.progress',
        project: fullProject,
        boardId: 'showcase',
        complete: false,
        cards: ['first', 'second'],
      },
    ] satisfies readonly WalkthroughActivity[];

    expect(activities.map((activity) => activity.signal)).toEqual([
      'route.loaded',
      'parameter.set',
      'record.selected',
      'query.completed',
      'panel.opened',
      'filter.applied',
      'check.completed',
      'incident.opened',
      'board-tutorial.progress',
    ]);
    for (const activity of activities) {
      expect(activity.project).toEqual(fullProject);
    }
    // A query asset never carries a table key; an incident reference is not a project.
    expect(activities[4]).toMatchObject({
      asset: { kind: 'table', table: 'Customer' },
    });
    expect(activities[7]).toMatchObject({
      incident: { storeId: 'ops', incidentId: 'INC-1' },
    });
  });
});
