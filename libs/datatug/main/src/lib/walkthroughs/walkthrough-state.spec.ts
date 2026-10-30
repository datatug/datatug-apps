import { describe, expect, it, vi } from 'vitest';
import {
  BOUNDED_TAB_MEMORY_WARNING,
  WalkthroughActivityChannel,
  type RecordSelectedActivity,
  type TabStoragePort,
} from '@datatug/product-profiles/tab-runtime';
import type { IProjectRef } from '../core/project-context';
import type { WalkthroughScalar } from './walkthrough-contract';
import {
  WALKTHROUGH_ACTIVE_POINTER_KEY,
  WALKTHROUGH_STATE_MAX_CAPTURES,
  WALKTHROUGH_STATE_MAX_MAP_CELLS,
  WALKTHROUGH_STATE_MAX_RETAINED_RECORDS,
  WALKTHROUGH_STATE_MAX_TEXT_CHARS,
  WALKTHROUGH_STATE_REJECTED_WARNING,
  WalkthroughStateStore,
  walkthroughProgressKey,
  type WalkthroughActivePointer,
  type WalkthroughCapture,
  type WalkthroughProgressBatch,
  type WalkthroughProgressFormat,
  type WalkthroughStateWriteResult,
  type WalkthroughTrainingPins,
} from './walkthrough-state';

const REVISION_A = 'a'.repeat(64);
const REVISION_B = 'b'.repeat(64);
const REVISION_C = 'c'.repeat(64);
const PINS: WalkthroughTrainingPins = {
  contentPin: { kind: 'git', commit: 'a'.repeat(40) },
  declarationSha256: REVISION_A,
  narrativeSha256: REVISION_B,
  trainingPackageSha256: REVISION_C,
};
const declaring: IProjectRef = {
  storeId: 'github',
  projectId: 'demo-project',
  projectApi: 'cloud',
  branch: 'main',
};
const resolved: IProjectRef = {
  storeId: 'github',
  projectId: 'demo-project-copy',
  projectApi: 'cloud',
  branch: 'main',
};

class MemoryStorage implements TabStoragePort {
  readonly values = new Map<string, string>();
  readonly writes: string[] = [];
  denyRead = false;
  denyWrite = false;
  denyRemove = false;

  getItem(key: string): string | null {
    if (this.denyRead) throw new Error('read denied');
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    if (this.denyWrite) throw new Error('write denied');
    this.writes.push(key);
    this.values.set(key, value);
  }
  removeItem(key: string): void {
    if (this.denyRemove) throw new Error('remove denied');
    this.values.delete(key);
  }
}

function store(storage: TabStoragePort | undefined = new MemoryStorage()) {
  return new WalkthroughStateStore(storage);
}

function open(
  state: WalkthroughStateStore,
  revision = REVISION_A,
  stepIds: readonly string[] = ['a', 'b', 'c'],
) {
  return state.openProgress({
    declaringProject: declaring,
    walkthroughId: 'tour',
    revision,
    stepIds,
  });
}

function rawProgress(overrides: Record<string, unknown>): string {
  return JSON.stringify({
    namespace: 'datatug-walkthrough/1',
    version: 1,
    declaringProject: declaring,
    walkthroughId: 'tour',
    revision: REVISION_A,
    cursor: 'a',
    completed: ['a'],
    skipped: [],
    captures: [],
    emittedEventKeys: [],
    ...overrides,
  });
}

function progressKey(): string {
  return walkthroughProgressKey(declaring, 'tour');
}

const scalar = (
  name: string,
  value: WalkthroughScalar,
): WalkthroughCapture => ({ kind: 'scalar', name, value });

const pointer: WalkthroughActivePointer = {
  declaringProject: declaring,
  walkthroughId: 'tour',
  chapterId: 'find',
  mode: 'explore',
  resolvedProject: resolved,
};

describe('WalkthroughStateStore active pointer', () => {
  it('round-trips the exact declaring/resolved identities, chapter and mode', () => {
    const storage = new MemoryStorage();
    const state = store(storage);
    expect(state.writeActivePointer(pointer)).toMatchObject({
      applied: true,
      persisted: true,
    });
    expect(state.readActivePointer()).toEqual({
      status: 'found',
      pointer,
    });
    // One tab-wide pointer record, not one per walkthrough.
    expect(
      [...storage.values.keys()].filter((key) =>
        key.includes('active-pointer'),
      ),
    ).toHaveLength(1);
  });

  it('returns a defensive snapshot and rejects unknown pointer fields', () => {
    const storage = new MemoryStorage();
    const state = store(storage);
    state.writeActivePointer(pointer);
    const read = state.readActivePointer();
    if (read.status !== 'found') throw new Error('pointer missing');
    (read.pointer.declaringProject as { projectId: string }).projectId =
      'mutated';
    expect(state.readActivePointer()).toMatchObject({
      status: 'found',
      pointer: { declaringProject: { projectId: 'demo-project' } },
    });
    storage.values.set(
      WALKTHROUGH_ACTIVE_POINTER_KEY,
      JSON.stringify({ ...pointer, checkpoint: 'later' }),
    );
    expect(state.readActivePointer()).toEqual({
      status: 'rejected',
      warning: WALKTHROUGH_STATE_REJECTED_WARNING,
      removed: true,
    });
    expect(storage.values.has(WALKTHROUGH_ACTIVE_POINTER_KEY)).toBe(false);
  });

  it('rejects a later-profile pointer instead of reading it as /1', () => {
    const storage = new MemoryStorage();
    storage.values.set(
      WALKTHROUGH_ACTIVE_POINTER_KEY,
      JSON.stringify({ ...pointer, mode: 'training' }),
    );
    expect(store(storage).readActivePointer()).toMatchObject({
      status: 'rejected',
      removed: true,
    });
  });
});

describe('WalkthroughStateStore progress', () => {
  it('starts fresh on the first declared step and persists no activity by itself', () => {
    const storage = new MemoryStorage();
    const state = store(storage);
    const opened = open(state);
    expect(opened.openResult).toMatchObject({
      status: 'fresh',
      discardedCaptures: 0,
      discardedStepIds: [],
      persisted: false,
    });
    expect(opened.progress).toMatchObject({
      cursor: 'a',
      completed: [],
      skipped: [],
      captures: [],
      emittedEventKeys: [],
    });
    expect(storage.values.size).toBe(0);

    // Activity delivery is not wired to progress: even a matching route and
    // record signal cannot complete or persist a step.
    const channel = new WalkthroughActivityChannel();
    channel.publish({
      signal: 'route.loaded',
      project: declaring,
      routeKind: 'query',
      assetIds: ['orders'],
    });
    channel.publish({
      signal: 'record.selected',
      project: declaring,
      asset: { kind: 'table', source: 'demodb', table: 'orders' },
      key: { OrderID: { kind: 'number', lexeme: '11045' } },
      row: {},
    });
    expect(opened.progress).toMatchObject({
      completed: [],
      skipped: [],
      captures: [],
      cursor: 'a',
    });
    expect(storage.values.size).toBe(0);
  });

  it('round-trips all lossless scalar variants, an incident ref and both record identities', () => {
    const storage = new MemoryStorage();
    const state = store(storage);
    const opened = open(state);
    expect(
      opened.setCapture(
        scalar('nothing', { kind: 'null' }),
      ),
    ).toMatchObject({ applied: true });
    expect(
      opened.setCapture(
        scalar('flag', { kind: 'boolean', value: true }),
      ),
    ).toMatchObject({ applied: true });
    expect(
      opened.setCapture(
        scalar('amount', { kind: 'number', lexeme: '-0.10e+2' }),
      ),
    ).toMatchObject({ applied: true });
    expect(
      opened.setCapture(
        scalar('customer', { kind: 'string', value: 'München 東京 🙂' }),
      ),
    ).toMatchObject({ applied: true });
    expect(
      opened.setCapture({
        kind: 'incident',
        name: 'incident',
        value: { storeId: 'incidents', incidentId: 'incident-1' },
      }),
    ).toMatchObject({ applied: true });
    expect(
      opened.setCapture({
        kind: 'record',
        name: 'record',
        value: {
          identity: { kind: 'table', source: 'demodb', table: 'orders' },
          key: { OrderID: { kind: 'number', lexeme: '11045' } },
          row: {
            CustomerID: { kind: 'string', value: 'BOTTM' },
            Missing: { kind: 'null' },
          },
        },
      }),
    ).toMatchObject({ applied: true });
    expect(
      opened.setCapture({
        kind: 'record',
        name: 'query-record',
        value: {
          identity: { kind: 'query', queryId: 'orders' },
          key: { OrderID: { kind: 'string', value: '11045' } },
          row: {},
        },
      }),
    ).toMatchObject({ applied: true });

    const reopened = open(state);
    expect(reopened.openResult.status).toBe('restored');
    const captures = reopened.progress.captures;
    expect(captures.map((capture) => capture.name)).toEqual([
      'amount',
      'customer',
      'flag',
      'incident',
      'nothing',
      'query-record',
      'record',
    ]);
    expect(
      captures.find((capture) => capture.name === 'amount'),
    ).toEqual({
      kind: 'scalar',
      name: 'amount',
      value: { kind: 'number', lexeme: '-0.10e+2' },
    });
    expect(
      captures.find((capture) => capture.name === 'customer'),
    ).toEqual({
      kind: 'scalar',
      name: 'customer',
      value: { kind: 'string', value: 'München 東京 🙂' },
    });
    expect(
      captures.find((capture) => capture.name === 'query-record'),
    ).toEqual({
      kind: 'record',
      name: 'query-record',
      value: {
        identity: { kind: 'query', queryId: 'orders' },
        key: { OrderID: { kind: 'string', value: '11045' } },
        row: {},
      },
    });
  });

  it('returns independent nested snapshots for records and maps', () => {
    const storage = new MemoryStorage();
    const state = store(storage);
    const opened = open(state);
    opened.setCapture({
      kind: 'record',
      name: 'record',
      value: {
        identity: { kind: 'table', source: 'demodb', table: 'orders' },
        key: { OrderID: { kind: 'number', lexeme: '11045' } },
        row: { CustomerID: { kind: 'string', value: 'BOTTM' } },
      },
    });
    const first = opened.progress;
    const capture = first.captures[0];
    if (capture?.kind !== 'record') throw new Error('record capture missing');
    (capture.value.key as Record<string, WalkthroughScalar>)['OrderID'] = {
      kind: 'string',
      value: 'changed',
    };
    (capture.value.row as Record<string, WalkthroughScalar>)['CustomerID'] = {
      kind: 'null',
    };
    (capture.value as { identity: unknown }).identity = {
      kind: 'query',
      queryId: 'changed',
    };
    expect(opened.progress.captures[0]).toEqual({
      kind: 'record',
      name: 'record',
      value: {
        identity: { kind: 'table', source: 'demodb', table: 'orders' },
        key: { OrderID: { kind: 'number', lexeme: '11045' } },
        row: { CustomerID: { kind: 'string', value: 'BOTTM' } },
      },
    });
    expect(open(state).progress.captures[0]).toEqual({
      kind: 'record',
      name: 'record',
      value: {
        identity: { kind: 'table', source: 'demodb', table: 'orders' },
        key: { OrderID: { kind: 'number', lexeme: '11045' } },
        row: { CustomerID: { kind: 'string', value: 'BOTTM' } },
      },
    });
  });

  it('records completion, skip and cursor only as explicit owner requests', () => {
    const state = store();
    const opened = open(state);
    expect(opened.complete('a')).toMatchObject({ applied: true, persisted: true });
    expect(opened.progress).toMatchObject({
      completed: ['a'],
      skipped: [],
      cursor: 'a',
    });
    expect(opened.skip('b')).toMatchObject({ applied: true, persisted: true });
    expect(opened.progress).toMatchObject({
      completed: ['a'],
      skipped: ['b'],
      cursor: 'a',
    });
    expect(opened.moveTo('c')).toMatchObject({ applied: true, persisted: true });
    expect(opened.progress.cursor).toBe('c');
    expect(opened.moveTo('c')).toMatchObject({
      applied: false,
      reason: 'no-change',
    });
    expect(opened.complete('missing')).toMatchObject({
      applied: false,
      reason: 'unknown-step',
    });
    expect(open(state).progress).toMatchObject({
      completed: ['a'],
      skipped: ['b'],
      cursor: 'c',
    });
  });

  it('replaces and removes one capture without touching another', () => {
    const state = store();
    const opened = open(state);
    opened.setCapture(scalar('first', { kind: 'string', value: 'one' }));
    opened.setCapture(scalar('second', { kind: 'string', value: 'two' }));
    expect(
      opened.setCapture(scalar('first', { kind: 'null' })),
    ).toMatchObject({ applied: true });
    expect(opened.progress.captures).toEqual([
      { kind: 'scalar', name: 'first', value: { kind: 'null' } },
      { kind: 'scalar', name: 'second', value: { kind: 'string', value: 'two' } },
    ]);
    expect(opened.removeCapture('first')).toMatchObject({ applied: true });
    expect(opened.progress.captures).toEqual([
      { kind: 'scalar', name: 'second', value: { kind: 'string', value: 'two' } },
    ]);
    expect(open(state).progress.captures).toHaveLength(1);
    expect(opened.removeCapture('first')).toMatchObject({
      applied: false,
      reason: 'no-change',
    });
  });

  it('rejects an unsupported capture kind rather than storing an opaque value', () => {
    const opened = open(store());
    const unsupported = {
      kind: 'checkpoint',
      name: 'future',
      value: { kind: 'null' },
    } as unknown as WalkthroughCapture;
    expect(opened.setCapture(unsupported)).toEqual({
      applied: false,
      persisted: false,
      reason: 'invalid',
    });
    expect(opened.progress.captures).toEqual([]);
  });

  it('keeps captures, maps and text independently bounded without truncation', () => {
    const opened = open(store());
    for (let index = 0; index < WALKTHROUGH_STATE_MAX_CAPTURES; index += 1) {
      expect(
        opened.setCapture(
          scalar(`c${String(index)}`, { kind: 'null' }),
        ).applied,
      ).toBe(true);
    }
    expect(
      opened.setCapture(scalar('extra', { kind: 'null' })),
    ).toEqual({
      applied: false,
      persisted: false,
      reason: 'bound',
    });
    expect(opened.progress.captures).toHaveLength(
      WALKTHROUGH_STATE_MAX_CAPTURES,
    );

    const maps = open(store());
    const key: Record<string, WalkthroughScalar> = {};
    for (let index = 0; index <= WALKTHROUGH_STATE_MAX_MAP_CELLS; index += 1) {
      key[`column-${String(index)}`] = { kind: 'null' };
    }
    expect(
      maps.setCapture({
        kind: 'record',
        name: 'record',
        value: {
          identity: { kind: 'table', source: 'demodb', table: 'orders' },
          key,
          row: {},
        },
      }),
    ).toMatchObject({ applied: false, reason: 'invalid' });

    const text = open(store());
    expect(
      text.setCapture(
        scalar('too-long', {
          kind: 'string',
          value: 'x'.repeat(WALKTHROUGH_STATE_MAX_TEXT_CHARS + 1),
        }),
      ),
    ).toMatchObject({ applied: false, reason: 'invalid' });

    const large = open(store());
    const wideRow: Record<string, WalkthroughScalar> = {};
    for (let index = 0; index < WALKTHROUGH_STATE_MAX_MAP_CELLS; index += 1) {
      wideRow[`field-${String(index)}`] = {
        kind: 'string',
        value: 'x'.repeat(WALKTHROUGH_STATE_MAX_TEXT_CHARS),
      };
    }
    expect(
      large.setCapture({
        kind: 'record',
        name: 'huge',
        value: {
          identity: { kind: 'table', source: 'demodb', table: 'orders' },
          key: {},
          row: wideRow,
        },
      }),
    ).toMatchObject({ applied: false, reason: 'too-large' });
  });

  it('migrates only surviving step IDs, drops every capture and picks the first unconsumed step', () => {
    const storage = new MemoryStorage();
    const state = store(storage);
    const first = open(state);
    first.complete('a');
    first.complete('b');
    first.skip('c');
    first.moveTo('b');
    first.setCapture(scalar('customer', { kind: 'string', value: 'BOTTM' }));
    first.setCapture({
      kind: 'incident',
      name: 'incident',
      value: { storeId: 'incidents', incidentId: 'incident-1' },
    });
    first.setCapture({
      kind: 'record',
      name: 'record',
      value: {
        identity: { kind: 'query', queryId: 'orders' },
        key: {},
        row: { CustomerID: { kind: 'string', value: 'BOTTM' } },
      },
    });
    first.markEventEmitted('chapter:find');
    first.markEventEmitted('step:a');

    const migrated = open(state, REVISION_B, ['a', 'c', 'd']);
    expect(migrated.openResult).toMatchObject({
      status: 'migrated',
      discardedCaptures: 3,
      discardedStepIds: ['b'],
      persisted: true,
    });
    expect(migrated.progress).toMatchObject({
      revision: REVISION_B,
      completed: ['a'],
      skipped: ['c'],
      captures: [],
      cursor: 'd',
      emittedEventKeys: ['chapter:find', 'step:a'],
    });
    // The migration is durable, not a one-shot view.
    const again = open(state, REVISION_B, ['a', 'c', 'd']);
    expect(again.openResult.status).toBe('restored');
    expect(again.progress).toMatchObject({
      completed: ['a'],
      skipped: ['c'],
      captures: [],
      cursor: 'd',
    });
  });

  it('handles a fully consumed declaration on migration explicitly', () => {
    const state = store();
    const first = open(state);
    first.complete('a');
    first.skip('b');
    first.setCapture(scalar('customer', { kind: 'string', value: 'BOTTM' }));
    const migrated = open(state, REVISION_B, ['a', 'b']);
    expect(migrated.openResult.status).toBe('migrated');
    expect(migrated.progress.cursor).toBeNull();
    expect(migrated.progress.captures).toEqual([]);
  });

  it('keeps projects, walkthroughs and ports independent', () => {
    const firstPort = new MemoryStorage();
    const secondPort = new MemoryStorage();
    const firstStore = store(firstPort);
    const secondStore = store(secondPort);
    const otherProject: IProjectRef = {
      storeId: 'github',
      projectId: 'other-project',
      projectApi: 'cloud',
      branch: 'main',
    };
    const first = open(firstStore);
    first.complete('a');
    const otherWalkthrough = firstStore.openProgress({
      declaringProject: declaring,
      walkthroughId: 'other-tour',
      revision: REVISION_A,
      stepIds: ['a', 'b', 'c'],
    });
    otherWalkthrough.complete('b');
    const otherProjectProgress = firstStore.openProgress({
      declaringProject: otherProject,
      walkthroughId: 'tour',
      revision: REVISION_A,
      stepIds: ['a', 'b', 'c'],
    });
    otherProjectProgress.complete('c');
    const second = open(secondStore);

    expect(first.progress.completed).toEqual(['a']);
    expect(otherWalkthrough.progress.completed).toEqual(['b']);
    expect(otherProjectProgress.progress.completed).toEqual(['c']);
    expect(second.progress.completed).toEqual([]);
    expect(open(firstStore).progress.completed).toEqual(['a']);
    expect(
      firstStore.openProgress({
        declaringProject: otherProject,
        walkthroughId: 'tour',
        revision: REVISION_A,
        stepIds: ['a', 'b', 'c'],
      }).progress.completed,
    ).toEqual(['c']);
  });

  it('keeps a newer mutation in memory when the tab storage refuses the write', () => {
    const storage = new MemoryStorage();
    const state = store(storage);
    const opened = open(state);
    opened.complete('a');
    storage.denyWrite = true;
    expect(opened.complete('b')).toMatchObject({
      applied: true,
      persisted: false,
      warning: BOUNDED_TAB_MEMORY_WARNING,
    });
    expect(opened.progress.completed).toEqual(['a', 'b']);
    // The same live tab realm shares the newer in-memory record.
    expect(open(state).progress.completed).toEqual(['a', 'b']);
    expect(JSON.parse(storage.values.get(progressKey()) ?? '{}')).toMatchObject({
      completed: ['a'],
    });
  });

  it('rejects unsupported, unknown-field and invalid persisted records instead of migrating them', () => {
    const cases: readonly Record<string, unknown>[] = [
      { checkpoint: { mode: 'training' } },
      {
        namespace: 'datatug-walkthrough/2',
        version: 2,
        checkpoint: { mode: 'training' },
      },
      {
        captures: [{ kind: 'scalar', name: 'x', value: { kind: 'float', value: 1 } }],
      },
      {
        captures: [
          {
            kind: 'scalar',
            name: 'x',
            value: { kind: 'string', value: '\ud800' },
          },
        ],
      },
      {
        captures: [
          {
            kind: 'record',
            name: 'x',
            value: {
              identity: { kind: 'table', queryId: 'orders' },
              key: {},
              row: {},
            },
          },
        ],
      },
      {
        completed: ['a', 'a'],
      },
      {
        captures: [
          {
            kind: 'record',
            name: 'x',
            value: {
              identity: { kind: 'query', queryId: 'orders' },
              key: Object.fromEntries(
                Array.from(
                  { length: WALKTHROUGH_STATE_MAX_MAP_CELLS + 1 },
                  (_, index) => [`c${String(index)}`, { kind: 'null' }],
                ),
              ),
              row: {},
            },
          },
        ],
      },
    ];
    for (const overrides of cases) {
      const storage = new MemoryStorage();
      storage.values.set(progressKey(), rawProgress(overrides));
      const opened = open(store(storage));
      expect(opened.openResult).toMatchObject({
        status: 'rejected',
        discardedCaptures: 0,
        warning: WALKTHROUGH_STATE_REJECTED_WARNING,
      });
      expect(opened.progress).toMatchObject({
        completed: [],
        skipped: [],
        captures: [],
        cursor: 'a',
      });
      expect(storage.values.has(progressKey())).toBe(false);
    }
  });

  it('rejects an oversized persisted record without loading or truncating it', () => {
    const storage = new MemoryStorage();
    storage.values.set(
      progressKey(),
      rawProgress({
        captures: [
          {
            kind: 'scalar',
            name: 'x',
            value: {
              kind: 'string',
              value: 'x'.repeat(40 * 1024),
            },
          },
        ],
      }),
    );
    const opened = open(store(storage));
    expect(opened.openResult.status).toBe('rejected');
    expect(storage.values.has(progressKey())).toBe(false);
  });
});

describe('WalkthroughStateStore /1 and /2 progress isolation', () => {
  function openFormat(
    state: WalkthroughStateStore,
    format: WalkthroughProgressFormat,
    revision = REVISION_A,
    stepIds: readonly string[] = ['a', 'b', 'c'],
    pins: WalkthroughTrainingPins | undefined = format === '2'
      ? PINS
      : undefined,
  ) {
    return state.openProgress({
      declaringProject: declaring,
      walkthroughId: 'tour',
      revision,
      stepIds,
      format,
      ...(pins === undefined ? {} : { pins }),
    });
  }

  it('keeps the exact /1 key and same-ID migration when the format is explicit', () => {
    const storage = new MemoryStorage();
    const state = store(storage);
    const first = openFormat(state, '1');
    expect(progressKey()).toBe(
      JSON.stringify([
        'datatug-walkthrough/1',
        'progress',
        ['github', 'demo-project', null, 'cloud', 'main'],
        'tour',
      ]),
    );
    first.complete('a');
    expect(storage.values.has(progressKey())).toBe(true);

    const migrated = openFormat(state, '1', REVISION_B, ['a', 'c', 'd']);
    expect(migrated.openResult).toMatchObject({
      status: 'migrated',
      discardedCaptures: 0,
      discardedStepIds: [],
      persisted: true,
    });
    expect(migrated.progress).toMatchObject({
      namespace: 'datatug-walkthrough/1',
      revision: REVISION_B,
      completed: ['a'],
      cursor: 'c',
    });
  });

  it('never reads or writes /1 credit through the /2 record kind', () => {
    const storage = new MemoryStorage();
    const state = store(storage);
    const legacy = state.openProgress({
      declaringProject: declaring,
      walkthroughId: 'tour',
      revision: REVISION_A,
      stepIds: ['a', 'b', 'c'],
    });
    legacy.complete('a');

    const training = openFormat(state, '2');
    expect(training.openResult.status).toBe('fresh');
    expect(training.progress).toMatchObject({
      namespace: 'datatug-walkthrough/2',
      completed: [],
      skipped: [],
      captures: [],
      cursor: 'a',
    });
    training.complete('b');

    expect(openFormat(state, '1').progress.completed).toEqual(['a']);
    expect(openFormat(state, '2').progress.completed).toEqual(['b']);
    expect(walkthroughProgressKey(declaring, 'tour', '2')).not.toBe(
      progressKey(),
    );
    expect(
      storage.values.has(walkthroughProgressKey(declaring, 'tour', '2')),
    ).toBe(true);
  });

  it('discards /2 same-ID completion and position on a training pin change', () => {
    const storage = new MemoryStorage();
    const state = store(storage);
    const first = openFormat(state, '2');
    first.complete('a');
    first.skip('b');
    first.moveTo('b');
    first.setCapture(
      scalar('customer', { kind: 'string', value: 'BOTTM' }),
    );
    // The record itself carries the private pin identity, not the bare
    // declaration revision, so it can reject older content without the `/2`
    // session record.
    const stored = JSON.parse(
      storage.values.get(walkthroughProgressKey(declaring, 'tour', '2')) ?? '{}',
    ) as { revision?: string };
    expect(stored.revision).toMatch(/^[0-9a-f]{64}$/u);
    expect(stored.revision).not.toBe(REVISION_A);

    // Only the content pin changes: the declaration bytes and revision do not.
    const changedPins: WalkthroughTrainingPins = {
      ...PINS,
      contentPin: { kind: 'git', commit: 'b'.repeat(40) },
    };
    const changed = openFormat(
      state,
      '2',
      REVISION_A,
      ['a', 'b', 'c'],
      changedPins,
    );
    expect(changed.openResult).toMatchObject({
      status: 'discarded',
      discardedCaptures: 1,
      discardedStepIds: ['a', 'b'],
      persisted: false,
    });
    expect(changed.progress).toMatchObject({
      namespace: 'datatug-walkthrough/2',
      cursor: 'a',
      completed: [],
      skipped: [],
      captures: [],
      emittedEventKeys: [],
    });
    // The old pins' record is gone: the new pins start genuinely fresh.
    expect(
      openFormat(state, '2', REVISION_A, ['a', 'b', 'c'], changedPins)
        .openResult.status,
    ).toBe('fresh');
  });

  it('never restores an older /2 record that carries no pin identity', () => {
    const storage = new MemoryStorage();
    const state = store(storage);
    // Exactly what a record written before `/2` became self-pinned looks like:
    // the plain declaration revision with old same-ID credit.
    storage.values.set(
      walkthroughProgressKey(declaring, 'tour', '2'),
      JSON.stringify({
        namespace: 'datatug-walkthrough/2',
        version: 1,
        declaringProject: declaring,
        walkthroughId: 'tour',
        revision: REVISION_A,
        cursor: 'b',
        completed: ['a'],
        skipped: [],
        captures: [],
        emittedEventKeys: [],
      }),
    );
    const opened = openFormat(state, '2');
    expect(opened.openResult).toMatchObject({
      status: 'discarded',
      discardedStepIds: ['a'],
      persisted: false,
    });
    expect(opened.progress).toMatchObject({ completed: [], cursor: 'a' });
    expect(
      storage.values.has(walkthroughProgressKey(declaring, 'tour', '2')),
    ).toBe(false);
  });

  it('refuses /2 progress without its pins and pins on /1', () => {
    const state = store();
    expect(() =>
      state.openProgress({
        declaringProject: declaring,
        walkthroughId: 'tour',
        revision: REVISION_A,
        stepIds: ['a', 'b', 'c'],
        format: '2',
      }),
    ).toThrow('Invalid walkthrough progress identity.');
    expect(() =>
      state.openProgress({
        declaringProject: declaring,
        walkthroughId: 'tour',
        revision: REVISION_A,
        stepIds: ['a', 'b', 'c'],
        format: '1',
        pins: PINS,
      }),
    ).toThrow('Invalid walkthrough progress identity.');
  });

  it('restores genuine /2 progress under identical pins and keeps the fallback explicit', () => {
    const storage = new MemoryStorage();
    const state = store(storage);
    const first = openFormat(state, '2');
    first.complete('a');
    first.moveTo('b');
    first.setCapture(
      scalar('customer', { kind: 'string', value: 'BOTTM' }),
    );

    const restored = openFormat(state, '2');
    expect(restored.openResult.status).toBe('restored');
    expect(restored.progress.completed).toEqual(['a']);
    expect(restored.progress.cursor).toBe('b');
    expect(restored.progress.captures).toHaveLength(1);

    storage.denyWrite = true;
    expect(restored.complete('b')).toMatchObject({
      applied: true,
      persisted: false,
      warning: BOUNDED_TAB_MEMORY_WARNING,
    });
    expect(restored.progress.completed).toEqual(['a', 'b']);
    // The same live tab realm reads the newer memory copy.
    expect(openFormat(state, '2').progress.completed).toEqual(['a', 'b']);
  });

  it('keeps /2 inside the existing /2 record bound while /1 keeps its own bound', () => {
    const state = store();
    const text = 'x'.repeat(WALKTHROUGH_STATE_MAX_TEXT_CHARS);
    const training = openFormat(state, '2');
    for (let index = 0; index < 4; index += 1) {
      const write = training.setCapture(
        scalar(`capture-${String(index)}`, { kind: 'string', value: text }),
      );
      expect(write.applied).toBe(index < 3);
      if (index === 3) expect(write).toMatchObject({ reason: 'too-large' });
    }
    expect(training.progress.captures).toHaveLength(3);

    const legacy = openFormat(state, '1');
    for (let index = 0; index < 4; index += 1) {
      expect(
        legacy.setCapture(
          scalar(`capture-${String(index)}`, { kind: 'string', value: text }),
        ).applied,
      ).toBe(true);
    }
    expect(legacy.progress.captures).toHaveLength(4);
  });
});

describe('WalkthroughStateStore restart', () => {
  it('clears only this walkthrough and resets only the named board sessions', () => {
    const storage = new MemoryStorage();
    const state = store(storage);
    state.writeActivePointer(pointer);
    open(state).complete('a');
    const other = state.openProgress({
      declaringProject: declaring,
      walkthroughId: 'other-tour',
      revision: REVISION_A,
      stepIds: ['a', 'b', 'c'],
    });
    other.complete('b');
    storage.values.set(
      JSON.stringify(['datatug-board-tutorial/1', 'scope', 'other-board']),
      '{"version":2}',
    );
    storage.values.set(
      JSON.stringify(['datatug-board-tutorial/1', 'scope', 'board-1']),
      '{"version":2}',
    );
    const reset = vi.fn();
    const result = state.restart({
      declaringProject: declaring,
      walkthroughId: 'tour',
      boardIds: ['board-1', 'board-1', 'board-2'],
      resetBoardSession: reset,
    });
    expect(result).toMatchObject({
      progressRemoved: true,
      pointerRemoved: true,
      boardIds: ['board-1', 'board-2'],
      failedBoardIds: [],
      persisted: true,
    });
    expect(reset.mock.calls).toEqual([['board-1'], ['board-2']]);
    expect(state.readActivePointer()).toEqual({ status: 'missing' });
    expect(open(state).openResult.status).toBe('fresh');
    expect(other.progress.completed).toEqual(['b']);
    expect(
      state.openProgress({
        declaringProject: declaring,
        walkthroughId: 'other-tour',
        revision: REVISION_A,
        stepIds: ['a', 'b', 'c'],
      }).progress.completed,
    ).toEqual(['b']);
    // The board namespace keeps every session the caller did not name.
    expect(
      storage.values.has(
        JSON.stringify(['datatug-board-tutorial/1', 'scope', 'other-board']),
      ),
    ).toBe(true);
    expect(
      storage.values.has(
        JSON.stringify(['datatug-board-tutorial/1', 'scope', 'board-1']),
      ),
    ).toBe(true);
  });

  it('never resurrects progress after a denied removal on restart', () => {
    const storage = new MemoryStorage();
    const state = store(storage);
    state.writeActivePointer(pointer);
    open(state).complete('a');
    storage.denyRemove = true;
    const result = state.restart({
      declaringProject: declaring,
      walkthroughId: 'tour',
      boardIds: ['board-1'],
      resetBoardSession: () => {
        throw new Error('board reset failed');
      },
    });
    expect(result).toMatchObject({
      progressRemoved: true,
      pointerRemoved: true,
      failedBoardIds: ['board-1'],
      persisted: false,
      warning: BOUNDED_TAB_MEMORY_WARNING,
    });
    expect(storage.values.has(progressKey())).toBe(true);
    expect(open(state).openResult.status).toBe('fresh');
    expect(open(state).progress.completed).toEqual([]);
    expect(state.readActivePointer()).toEqual({ status: 'missing' });
  });

  it('does not clear a pointer that belongs to another walkthrough', () => {
    const state = store();
    state.writeActivePointer({
      ...pointer,
      walkthroughId: 'other-tour',
    });
    state.restart({
      declaringProject: declaring,
      walkthroughId: 'tour',
    });
    expect(state.readActivePointer()).toMatchObject({
      status: 'found',
      pointer: { walkthroughId: 'other-tour' },
    });
  });
});

describe('WalkthroughStateStore stale handle revocation', () => {
  const otherProject: IProjectRef = {
    storeId: 'github',
    projectId: 'other-project',
    projectApi: 'cloud',
    branch: 'main',
  };

  const otherCapture = scalar('saved', {
    kind: 'string',
    value: 'old',
  });

  it('refuses every mutation from every pre-restart handle', () => {
    const storage = new MemoryStorage();
    const state = store(storage);
    const writer = open(state);
    expect(writer.complete('a')).toMatchObject({ applied: true });
    expect(writer.setCapture(otherCapture)).toMatchObject({ applied: true });
    // Opened after the writes, so both are fully current before the reset.
    const current = open(state);
    const alsoCurrent = open(state);

    const reset = state.restart({
      declaringProject: declaring,
      walkthroughId: 'tour',
    });
    expect(reset).toMatchObject({ progressRemoved: true, persisted: true });

    for (const handle of [writer, current, alsoCurrent]) {
      for (const attempt of [
        handle.complete('b'),
        handle.skip('c'),
        handle.moveTo('b'),
        handle.setCapture(otherCapture),
        handle.setCapture(scalar('fresh', { kind: 'null' })),
        handle.removeCapture('saved'),
        handle.markEventEmitted('chapter:find'),
        handle.restart(),
      ]) {
        expect(attempt).toMatchObject({
          applied: false,
          persisted: false,
          reason: 'stale',
        });
      }
      // A refused write never rewrites the handle's own snapshot either.
      expect(handle.progress).toMatchObject({
        completed: ['a'],
        cursor: 'a',
        captures: [otherCapture],
      });
    }

    const fresh = open(state);
    expect(fresh.openResult).toMatchObject({ status: 'fresh', persisted: false });
    expect(fresh.progress).toMatchObject({
      completed: [],
      skipped: [],
      captures: [],
      cursor: 'a',
    });
    expect(fresh.complete('a')).toMatchObject({
      applied: true,
      persisted: true,
    });
    expect(open(state).progress.completed).toEqual(['a']);
  });

  it('refuses stale writes after a restart whose durable removal was denied', () => {
    const storage = new MemoryStorage();
    const state = store(storage);
    const writer = open(state);
    writer.complete('a');
    const current = open(state);
    storage.denyRemove = true;

    const reset = state.restart({
      declaringProject: declaring,
      walkthroughId: 'tour',
    });
    expect(reset).toMatchObject({
      progressRemoved: true,
      persisted: false,
      warning: BOUNDED_TAB_MEMORY_WARNING,
    });
    expect(writer.complete('b')).toMatchObject({
      applied: false,
      reason: 'stale',
    });
    expect(current.setCapture(otherCapture)).toMatchObject({
      applied: false,
      reason: 'stale',
    });
    const fresh = open(state);
    expect(fresh.openResult.status).toBe('fresh');
    expect(fresh.progress.completed).toEqual([]);
    expect(fresh.complete('b')).toMatchObject({ applied: true });
  });

  it('revokes pre-migration handles so an older revision cannot roll back', () => {
    const state = store();
    const older = open(state, REVISION_A);
    older.complete('a');
    older.skip('b');
    older.setCapture(otherCapture);
    const migrated = open(state, REVISION_B, ['a', 'c']);
    expect(migrated.openResult).toMatchObject({
      status: 'migrated',
      discardedCaptures: 1,
      discardedStepIds: ['b'],
    });

    expect(older.complete('c')).toMatchObject({
      applied: false,
      reason: 'stale',
    });
    expect(older.setCapture(otherCapture)).toMatchObject({
      applied: false,
      reason: 'stale',
    });
    expect(older.restart()).toMatchObject({
      applied: false,
      reason: 'stale',
    });

    const reopened = open(state, REVISION_B, ['a', 'c']);
    expect(reopened.openResult.status).toBe('restored');
    expect(reopened.progress).toMatchObject({
      revision: REVISION_B,
      completed: ['a'],
      captures: [],
      cursor: 'c',
    });
    expect(reopened.complete('c')).toMatchObject({ applied: true });
  });

  it('does not let a sibling handle restore a capture another handle removed', () => {
    const state = store();
    const first = open(state);
    first.setCapture(otherCapture);
    const second = open(state);
    expect(second.removeCapture('saved')).toMatchObject({ applied: true });
    expect(first.setCapture(otherCapture)).toMatchObject({
      applied: false,
      reason: 'stale',
    });
    expect(open(state).progress.captures).toEqual([]);
  });

  it('does not let an older fresh handle overwrite a newer replacement', () => {
    const state = store();
    const stale = open(state);
    const winner = open(state);
    expect(winner.complete('a')).toMatchObject({ applied: true });
    expect(stale.complete('b')).toMatchObject({
      applied: false,
      reason: 'stale',
    });
    expect(open(state).progress.completed).toEqual(['a']);
  });

  it('uses logical generations rather than the wall clock for back-to-back writes', () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000);
    try {
      const state = store();
      const first = open(state);
      const second = open(state);
      expect(first.complete('a')).toMatchObject({ applied: true });
      expect(second.complete('b')).toMatchObject({
        applied: false,
        reason: 'stale',
      });
      const third = open(state);
      expect(third.moveTo('c')).toMatchObject({ applied: true });
      expect(first.moveTo('b')).toMatchObject({
        applied: false,
        reason: 'stale',
      });
    } finally {
      now.mockRestore();
    }
  });

  it('preserves another project and walkthrough through suppression exhaustion', () => {
    const storage = new MemoryStorage();
    const otherKey = walkthroughProgressKey(otherProject, 'other-tour');
    storage.values.set(
      otherKey,
      JSON.stringify({
        namespace: 'datatug-walkthrough/1',
        version: 1,
        declaringProject: otherProject,
        walkthroughId: 'other-tour',
        revision: REVISION_A,
        cursor: 'a',
        completed: ['a'],
        skipped: [],
        captures: [],
        emittedEventKeys: [],
      }),
    );
    storage.denyRemove = true;
    const state = store(storage);

    // Exhaust the default tombstone budget through denied restarts of other
    // walkthroughs in the same namespace.
    for (let index = 0; index < 256; index += 1) {
      const result = state.restart({
        declaringProject: declaring,
        walkthroughId: `tour-${String(index)}`,
      });
      expect(result.progressRemoved).toBe(true);
    }
    const refused = state.restart({
      declaringProject: declaring,
      walkthroughId: 'tour-over-budget',
    });
    expect(refused).toMatchObject({ progressRemoved: false, persisted: false });

    // The other project's record was durable but never cached; it must still
    // be restored and remain writable.
    const other = state.openProgress({
      declaringProject: otherProject,
      walkthroughId: 'other-tour',
      revision: REVISION_A,
      stepIds: ['a', 'b', 'c'],
    });
    expect(other.openResult).toMatchObject({
      status: 'restored',
      persisted: true,
    });
    expect(other.progress.completed).toEqual(['a']);
    expect(other.complete('b')).toMatchObject({
      applied: true,
      persisted: true,
    });
    expect(
      state.openProgress({
        declaringProject: otherProject,
        walkthroughId: 'other-tour',
        revision: REVISION_A,
        stepIds: ['a', 'b', 'c'],
      }).progress.completed,
    ).toEqual(['a', 'b']);

    // Two walkthroughs on the same project remain independent as well.
    const sibling = state.openProgress({
      declaringProject: declaring,
      walkthroughId: 'sibling-tour',
      revision: REVISION_A,
      stepIds: ['a', 'b', 'c'],
    });
    expect(sibling.openResult.status).toBe('fresh');
    expect(sibling.complete('c')).toMatchObject({ applied: true });
    expect(other.progress.completed).toEqual(['a', 'b']);
  });
});

describe('WalkthroughStateStore durability reporting', () => {
  it('propagates the non-persistence warning on a successful pointer read', () => {
    const memory = new WalkthroughStateStore(undefined);
    expect(memory.writeActivePointer(pointer)).toMatchObject({
      applied: true,
      persisted: false,
      warning: BOUNDED_TAB_MEMORY_WARNING,
    });
    expect(memory.readActivePointer()).toMatchObject({
      status: 'found',
      pointer,
      warning: BOUNDED_TAB_MEMORY_WARNING,
    });
  });

  it('reports actual durability for fresh, restored and no-change results', () => {
    const memory = new WalkthroughStateStore(undefined);
    const fresh = open(memory);
    expect(fresh.openResult).toMatchObject({
      status: 'fresh',
      persisted: false,
      warning: BOUNDED_TAB_MEMORY_WARNING,
    });
    expect(fresh.complete('a')).toMatchObject({
      applied: true,
      persisted: false,
      warning: BOUNDED_TAB_MEMORY_WARNING,
    });
    expect(fresh.complete('a')).toMatchObject({
      applied: false,
      persisted: false,
      reason: 'no-change',
    });

    const reopened = open(memory);
    expect(reopened.openResult).toMatchObject({
      status: 'restored',
      persisted: false,
      warning: BOUNDED_TAB_MEMORY_WARNING,
    });
    expect(reopened.moveTo('a')).toMatchObject({
      applied: false,
      persisted: false,
      reason: 'no-change',
    });
  });

  it('reports durable no-change results and recovers durability after a fallback', () => {
    const storage = new MemoryStorage();
    const state = store(storage);
    const opened = open(state);
    expect(opened.complete('a')).toMatchObject({
      applied: true,
      persisted: true,
    });
    expect(opened.complete('a')).toMatchObject({
      applied: false,
      persisted: true,
      reason: 'no-change',
    });

    storage.denyRead = true;
    const fallback = open(state);
    expect(fallback.openResult).toMatchObject({
      status: 'restored',
      persisted: false,
      warning: BOUNDED_TAB_MEMORY_WARNING,
    });
    expect(fallback.openResult.warning).toBe(BOUNDED_TAB_MEMORY_WARNING);
    expect(fallback.complete('b')).toMatchObject({
      applied: true,
      persisted: true,
    });

    storage.denyRead = false;
    const recovered = open(state);
    expect(recovered.openResult).toMatchObject({
      status: 'restored',
      persisted: true,
    });
    expect(recovered.openResult.warning).toBeUndefined();
    expect(recovered.complete('c')).toMatchObject({
      applied: true,
      persisted: true,
    });
  });
});

describe('WalkthroughStateStore arbitrary record columns', () => {
  it('round-trips own __proto__, constructor, prototype and Unicode columns through channel and capture', () => {
    const row = JSON.parse(
      '{"__proto__":{"kind":"string","value":"row-proto"},' +
        '"constructor":{"kind":"string","value":"row-constructor"},' +
        '"prototype":{"kind":"string","value":"row-prototype"},' +
        '"naïve 東京":{"kind":"string","value":"München 🙂"}}',
    ) as Record<string, WalkthroughScalar>;
    const key = JSON.parse(
      '{"__proto__":{"kind":"string","value":"key-proto"}}',
    ) as Record<string, WalkthroughScalar>;

    const channel = new WalkthroughActivityChannel();
    let observed: RecordSelectedActivity | undefined;
    channel.subscribe((activity) => {
      if (activity.signal === 'record.selected')
        observed = activity as RecordSelectedActivity;
    });
    channel.publish({
      signal: 'record.selected',
      project: declaring,
      asset: { kind: 'table', source: 'demodb', table: 'orders' },
      key,
      row,
    });
    if (!observed) throw new Error('record activity missing');

    const state = store();
    const opened = open(state);
    expect(
      opened.setCapture({
        kind: 'record',
        name: 'record',
        value: {
          identity: { kind: 'table', source: 'demodb', table: 'orders' },
          key: observed.key,
          row: observed.row,
        },
      }),
    ).toMatchObject({ applied: true, persisted: true });

    const restored = open(state);
    const capture = restored.progress.captures[0];
    if (capture?.kind !== 'record') throw new Error('record capture missing');
    expect(Object.getPrototypeOf(capture.value.row)).toBe(Object.prototype);
    expect(Object.hasOwn(capture.value.row, '__proto__')).toBe(true);
    expect(capture.value.row['__proto__']).toEqual({
      kind: 'string',
      value: 'row-proto',
    });
    expect(capture.value.row['constructor']).toEqual({
      kind: 'string',
      value: 'row-constructor',
    });
    expect(capture.value.row['prototype']).toEqual({
      kind: 'string',
      value: 'row-prototype',
    });
    expect(capture.value.row['naïve 東京']).toEqual({
      kind: 'string',
      value: 'München 🙂',
    });
    expect(capture.value.key['__proto__']).toEqual({
      kind: 'string',
      value: 'key-proto',
    });

    // Mutating a defensive nested copy cannot change the retained record.
    const view = restored.progress;
    const viewCapture = view.captures[0];
    if (viewCapture?.kind !== 'record') throw new Error('record missing');
    Object.defineProperty(viewCapture.value.row, '__proto__', {
      value: { kind: 'string', value: 'mutated' },
      enumerable: true,
      configurable: true,
      writable: true,
    });
    expect(restored.progress.captures[0]).toMatchObject({
      value: {
        row: JSON.parse('{"__proto__":{"kind":"string","value":"row-proto"}}'),
      },
    });
    expect(open(state).progress.captures[0]).toMatchObject({
      value: {
        row: JSON.parse('{"__proto__":{"kind":"string","value":"row-proto"}}'),
      },
    });
  });

  it('still rejects invalid scalars under arbitrary keys instead of coercing them', () => {
    const opened = open(store());
    expect(
      opened.setCapture({
        kind: 'record',
        name: 'record',
        value: {
          identity: { kind: 'table', source: 'demodb', table: 'orders' },
          key: {},
          row: JSON.parse(
            '{"__proto__":{"kind":"float","value":1.5},"constructor":{"kind":"number","lexeme":"01"}}',
          ) as Record<string, WalkthroughScalar>,
        },
      }),
    ).toMatchObject({ applied: false, persisted: false, reason: 'invalid' });
    expect(opened.progress.captures).toEqual([]);
  });
});

describe('WalkthroughProgressStore atomic batch', () => {
  function progressWrites(storage: MemoryStorage): number {
    return storage.writes.filter((key) => key === progressKey()).length;
  }

  it('applies several completions and typed captures as one underlying write', () => {
    const storage = new MemoryStorage();
    const state = store(storage);
    const handle = open(state, REVISION_A, ['a', 'b', 'c', 'd', 'e', 'f']);
    handle.skip('f');
    handle.moveTo('c');
    handle.markEventEmitted('chapter:find');
    handle.setCapture(scalar('keep', { kind: 'string', value: 'kept' }));
    const writesBefore = progressWrites(storage);

    const recordCapture: WalkthroughCapture = {
      kind: 'record',
      name: 'record',
      value: {
        identity: { kind: 'table', source: 'demodb', table: 'orders' },
        key: { OrderID: { kind: 'number', lexeme: '11045.50' } },
        row: {
          disabled: { kind: 'boolean', value: false },
          zero: { kind: 'number', lexeme: '0' },
          nothing: { kind: 'null' },
        },
      },
    };
    const baseline = handle.batchBaseline;
    expect(baseline.progress).toMatchObject({
      completed: [],
      skipped: ['f'],
      cursor: 'c',
      emittedEventKeys: ['chapter:find'],
    });
    expect(handle.applyBatch(baseline.token, {
      completed: ['b', 'a', 'a'],
      captures: [
        scalar('nothing', { kind: 'null' }),
        scalar('flag', { kind: 'boolean', value: false }),
        scalar('amount', { kind: 'number', lexeme: '1.50e+2' }),
        scalar('empty', { kind: 'string', value: '' }),
        recordCapture,
        {
          kind: 'incident',
          name: 'incident',
          value: { storeId: 'incidents', incidentId: 'incident-1' },
        },
      ],
    })).toMatchObject({ applied: true, persisted: true });

    // Exactly one progress write for the whole event.
    expect(progressWrites(storage)).toBe(writesBefore + 1);
    expect(handle.progress).toMatchObject({
      completed: ['a', 'b'],
      skipped: ['f'],
      cursor: 'c',
      emittedEventKeys: ['chapter:find'],
    });
    expect(handle.progress.captures.map((capture) => capture.name)).toEqual([
      'amount',
      'empty',
      'flag',
      'incident',
      'keep',
      'nothing',
      'record',
    ]);
    expect(handle.progress.captures.find((capture) => capture.name === 'keep'))
      .toEqual(scalar('keep', { kind: 'string', value: 'kept' }));
    expect(handle.progress.captures.find((capture) => capture.name === 'amount'))
      .toEqual(scalar('amount', { kind: 'number', lexeme: '1.50e+2' }));
    expect(handle.progress.captures.find((capture) => capture.name === 'flag'))
      .toEqual(scalar('flag', { kind: 'boolean', value: false }));
    expect(handle.progress.captures.find((capture) => capture.name === 'empty'))
      .toEqual(scalar('empty', { kind: 'string', value: '' }));
    expect(handle.progress.captures.find((capture) => capture.name === 'nothing'))
      .toEqual(scalar('nothing', { kind: 'null' }));

    // The caller's proposal is copied, including nested record maps.
    if (recordCapture.kind === 'record') {
      (recordCapture.value.key as Record<string, WalkthroughScalar>)['OrderID'] = {
        kind: 'string',
        value: 'changed',
      };
      (recordCapture.value.row as Record<string, WalkthroughScalar>)['zero'] = {
        kind: 'null',
      };
    }
    const reopened = open(state, REVISION_A, ['a', 'b', 'c', 'd', 'e', 'f']);
    expect(reopened.openResult.status).toBe('restored');
    expect(reopened.progress.captures).toEqual(handle.progress.captures);
    expect(reopened.progress.captures.find((capture) => capture.name === 'record'))
      .toEqual({
        kind: 'record',
        name: 'record',
        value: {
          identity: { kind: 'table', source: 'demodb', table: 'orders' },
          key: { OrderID: { kind: 'number', lexeme: '11045.50' } },
          row: {
            disabled: { kind: 'boolean', value: false },
            zero: { kind: 'number', lexeme: '0' },
            nothing: { kind: 'null' },
          },
        },
      });
  });

  it('completes previously skipped IDs without completing a skip by itself', () => {
    const state = store();
    const handle = open(state);
    handle.skip('b');
    handle.skip('c');
    expect(handle.applyBatch(handle.batchBaseline.token, {
      completed: [],
      captures: [],
    })).toMatchObject({ applied: false, reason: 'no-change' });
    expect(handle.progress).toMatchObject({
      completed: [],
      skipped: ['b', 'c'],
    });
    expect(handle.applyBatch(handle.batchBaseline.token, {
      completed: ['c'],
      captures: [],
    })).toMatchObject({ applied: true });
    expect(handle.progress).toMatchObject({
      completed: ['c'],
      skipped: ['b'],
      cursor: 'a',
    });
  });

  it('refuses unknown, invalid and conflicting proposals without changing either field', () => {
    const state = store();
    const handle = open(state);
    handle.complete('a');
    handle.setCapture(scalar('keep', { kind: 'null' }));
    const before = handle.progress;
    const token = handle.batchBaseline.token;
    const oversizedRow: Record<string, WalkthroughScalar> = {};
    for (
      let index = 0;
      index <= WALKTHROUGH_STATE_MAX_MAP_CELLS;
      index += 1
    ) {
      oversizedRow[`column-${String(index)}`] = { kind: 'null' };
    }
    const cases: readonly {
      readonly batch: WalkthroughProgressBatch;
      readonly reason: string;
    }[] = [
      {
        batch: {
          completed: ['b', 'missing'],
          captures: [scalar('fresh', { kind: 'null' })],
        },
        reason: 'unknown-step',
      },
      {
        batch: {
          completed: ['b'],
          captures: [
            scalar('fresh', { kind: 'null' }),
            {
              kind: 'checkpoint',
              name: 'later',
              value: { kind: 'null' },
            } as unknown as WalkthroughCapture,
          ],
        },
        reason: 'invalid',
      },
      {
        batch: {
          completed: ['b'],
          captures: [
            scalar('fresh', { kind: 'boolean', value: true }),
            scalar('fresh', { kind: 'boolean', value: false }),
          ],
        },
        reason: 'invalid',
      },
      {
        batch: {
          completed: ['b'],
          captures: [{
            kind: 'scalar',
            name: 'number',
            value: { kind: 'float', value: 1.5 },
          } as unknown as WalkthroughCapture],
        },
        reason: 'invalid',
      },
      {
        batch: {
          completed: ['b'],
          captures: [scalar('long', {
            kind: 'string',
            value: 'x'.repeat(WALKTHROUGH_STATE_MAX_TEXT_CHARS + 1),
          })],
        },
        reason: 'invalid',
      },
      {
        batch: {
          completed: ['b'],
          captures: [{
            kind: 'record',
            name: 'wide',
            value: {
              identity: { kind: 'query', queryId: 'orders' },
              key: oversizedRow,
              row: {},
            },
          }],
        },
        reason: 'invalid',
      },
      {
        batch: {
          completed: [42 as unknown as string],
          captures: [],
        },
        reason: 'invalid',
      },
    ];
    for (const { batch, reason } of cases) {
      expect(handle.applyBatch(token, batch)).toMatchObject({
        applied: false,
        persisted: false,
        reason,
      });
      expect(handle.progress).toEqual(before);
      expect(handle.batchBaseline.token).toBe(token);
    }
    expect(
      handle.applyBatch(
        token,
        null as unknown as WalkthroughProgressBatch,
      ),
    ).toMatchObject({ applied: false, reason: 'invalid' });

    // Identical duplicate names and duplicate IDs normalise instead of failing.
    expect(handle.applyBatch(token, {
      completed: ['b', 'b'],
      captures: [scalar('dup', { kind: 'null' }), scalar('dup', { kind: 'null' })],
    })).toMatchObject({ applied: true });
    expect(handle.progress.completed).toEqual(['a', 'b']);
    expect(handle.progress.captures.filter((capture) => capture.name === 'dup'))
      .toHaveLength(1);
  });

  it('keeps the capture-count and combined byte bounds before any write', () => {
    const storage = new MemoryStorage();
    const state = store(storage);
    const handle = open(state);
    for (let index = 0; index < WALKTHROUGH_STATE_MAX_CAPTURES; index += 1) {
      expect(
        handle.setCapture(scalar(`c${String(index)}`, { kind: 'null' })).applied,
      ).toBe(true);
    }
    const token = handle.batchBaseline.token;
    const writesBefore = progressWrites(storage);
    expect(handle.applyBatch(token, {
      completed: ['a'],
      captures: [scalar('extra', { kind: 'null' })],
    })).toMatchObject({ applied: false, persisted: false, reason: 'bound' });
    expect(handle.progress.completed).toEqual([]);
    expect(handle.progress.captures).toHaveLength(WALKTHROUGH_STATE_MAX_CAPTURES);
    expect(progressWrites(storage)).toBe(writesBefore);
    expect(handle.batchBaseline.token).toBe(token);

    // Replacing a capture that already fills one of the 32 slots still applies.
    expect(handle.applyBatch(token, {
      completed: ['a'],
      captures: [scalar('c0', { kind: 'string', value: 'replaced' })],
    })).toMatchObject({ applied: true, persisted: true });
    expect(handle.progress.completed).toEqual(['a']);
    expect(handle.progress.captures).toHaveLength(WALKTHROUGH_STATE_MAX_CAPTURES);
    expect(handle.progress.captures.find((capture) => capture.name === 'c0'))
      .toEqual(scalar('c0', { kind: 'string', value: 'replaced' }));

    const wide = open(store());
    const row: Record<string, WalkthroughScalar> = {};
    for (let index = 0; index < 8; index += 1) {
      row[`field-${String(index)}`] = {
        kind: 'string',
        value: 'x'.repeat(WALKTHROUGH_STATE_MAX_TEXT_CHARS),
      };
    }
    expect(wide.applyBatch(wide.batchBaseline.token, {
      completed: ['a'],
      captures: [{
        kind: 'record',
        name: 'huge',
        value: {
          identity: { kind: 'table', source: 'demodb', table: 'orders' },
          key: {},
          row,
        },
      }],
    })).toMatchObject({ applied: false, persisted: false, reason: 'too-large' });
    expect(wide.progress).toMatchObject({ completed: [], captures: [] });
    expect(wide.applyBatch(wide.batchBaseline.token, {
      completed: ['a'],
      captures: [],
    })).toMatchObject({ applied: true });
  });

  it('rotates the token on every applied mutation, including same-content rewrites', () => {
    const state = store();
    const handle = open(state);
    let token = handle.batchBaseline.token;
    const mutations: readonly (() => WalkthroughStateWriteResult)[] = [
      () => handle.complete('a'),
      () => handle.skip('b'),
      () => handle.moveTo('c'),
      () => handle.setCapture(scalar('one', { kind: 'null' })),
      () => handle.removeCapture('one'),
      () => handle.markEventEmitted('chapter:find'),
      () => handle.restart(),
    ];
    for (const mutate of mutations) {
      expect(mutate()).toMatchObject({ applied: true });
      const rotated = handle.batchBaseline.token;
      expect(rotated).not.toBe(token);
      expect(handle.applyBatch(token, {
        completed: ['a'],
        captures: [],
      })).toMatchObject({ applied: false, persisted: false, reason: 'stale' });
      token = rotated;
    }

    // Same-content ABA: an identical rewrite is still an applied commit.
    handle.setCapture(scalar('same', { kind: 'null' }));
    const first = handle.batchBaseline.token;
    expect(handle.setCapture(scalar('same', { kind: 'null' }))).toMatchObject({
      applied: true,
    });
    expect(handle.batchBaseline.token).not.toBe(first);
    expect(handle.applyBatch(first, {
      completed: ['a'],
      captures: [],
    })).toMatchObject({ applied: false, reason: 'stale' });
    expect(handle.applyBatch(handle.batchBaseline.token, {
      completed: ['a'],
      captures: [],
    })).toMatchObject({ applied: true });
  });

  it('refuses a foreign handle token and a token from another declaration revision', () => {
    const state = store();
    const first = open(state);
    const second = open(state);
    const firstToken = first.batchBaseline.token;
    const secondToken = second.batchBaseline.token;
    expect(firstToken).not.toBe(secondToken);
    expect(second.applyBatch(firstToken, {
      completed: ['b'],
      captures: [],
    })).toMatchObject({ applied: false, persisted: false, reason: 'stale' });
    // The foreign attempt changed nothing on either handle.
    expect(first.progress.completed).toEqual([]);
    expect(second.progress.completed).toEqual([]);
    expect(first.applyBatch(firstToken, {
      completed: ['b'],
      captures: [],
    })).toMatchObject({ applied: true });

    const beforeMigration = first.batchBaseline.token;
    const migrated = open(state, REVISION_B, ['a', 'c']);
    expect(migrated.openResult.status).toBe('migrated');
    expect(migrated.batchBaseline.token).not.toBe(beforeMigration);
    expect(migrated.applyBatch(beforeMigration, {
      completed: ['c'],
      captures: [],
    })).toMatchObject({ applied: false, reason: 'stale' });
    expect(first.applyBatch(beforeMigration, {
      completed: ['c'],
      captures: [],
    })).toMatchObject({ applied: false, reason: 'stale' });
  });

  it('refuses a token whose shared store generation advanced under a sibling write', () => {
    const state = store();
    const first = open(state);
    const second = open(state);
    const token = first.batchBaseline.token;
    expect(second.complete('b')).toMatchObject({ applied: true });
    expect(first.applyBatch(token, {
      completed: ['c'],
      captures: [scalar('lost', { kind: 'null' })],
    })).toMatchObject({ applied: false, persisted: false, reason: 'stale' });
    expect(first.progress).toMatchObject({ completed: [], captures: [] });
    expect(open(state).progress).toMatchObject({
      completed: ['b'],
      captures: [],
    });
    // A superseded handle keeps refusing even after re-reading its baseline;
    // recovery is reopening it, exactly like every other mutation.
    expect(first.applyBatch(first.batchBaseline.token, {
      completed: ['c'],
      captures: [],
    })).toMatchObject({ applied: false, reason: 'stale' });
    const reopened = open(state);
    expect(reopened.applyBatch(reopened.batchBaseline.token, {
      completed: ['c'],
      captures: [],
    })).toMatchObject({ applied: true, persisted: true });
    expect(open(state).progress).toMatchObject({ completed: ['b', 'c'] });
  });

  it('treats an identical proposal as a no-op without writing or rotating', () => {
    const storage = new MemoryStorage();
    const state = store(storage);
    const handle = open(state);
    handle.complete('a');
    handle.setCapture(scalar('saved', { kind: 'null' }));
    const token = handle.batchBaseline.token;
    const writesBefore = progressWrites(storage);
    expect(handle.applyBatch(token, {
      completed: ['a'],
      captures: [scalar('saved', { kind: 'null' })],
    })).toMatchObject({
      applied: false,
      persisted: true,
      reason: 'no-change',
    });
    expect(handle.batchBaseline.token).toBe(token);
    expect(progressWrites(storage)).toBe(writesBefore);
    // The unchanged token still authorises a real change.
    expect(handle.applyBatch(token, {
      completed: ['b'],
      captures: [scalar('saved', { kind: 'null' })],
    })).toMatchObject({ applied: true, persisted: true });
  });

  it('leaves both fields coherent when the shared store refuses the write', () => {
    const storage = new MemoryStorage();
    const state = store(storage);
    for (let index = 0; index < WALKTHROUGH_STATE_MAX_RETAINED_RECORDS; index += 1) {
      const filler = state.openProgress({
        declaringProject: declaring,
        walkthroughId: `filler-${String(index)}`,
        revision: REVISION_A,
        stepIds: ['a'],
      });
      expect(filler.complete('a')).toMatchObject({ applied: true, persisted: true });
    }
    const handle = open(state);
    const token = handle.batchBaseline.token;
    expect(handle.applyBatch(token, {
      completed: ['a'],
      captures: [scalar('blocked', { kind: 'null' })],
    })).toMatchObject({ applied: false, persisted: false, reason: 'capacity' });
    expect(handle.progress).toMatchObject({
      completed: [],
      captures: [],
      cursor: 'a',
    });
    expect(handle.batchBaseline.token).toBe(token);

    // Freeing one retained record makes the same token usable again.
    expect(state.restart({
      declaringProject: declaring,
      walkthroughId: 'filler-0',
    })).toMatchObject({ progressRemoved: true });
    expect(handle.applyBatch(token, {
      completed: ['a'],
      captures: [scalar('blocked', { kind: 'null' })],
    })).toMatchObject({ applied: true, persisted: true });
    expect(open(state).progress).toMatchObject({ completed: ['a'] });
  });

  it('applies one coherent in-memory batch with a warning and rotates the token', () => {
    const storage = new MemoryStorage();
    const state = store(storage);
    const handle = open(state);
    handle.complete('a');
    storage.denyWrite = true;
    const token = handle.batchBaseline.token;
    const ephemeral = scalar('ephemeral', { kind: 'string', value: 'kept' });
    expect(handle.applyBatch(token, {
      completed: ['b'],
      captures: [ephemeral],
    })).toMatchObject({
      applied: true,
      persisted: false,
      warning: BOUNDED_TAB_MEMORY_WARNING,
    });
    expect(handle.progress).toMatchObject({ completed: ['a', 'b'] });
    expect(handle.progress.captures).toEqual([ephemeral]);
    expect(handle.batchBaseline.token).not.toBe(token);
    expect(handle.applyBatch(token, {
      completed: ['c'],
      captures: [],
    })).toMatchObject({ applied: false, reason: 'stale' });
    // The same live realm reads the newer ephemeral record.
    expect(open(state).progress).toMatchObject({ completed: ['a', 'b'] });
    storage.denyWrite = false;
    expect(handle.applyBatch(handle.batchBaseline.token, {
      completed: ['c'],
      captures: [],
    })).toMatchObject({ applied: true, persisted: true });
    expect(open(state).progress).toMatchObject({ completed: ['a', 'b', 'c'] });
  });

  it('cannot overwrite a mutation injected during validation', () => {
    const state = store();
    const handle = open(state);
    const token = handle.batchBaseline.token;
    const reentrant = {
      kind: 'scalar',
      name: 'reentrant',
      get value() {
        expect(handle.complete('b')).toMatchObject({ applied: true });
        return { kind: 'null' };
      },
    } as unknown as WalkthroughCapture;
    expect(handle.applyBatch(token, {
      completed: ['a'],
      captures: [reentrant],
    })).toMatchObject({ applied: false, persisted: false, reason: 'stale' });
    expect(handle.progress).toMatchObject({ completed: ['b'], captures: [] });
    expect(open(state).progress).toMatchObject({ completed: ['b'] });
  });

  it('keeps the baseline snapshot defensive and its token usable', () => {
    const state = store();
    const handle = open(state);
    handle.setCapture({
      kind: 'record',
      name: 'record',
      value: {
        identity: { kind: 'table', source: 'demodb', table: 'orders' },
        key: { OrderID: { kind: 'number', lexeme: '11045' } },
        row: { CustomerID: { kind: 'string', value: 'BOTTM' } },
      },
    });
    const baseline = handle.batchBaseline;
    expect(Object.keys(baseline.progress).sort()).toEqual([
      'captures',
      'completed',
      'cursor',
      'declaringProject',
      'emittedEventKeys',
      'namespace',
      'revision',
      'skipped',
      'version',
      'walkthroughId',
    ]);
    const capture = baseline.progress.captures[0];
    if (capture?.kind !== 'record') throw new Error('record capture missing');
    (capture.value.key as Record<string, WalkthroughScalar>)['OrderID'] = {
      kind: 'string',
      value: 'changed',
    };
    (capture.value.row as Record<string, WalkthroughScalar>)['CustomerID'] = {
      kind: 'null',
    };
    (baseline.progress as unknown as { completed: string[] }).completed.push('a');
    expect(handle.progress.completed).toEqual([]);
    expect(handle.progress.captures[0]).toMatchObject({
      value: {
        key: { OrderID: { kind: 'number', lexeme: '11045' } },
        row: { CustomerID: { kind: 'string', value: 'BOTTM' } },
      },
    });
    // Mutating the defensive copy did not rotate the token or the state.
    expect(handle.applyBatch(baseline.token, {
      completed: ['a'],
      captures: [scalar('fresh', { kind: 'null' })],
    })).toMatchObject({ applied: true });
    expect(handle.progress.completed).toEqual(['a']);
  });
});
