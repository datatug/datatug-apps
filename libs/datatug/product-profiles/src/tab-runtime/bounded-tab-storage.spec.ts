import { describe, expect, it, vi } from 'vitest';
import {
  BOUNDED_TAB_MEMORY_WARNING,
  BOUNDED_TAB_METADATA_WARNING,
  BOUNDED_TAB_SUPPRESSION_WARNING,
  BoundedTabStore,
  MAX_BOUNDED_TAB_NAMESPACES,
  utf8ByteLength,
  type BoundedTabLimits,
  type TabStoragePort,
} from './bounded-tab-storage';

const NAMESPACE = 'datatug-test/1';
const INDEX_KEY = `${NAMESPACE}\u0000index`;

class MemoryStorage implements TabStoragePort {
  readonly values = new Map<string, string>();
  denyRead = false;
  denyWrite = false;
  denyRemove = false;
  readonly denyReadKeys = new Set<string>();
  readonly denyWriteKeys = new Set<string>();

  getItem(key: string): string | null {
    if (this.denyRead || this.denyReadKeys.has(key))
      throw new Error('read denied');
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    if (this.denyWrite || this.denyWriteKeys.has(key))
      throw new Error('write denied');
    this.values.set(key, value);
  }
  removeItem(key: string): void {
    if (this.denyRemove) throw new Error('remove denied');
    this.values.delete(key);
  }
}

/** A storage double that exposes the browser's bounded `length`/`key` enumeration. */
class EnumerableMemoryStorage extends MemoryStorage {
  get length(): number {
    return this.values.size;
  }
  key(index: number): string | null {
    return [...this.values.keys()][index] ?? null;
  }
}

function store(
  storage: TabStoragePort | undefined,
  limits: Partial<BoundedTabLimits> = {},
  namespace = NAMESPACE,
): BoundedTabStore {
  return new BoundedTabStore(storage, { namespace, limits });
}

interface PersistedIndex {
  version?: number;
  entries?: [string, number][];
}

/** Reads the durable namespace index, failing when a realm forgot to persist it. */
function readIndex(storage: MemoryStorage): PersistedIndex {
  const raw = storage.values.get(INDEX_KEY);
  if (raw === undefined) throw new Error('namespace index is missing');
  return JSON.parse(raw) as PersistedIndex;
}

function copiedPort(source: MemoryStorage): MemoryStorage {
  const target = new MemoryStorage();
  for (const [key, value] of source.values) target.values.set(key, value);
  return target;
}

describe('utf8ByteLength', () => {
  it('counts ASCII, two-, three- and four-byte code points', () => {
    expect(utf8ByteLength('')).toBe(0);
    expect(utf8ByteLength('abc')).toBe(3);
    expect(utf8ByteLength('é')).toBe(2);
    expect(utf8ByteLength('東京')).toBe(6);
    expect(utf8ByteLength('🙂')).toBe(4);
  });

  it('counts a lone surrogate as the three-byte replacement TextEncoder writes', () => {
    expect(utf8ByteLength('\ud800')).toBe(3);
    expect(utf8ByteLength('\udc00')).toBe(3);
  });
});

describe('BoundedTabStore', () => {
  it('round-trips a value and keeps ports and namespaces independent', () => {
    const first = new MemoryStorage();
    const second = new MemoryStorage();
    expect(store(first).write('key', 'one')).toMatchObject({
      applied: true,
      persisted: true,
      evicted: [],
    });
    expect(store(first).read('key')).toEqual({ found: true, value: 'one' });
    expect(store(second).read('key')).toEqual({ found: false });
    expect(store(first, {}, 'datatug-other/1').read('other-key')).toEqual({
      found: false,
    });
    expect(store(first, {}, 'datatug-other/1').write('other-key', 'other')).toMatchObject({
      applied: true,
      persisted: true,
    });
    expect(store(first).read('key')).toEqual({ found: true, value: 'one' });
    expect(store(first, {}, 'datatug-other/1').read('other-key')).toEqual({
      found: true,
      value: 'other',
    });
  });

  it('refuses an oversized value without writing or truncating it', () => {
    const storage = new MemoryStorage();
    const bounded = store(storage, { maxValueBytes: 4 });
    expect(bounded.write('key', '12345')).toEqual({
      applied: false,
      persisted: false,
      reason: 'value-too-large',
      evicted: [],
    });
    expect(storage.values.has('key')).toBe(false);
    expect(bounded.read('key')).toEqual({ found: false });
  });

  it('does not load an oversized durable value into memory', () => {
    const storage = new MemoryStorage();
    storage.values.set('key', '123456789');
    const bounded = store(storage, { maxValueBytes: 4 });
    expect(bounded.read('key')).toEqual({ found: false, oversized: true });
    expect(bounded.read('key')).toEqual({ found: false, oversized: true });
  });

  it('keeps a newer value in memory when a quota write is denied', () => {
    const storage = new MemoryStorage();
    const firstRealm = store(storage, { maxValueBytes: 16 });
    expect(firstRealm.write('key', 'old')).toMatchObject({ persisted: true });
    storage.denyWrite = true;
    expect(firstRealm.write('key', 'new')).toMatchObject({
      applied: true,
      persisted: false,
      warning: BOUNDED_TAB_MEMORY_WARNING,
    });
    expect(storage.values.get('key')).toBe('old');
    expect(firstRealm.read('key')).toMatchObject({
      found: true,
      value: 'new',
      warning: BOUNDED_TAB_MEMORY_WARNING,
    });
    // The same tab realm shares the newer memory value.
    expect(store(storage, { maxValueBytes: 16 }).read('key')).toMatchObject({
      found: true,
      value: 'new',
    });
    // Another namespace still sees only its own state.
    expect(store(storage, {}, 'datatug-other/1').read('other-key')).toEqual({
      found: false,
    });
  });

  it('falls back to memory when reads are denied, and still accepts later writes there', () => {
    const storage = new MemoryStorage();
    storage.values.set('key', 'durable');
    storage.denyRead = true;
    const bounded = store(storage);
    expect(bounded.read('key')).toEqual({
      found: false,
      warning: BOUNDED_TAB_MEMORY_WARNING,
    });
    // The metadata could not be read either, so durable admission stops while
    // the newer value remains available in memory.
    expect(bounded.write('key', 'memory')).toMatchObject({
      applied: true,
      persisted: false,
      warning: BOUNDED_TAB_METADATA_WARNING,
    });
    expect(bounded.read('key')).toEqual({
      found: true,
      value: 'memory',
      warning: BOUNDED_TAB_MEMORY_WARNING,
    });
    expect(storage.values.get('key')).toBe('durable');
  });

  it('never resurrects a value after a denied removal, even for another store instance', () => {
    const storage = new MemoryStorage();
    expect(store(storage).write('key', 'secret')).toMatchObject({
      persisted: true,
    });
    storage.denyRemove = true;
    const bounded = store(storage);
    expect(bounded.remove('key')).toMatchObject({
      removed: true,
      persisted: false,
      warning: BOUNDED_TAB_MEMORY_WARNING,
    });
    expect(storage.values.get('key')).toBe('secret');
    expect(bounded.read('key')).toEqual({ found: false });
    // Same port and namespace share the tombstone.
    expect(store(storage).read('key')).toEqual({ found: false });
    // A different namespace has no tombstone and is untouched.
    expect(store(storage, {}, 'datatug-other/1').read('key')).toEqual({
      found: true,
      value: 'secret',
    });
  });

  it('refuses a denied removal at the tombstone bound without touching unrelated records', () => {
    const storage = new MemoryStorage();
    storage.denyRemove = true;
    const bounded = store(storage, { maxTombstones: 1 });
    bounded.write('first', 'one');
    bounded.write('second', 'two');
    bounded.write('keep', 'safe');
    bounded.remove('first');
    expect(bounded.metadataTrusted).toBe(true);
    expect(bounded.remove('second')).toMatchObject({
      removed: false,
      persisted: false,
      reason: 'suppression-budget',
      warning: BOUNDED_TAB_SUPPRESSION_WARNING,
    });
    expect(storage.values.get('first')).toBe('one');
    expect(storage.values.get('second')).toBe('two');
    expect(bounded.read('second')).toEqual({ found: true, value: 'two' });
    // Another record's already-loaded value is retained, not cleared by the
    // refused removal.
    expect(bounded.read('keep')).toMatchObject({
      found: true,
      value: 'safe',
    });
    // The first removal is still suppressed by its tombstone.
    expect(bounded.read('first')).toEqual({ found: false });
    bounded.write('third', 'three');
    expect(bounded.read('third')).toMatchObject({
      found: true,
      value: 'three',
    });
    expect(storage.values.get('third')).toBe('three');
    // The unrelated namespace still trusts its durable value.
    expect(store(storage, {}, 'datatug-other/1').read('first')).toEqual({
      found: true,
      value: 'one',
    });
  });

  it('refuses a new record past maxEntries but still updates an existing one', () => {
    const storage = new MemoryStorage();
    const bounded = store(storage, { maxEntries: 2, maxTotalBytes: 1_000 });
    expect(bounded.write('one', 'a')).toMatchObject({ applied: true });
    expect(bounded.write('two', 'b')).toMatchObject({ applied: true });
    expect(bounded.write('three', 'c')).toEqual({
      applied: false,
      persisted: false,
      reason: 'capacity',
      evicted: [],
    });
    expect(storage.values.has('three')).toBe(false);
    expect(bounded.write('one', 'aa')).toMatchObject({
      applied: true,
      persisted: true,
    });
    expect(bounded.read('one')).toEqual({ found: true, value: 'aa' });
    // The record bound is per namespace.
    expect(
      store(storage, { maxEntries: 2 }, 'datatug-other/1').write('three', 'c'),
    ).toMatchObject({ applied: true, persisted: true });
  });

  it('refuses a write past maxTotalBytes and keeps the previous value', () => {
    const storage = new MemoryStorage();
    const bounded = store(storage, { maxEntries: 4, maxTotalBytes: 10 });
    expect(bounded.write('one', '12345')).toMatchObject({ applied: true });
    expect(bounded.write('two', '67890')).toMatchObject({ applied: true });
    expect(bounded.write('three', 'x')).toEqual({
      applied: false,
      persisted: false,
      reason: 'capacity',
      evicted: [],
    });
    expect(bounded.write('one', '123456')).toMatchObject({
      applied: false,
      reason: 'capacity',
    });
    expect(bounded.write('one', '12345')).toMatchObject({
      applied: true,
      persisted: true,
    });
    expect(bounded.read('one')).toEqual({ found: true, value: '12345' });
  });

  it('refuses metadata past its own budget instead of dropping records', () => {
    const storage = new MemoryStorage();
    const bounded = store(storage, { maxMetadataBytes: 16 });
    expect(bounded.write('a-very-long-key', 'x')).toEqual({
      applied: false,
      persisted: false,
      reason: 'metadata-budget',
      evicted: [],
    });
    expect(storage.values.has('a-very-long-key')).toBe(false);
  });

  it('stops durable admission when the durable index is unreadable but keeps values readable', () => {
    const firstStorage = new MemoryStorage();
    expect(store(firstStorage).write('key', 'old')).toMatchObject({
      persisted: true,
    });
    // Simulate a later realm: a fresh port holds the same bytes but no cached
    // index, with corrupt metadata.
    const reloaded = new MemoryStorage();
    for (const [key, value] of firstStorage.values) {
      reloaded.values.set(key, value);
    }
    reloaded.values.set(`${NAMESPACE}\u0000index`, '{not json');
    const bounded = store(reloaded);
    expect(bounded.write('key', 'new')).toEqual({
      applied: true,
      persisted: false,
      reason: 'metadata-untrusted',
      evicted: [],
      warning: BOUNDED_TAB_METADATA_WARNING,
    });
    expect(bounded.metadataTrusted).toBe(false);
    expect(bounded.read('key')).toEqual({
      found: true,
      value: 'new',
      warning: BOUNDED_TAB_MEMORY_WARNING,
    });
    expect(reloaded.values.get('key')).toBe('old');
  });

  it('takes a durable value written by another writer as the current clean value', () => {
    const storage = new MemoryStorage();
    const bounded = store(storage);
    bounded.write('key', 'first');
    storage.values.set('key', 'external');
    expect(bounded.read('key')).toEqual({ found: true, value: 'external' });
    storage.values.delete('key');
    expect(bounded.read('key')).toEqual({ found: false });
  });

  it('keeps reading clean durable values without exceeding the memory record bound', () => {
    const storage = new MemoryStorage();
    storage.values.set('first', 'one');
    storage.values.set('second', 'two');
    const bounded = store(storage, { maxEntries: 1, maxTotalBytes: 100 });
    expect(bounded.read('first')).toEqual({ found: true, value: 'one' });
    expect(bounded.read('second')).toEqual({ found: true, value: 'two' });
    expect(bounded.read('first')).toEqual({ found: true, value: 'one' });
  });

  it('works in memory when no port is available', () => {
    const bounded = store(undefined);
    expect(bounded.metadataTrusted).toBe(true);
    expect(bounded.write('key', 'value')).toMatchObject({
      applied: true,
      persisted: false,
      warning: BOUNDED_TAB_MEMORY_WARNING,
    });
    expect(bounded.read('key')).toMatchObject({
      found: true,
      value: 'value',
      warning: BOUNDED_TAB_MEMORY_WARNING,
    });
    expect(bounded.remove('key')).toMatchObject({
      removed: true,
      persisted: false,
      warning: BOUNDED_TAB_MEMORY_WARNING,
    });
    expect(bounded.read('key')).toMatchObject({
      found: false,
      warning: BOUNDED_TAB_MEMORY_WARNING,
    });
  });

  it('rejects an empty or overlong key', () => {
    const bounded = store(new MemoryStorage(), { maxKeyChars: 4 });
    expect(bounded.write('', 'x')).toMatchObject({
      applied: false,
      reason: 'invalid-key',
    });
    expect(bounded.write('12345', 'x')).toMatchObject({
      applied: false,
      reason: 'invalid-key',
    });
    expect(bounded.read('12345')).toEqual({ found: false });
    expect(bounded.remove('12345')).toMatchObject({
      removed: false,
      persisted: false,
    });
  });
});

describe('BoundedTabStore failure domains', () => {
  it('preserves an unrelated durable record through denied removal and suppression exhaustion', () => {
    const storage = new MemoryStorage();
    storage.values.set('project-b', 'saved-b');
    storage.values.set('project-b-2', 'saved-b-2');
    storage.values.set('project-a-2', 'saved-a-2');
    storage.denyRemove = true;
    const bounded = store(storage, { maxTombstones: 1 });

    expect(bounded.remove('project-a-1')).toMatchObject({
      removed: true,
      persisted: false,
    });
    // Suppression capacity is exhausted. The removal is refused before the
    // record is window-dressed as gone; unrelated owners stay intact.
    expect(bounded.remove('project-a-2')).toMatchObject({
      removed: false,
      persisted: false,
      reason: 'suppression-budget',
    });
    expect(bounded.read('project-b')).toEqual({
      found: true,
      value: 'saved-b',
    });
    expect(bounded.read('project-b-2')).toEqual({
      found: true,
      value: 'saved-b-2',
    });
    // The refused removal left the target readable instead of pretending it
    // vanished while its durable copy was still trusted.
    expect(bounded.read('project-a-2')).toEqual({
      found: true,
      value: 'saved-a-2',
    });

    expect(bounded.write('project-b', 'new-b')).toMatchObject({
      applied: true,
      persisted: true,
    });
    // A different realm (same tab storage) reads the untouched record and the
    // freshly persisted one; neither was hidden by A's denied removal.
    const reopened = store(storage, { maxTombstones: 1 });
    expect(reopened.read('project-b')).toEqual({
      found: true,
      value: 'new-b',
    });
    expect(reopened.read('project-b-2')).toEqual({
      found: true,
      value: 'saved-b-2',
    });
  });

  it('preserves other owners through a denied read and denied write', () => {
    const storage = new MemoryStorage();
    storage.values.set('project-a', 'saved-a');
    storage.values.set('project-b', 'saved-b');
    const bounded = store(storage);

    storage.denyReadKeys.add('project-a');
    expect(bounded.read('project-a')).toMatchObject({
      found: false,
      warning: BOUNDED_TAB_MEMORY_WARNING,
    });
    expect(bounded.read('project-b')).toEqual({
      found: true,
      value: 'saved-b',
    });

    storage.denyWrite = true;
    expect(bounded.write('project-a', 'memory-a')).toMatchObject({
      applied: true,
      persisted: false,
      warning: BOUNDED_TAB_MEMORY_WARNING,
    });
    expect(bounded.read('project-b')).toEqual({
      found: true,
      value: 'saved-b',
    });
    storage.denyWrite = false;
    expect(bounded.write('project-b-2', 'new-b-2')).toMatchObject({
      applied: true,
      persisted: true,
    });
    expect(storage.values.get('project-b')).toBe('saved-b');
  });

  it('keeps an uncached durable record visible when the memory budget is full', () => {
    const storage = new MemoryStorage();
    storage.values.set('project-b', 'saved-b');
    const bounded = store(storage, { maxEntries: 1, maxTotalBytes: 100 });
    storage.denyWrite = true;
    expect(bounded.write('dirty', 'kept-only-in-memory')).toMatchObject({
      applied: true,
    });
    // No clean cell can be evicted for project-b, but the durable value still
    // exists and must be reported rather than silently looking fresh.
    expect(bounded.read('project-b')).toEqual({
      found: true,
      value: 'saved-b',
    });
  });
});

describe('BoundedTabStore restored metadata bounds', () => {
  const restoredCases: readonly {
    readonly name: string;
    readonly limits: Partial<BoundedTabLimits>;
    readonly index: unknown;
  }[] = [
    {
      name: 'entry count over maxEntries',
      limits: { maxEntries: 1 },
      index: {
        version: 1,
        entries: [
          ['a', 1],
          ['b', 1],
          ['c', 1],
        ],
      },
    },
    {
      name: 'aggregate bytes over maxTotalBytes',
      limits: { maxEntries: 4, maxTotalBytes: 10 },
      index: {
        version: 1,
        entries: [
          ['a', 6],
          ['b', 6],
        ],
      },
    },
    {
      name: 'an overlong index key',
      limits: { maxEntries: 4, maxKeyChars: 10 },
      index: { version: 1, entries: [['12345678901', 1]] },
    },
    {
      name: 'a duplicate index key',
      limits: { maxEntries: 4 },
      index: {
        version: 1,
        entries: [
          ['a', 1],
          ['a', 2],
        ],
      },
    },
    {
      name: 'an oversized metadata record',
      limits: { maxMetadataBytes: 16 },
      index: { version: 1, entries: [['a-very-long-key', 1]] },
    },
    {
      name: 'an unknown metadata field',
      limits: { maxEntries: 4 },
      index: { version: 1, entries: [['a', 1]], extra: true },
    },
  ];

  for (const testCase of restoredCases) {
    it(`does not trust restored metadata with ${testCase.name}`, () => {
      const storage = new MemoryStorage();
      storage.values.set('project-b', 'saved-b');
      const restored = JSON.stringify(testCase.index);
      storage.values.set(INDEX_KEY, restored);
      const bounded = store(storage, testCase.limits);

      // Admission is refused before applying: the new value is kept in memory
      // so the older durable copy cannot win in this realm, but the unsafe
      // index is neither trusted nor rewritten.
      expect(bounded.write('a', 'xx')).toMatchObject({
        applied: true,
        persisted: false,
      });
      expect(storage.values.get(INDEX_KEY)).toBe(restored);
      // The unrelated durable owner was never loaded into the cache and must
      // still be readable even though durable admission stopped.
      expect(bounded.read('project-b')).toEqual({
        found: true,
        value: 'saved-b',
      });
      // A fresh realm (new port, same durable bytes) still reaches the
      // untouched durable value through a bounded extraction.
      const reloaded = new MemoryStorage();
      for (const [key, value] of storage.values) {
        reloaded.values.set(key, value);
      }
      expect(store(reloaded, testCase.limits).read('project-b')).toEqual({
        found: true,
        value: 'saved-b',
      });
    });
  }

  it('keeps an unrelated owner writable in memory when metadata is untrusted', () => {
    const storage = new MemoryStorage();
    storage.values.set('project-b', 'saved-b');
    storage.values.set(
      INDEX_KEY,
      JSON.stringify({
        version: 1,
        entries: Array.from({ length: 65 }, (_, index) => [
          `key-${String(index)}`,
          1,
        ]),
      }),
    );
    const bounded = store(storage);
    expect(bounded.write('project-a', 'xx')).toMatchObject({
      applied: true,
      persisted: false,
    });
    expect(bounded.read('project-b')).toEqual({
      found: true,
      value: 'saved-b',
    });
    expect(bounded.write('project-b', 'new-b')).toMatchObject({
      applied: true,
      persisted: false,
    });
    expect(bounded.read('project-b')).toEqual({
      found: true,
      value: 'new-b',
      warning: BOUNDED_TAB_MEMORY_WARNING,
    });
    // The durable copy is untouched, so another realm is not corrupted by the
    // untrusted-metadata writes.
    const reloaded = new MemoryStorage();
    for (const [key, value] of storage.values) {
      reloaded.values.set(key, value);
    }
    expect(store(reloaded).read('project-b')).toEqual({
      found: true,
      value: 'saved-b',
    });
  });

  it('accepts restored metadata exactly at the configured bounds', () => {
    const storage = new MemoryStorage();
    storage.values.set(
      INDEX_KEY,
      JSON.stringify({
        version: 1,
        entries: [
          ['a', 3],
          ['b', 3],
        ],
      }),
    );
    storage.values.set('a', 'one');
    storage.values.set('b', 'two');
    const bounded = store(storage, {
      maxEntries: 2,
      maxTotalBytes: 6,
      maxValueBytes: 3,
    });
    expect(bounded.metadataTrusted).toBe(true);
    expect(bounded.write('a', 'xxx')).toMatchObject({
      applied: true,
      persisted: true,
    });
    expect(bounded.read('b')).toEqual({ found: true, value: 'two' });
  });

  it('undoes a durable value whose namespace index cannot be recorded', () => {
    const storage = new MemoryStorage();
    const bounded = store(storage);
    storage.denyWriteKeys.add(INDEX_KEY);
    expect(bounded.write('key', 'value')).toMatchObject({
      applied: true,
      persisted: false,
      warning: BOUNDED_TAB_METADATA_WARNING,
    });
    // The unrecorded durable entry was rolled back, so a later realm cannot
    // admit more records than the recorded bound.
    expect(storage.values.has('key')).toBe(false);
    expect(bounded.metadataTrusted).toBe(false);
    expect(bounded.read('key')).toEqual({
      found: true,
      value: 'value',
      warning: BOUNDED_TAB_MEMORY_WARNING,
    });
    storage.denyWriteKeys.clear();
    // Durable admission stays closed in this realm after the metadata failure.
    expect(bounded.write('other', 'x')).toMatchObject({
      applied: true,
      persisted: false,
      reason: 'metadata-untrusted',
    });
  });

  it('ignores undefined runtime overrides instead of weakening a limit', () => {
    const bounded = store(new MemoryStorage(), {
      maxEntries: undefined as unknown as number,
      maxGenerations: undefined as unknown as number,
    });
    expect(bounded.limits.maxEntries).toBe(64);
    expect(bounded.limits.maxGenerations).toBe(256);
  });

  it('bounds the generation ledger and refuses an evicted writer conservatively', () => {
    const storage = new MemoryStorage();
    const bounded = store(storage, { maxGenerations: 1 });
    const firstGeneration = bounded.acquireGeneration('first');
    const secondGeneration = bounded.acquireGeneration('second');
    expect(firstGeneration).not.toBe(secondGeneration);
    // The first key's generation entry was evicted; its writer is refused
    // rather than silently accepted.
    expect(
      bounded.writeIfGeneration('first', 'one', firstGeneration),
    ).toMatchObject({ applied: false, reason: 'stale' });
    expect(
      bounded.writeIfGeneration('second', 'two', secondGeneration),
    ).toMatchObject({ applied: true, generation: expect.any(Number) });
    expect(bounded.read('first')).toEqual({ found: false });
  });

  it('advances a tracked generation on every plain write', () => {
    const storage = new MemoryStorage();
    const bounded = store(storage);
    const generation = bounded.acquireGeneration('key');
    expect(bounded.write('key', 'one')).toMatchObject({ applied: true });
    expect(
      bounded.writeIfGeneration('key', 'two', generation),
    ).toMatchObject({ applied: false, reason: 'stale' });
    const current = bounded.acquireGeneration('key');
    expect(
      bounded.writeIfGeneration('key', 'two', current),
    ).toMatchObject({ applied: true });
  });

  it('keeps caller limits authoritative for instances sharing one namespace', () => {
    const storage = new MemoryStorage();
    const bounded = store(storage, { maxEntries: 2, maxTotalBytes: 1_000 });
    expect(bounded.write('one', 'a')).toMatchObject({ applied: true });
    // A differently configured instance must not silently widen the bound the
    // first owner admitted for this shared realm.
    expect(() => store(storage, { maxEntries: 3, maxTotalBytes: 1_000 })).toThrow(
      /limits/,
    );
  });

  it('discovers and migrates a bounded legacy record that predates the index', () => {
    const storage = new EnumerableMemoryStorage();
    const legacyKey = JSON.stringify([NAMESPACE, 'legacy-record']);
    const newKey = JSON.stringify([NAMESPACE, 'new-record']);
    storage.values.set(legacyKey, 'legacy');
    const bounded = store(storage);

    expect(bounded.read(legacyKey)).toEqual({
      found: true,
      value: 'legacy',
    });
    expect(bounded.write(newKey, 'new')).toMatchObject({
      applied: true,
      persisted: true,
    });
    const index = JSON.parse(storage.values.get(INDEX_KEY) ?? '{}') as {
      entries?: [string, number][];
    };
    expect((index.entries ?? []).map(([key]) => key).sort()).toEqual(
      [legacyKey, newKey].sort(),
    );
    expect(storage.values.get(legacyKey)).toBe('legacy');
  });

  it('refuses legacy discovery that is already over the configured bound', () => {
    const storage = new EnumerableMemoryStorage();
    const first = JSON.stringify([NAMESPACE, 'one']);
    const second = JSON.stringify([NAMESPACE, 'two']);
    storage.values.set(first, '1111');
    storage.values.set(second, '2222');
    const bounded = store(storage, { maxEntries: 1, maxTotalBytes: 100 });

    expect(bounded.write('new', 'value')).toMatchObject({
      applied: true,
      persisted: false,
    });
    expect(bounded.read(first)).toEqual({ found: true, value: '1111' });
    expect(bounded.read(second)).toEqual({ found: true, value: '2222' });
  });
});

describe('BoundedTabStore durable removal accounting', () => {
  it('retains unrelated durable accounting when a fresh instance removes a record', () => {
    const storage = new MemoryStorage();
    storage.values.set('a', 'a');
    storage.values.set('b', 'b');
    storage.values.set(
      INDEX_KEY,
      JSON.stringify({
        version: 1,
        entries: [
          ['a', 1],
          ['b', 1],
        ],
      }),
    );

    // A new realm has no cached index: removal must load and keep the durable
    // accounting of records it did not touch.
    const bounded = store(storage, { maxEntries: 2, maxTotalBytes: 100 });
    expect(bounded.remove('a')).toEqual({ removed: true, persisted: true });
    expect(readIndex(storage).entries).toEqual([['b', 1]]);
    expect(storage.values.get('b')).toBe('b');

    expect(bounded.write('c', 'c')).toMatchObject({
      applied: true,
      persisted: true,
    });
    expect(bounded.write('d', 'd')).toEqual({
      applied: false,
      persisted: false,
      reason: 'capacity',
      evicted: [],
    });
    expect(storage.values.has('d')).toBe(false);
    expect(
      readIndex(storage)
        .entries?.map(([key]) => key)
        .sort(),
    ).toEqual(['b', 'c']);

    // A second independent realm over the same bytes sees the same accounting
    // instead of a reset namespace.
    const reopened = store(copiedPort(storage), {
      maxEntries: 2,
      maxTotalBytes: 100,
    });
    expect(reopened.read('b')).toEqual({ found: true, value: 'b' });
    expect(reopened.read('c')).toEqual({ found: true, value: 'c' });
    expect(reopened.write('e', 'e')).toEqual({
      applied: false,
      persisted: false,
      reason: 'capacity',
      evicted: [],
    });
  });

  it('discovers bounded legacy records before a fresh removal persists its index', () => {
    const storage = new EnumerableMemoryStorage();
    const first = JSON.stringify([NAMESPACE, 'a']);
    const second = JSON.stringify([NAMESPACE, 'b']);
    storage.values.set(first, 'a');
    storage.values.set(second, 'b');

    const bounded = store(storage, { maxEntries: 2, maxTotalBytes: 100 });
    expect(bounded.remove(first)).toMatchObject({
      removed: true,
      persisted: true,
    });
    expect(readIndex(storage).entries).toEqual([[second, 1]]);
    expect(storage.values.get(second)).toBe('b');

    expect(bounded.write('c', 'c')).toMatchObject({
      applied: true,
      persisted: true,
    });
    expect(bounded.write('d', 'd')).toEqual({
      applied: false,
      persisted: false,
      reason: 'capacity',
      evicted: [],
    });
    expect(storage.values.has('d')).toBe(false);
  });

  it('does not overwrite untrusted metadata when a fresh instance removes a record', () => {
    const storage = new MemoryStorage();
    storage.values.set('a', 'a');
    storage.values.set('b', 'b');
    storage.values.set(INDEX_KEY, '{not json');

    const bounded = store(storage, { maxEntries: 2, maxTotalBytes: 100 });
    expect(bounded.remove('a')).toEqual({
      removed: true,
      persisted: true,
      warning: BOUNDED_TAB_METADATA_WARNING,
    });
    // The unknown accounting is preserved rather than replaced by an empty
    // index, and the unrelated durable value is neither cleared nor hidden.
    expect(storage.values.get(INDEX_KEY)).toBe('{not json');
    expect(storage.values.get('b')).toBe('b');
    expect(bounded.read('b')).toEqual({ found: true, value: 'b' });
    // Durable admission stays explicitly refused in this realm.
    expect(bounded.write('c', 'c')).toEqual({
      applied: true,
      persisted: false,
      reason: 'metadata-untrusted',
      evicted: [],
      warning: BOUNDED_TAB_METADATA_WARNING,
    });
    expect(storage.values.has('c')).toBe(false);
  });

  it('keeps an untrusted removal readable through a bounded fresh discovery', () => {
    const storage = new EnumerableMemoryStorage();
    storage.values.set(JSON.stringify([NAMESPACE, 'a']), 'a');
    storage.values.set(JSON.stringify([NAMESPACE, 'b']), 'b');
    const restored = JSON.stringify({
      version: 1,
      entries: Array.from({ length: 65 }, (_, index) => [
        `key-${String(index)}`,
        1,
      ]),
    });
    storage.values.set(INDEX_KEY, restored);

    const bounded = store(storage, { maxEntries: 2, maxTotalBytes: 100 });
    expect(bounded.remove(JSON.stringify([NAMESPACE, 'a']))).toMatchObject({
      removed: true,
      warning: BOUNDED_TAB_METADATA_WARNING,
    });
    // The over-bound metadata was not replaced by an empty index.
    expect(storage.values.get(INDEX_KEY)).toBe(restored);
    expect(readIndex(storage).entries).toHaveLength(65);
    // Reads stay selective: the unrelated owner is still visible.
    expect(bounded.read(JSON.stringify([NAMESPACE, 'b']))).toEqual({
      found: true,
      value: 'b',
    });
  });
});

describe('BoundedTabStore generation revocation on removal', () => {
  it('revokes an acquired generation when a repeated suppressed removal reports success', () => {
    const storage = new MemoryStorage();
    storage.values.set('key', 'secret');
    storage.denyRemove = true;
    const bounded = store(storage);
    expect(bounded.remove('key')).toMatchObject({
      removed: true,
      persisted: false,
    });

    const stale = bounded.acquireGeneration('key');
    // The value is already suppressed; repeating the successful removal must
    // still revoke a handle acquired between the two attempts.
    expect(bounded.remove('key')).toMatchObject({
      removed: true,
      persisted: false,
    });
    expect(bounded.writeIfGeneration('key', 'resurrected', stale)).toEqual({
      applied: false,
      persisted: false,
      reason: 'stale',
      evicted: [],
    });
    expect(storage.values.get('key')).toBe('secret');
    expect(bounded.read('key')).toEqual({ found: false });

    // A fresh acquisition after the removal is a genuinely new writer.
    const current = bounded.acquireGeneration('key');
    expect(current).not.toBe(stale);
    expect(
      bounded.writeIfGeneration('key', 'replacement', current),
    ).toMatchObject({ applied: true, persisted: true });
    expect(bounded.read('key')).toEqual({ found: true, value: 'replacement' });
  });

  it('revokes a sibling instance generation on a repeated suppressed removal', () => {
    const storage = new MemoryStorage();
    storage.values.set('key', 'secret');
    storage.denyRemove = true;
    const owner = store(storage);
    const sibling = store(storage);
    owner.remove('key');

    const stale = sibling.acquireGeneration('key');
    expect(owner.remove('key')).toMatchObject({ removed: true });
    expect(
      sibling.writeIfGeneration('key', 'resurrected', stale),
    ).toMatchObject({ applied: false, reason: 'stale' });
    expect(storage.values.get('key')).toBe('secret');
    expect(sibling.read('key')).toEqual({ found: false });
  });

  it('revokes generations for already-absent and suppressed keys', () => {
    const storage = new MemoryStorage();
    storage.denyRemove = true;
    const bounded = store(storage);
    expect(bounded.remove('absent')).toMatchObject({ removed: true });

    const stale = bounded.acquireGeneration('absent');
    expect(bounded.remove('absent')).toMatchObject({ removed: true });
    expect(bounded.writeIfGeneration('absent', 'x', stale)).toMatchObject({
      applied: false,
      reason: 'stale',
    });
    expect(storage.values.has('absent')).toBe(false);
    expect(bounded.read('absent')).toEqual({ found: false });
  });

  it('keeps a refused removal explicit without revoking or forgetting suppression', () => {
    const storage = new MemoryStorage();
    storage.values.set('first', 'one');
    storage.values.set('second', 'two');
    storage.denyRemove = true;
    const bounded = store(storage, { maxTombstones: 1 });
    expect(bounded.remove('first')).toMatchObject({
      removed: true,
      persisted: false,
    });

    const usable = bounded.acquireGeneration('second');
    expect(bounded.remove('second')).toMatchObject({
      removed: false,
      persisted: false,
      reason: 'suppression-budget',
      warning: BOUNDED_TAB_SUPPRESSION_WARNING,
    });
    // The refused removal changed nothing: the durable value and its live
    // generation stay usable, and the earlier suppression is still in force.
    expect(bounded.read('second')).toEqual({ found: true, value: 'two' });
    expect(
      bounded.writeIfGeneration('second', 'two-b', usable),
    ).toMatchObject({ applied: true, persisted: true });
    expect(bounded.read('first')).toEqual({ found: false });
    expect(storage.values.get('first')).toBe('one');
  });

  it('keeps generation eviction conservative around removal revocation', () => {
    const storage = new MemoryStorage();
    storage.values.set('key', 'secret');
    storage.denyRemove = true;
    const bounded = store(storage, { maxGenerations: 1 });
    expect(bounded.remove('key')).toMatchObject({ removed: true });
    const stale = bounded.acquireGeneration('key');
    expect(bounded.remove('key')).toMatchObject({ removed: true });

    // Acquiring another key evicts the revoked entry; the old handle is still
    // refused rather than accepted.
    bounded.acquireGeneration('other');
    expect(bounded.writeIfGeneration('key', 'resurrected', stale)).toMatchObject(
      { applied: false, reason: 'stale' },
    );
    expect(storage.values.get('key')).toBe('secret');
  });
});

describe('BoundedTabStore limit validation', () => {
  const limitFields = [
    'maxValueBytes',
    'maxEntries',
    'maxTotalBytes',
    'maxTombstones',
    'maxKeyChars',
    'maxMetadataBytes',
    'maxGenerations',
    'maxNamespaceBytes',
  ] as const;

  const invalidValues = [
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    -1,
    1.5,
    Number.MAX_SAFE_INTEGER + 1,
  ];

  for (const field of limitFields) {
    it(`rejects NaN, infinities, negatives and fractions for ${field}`, () => {
      const storage = new MemoryStorage();
      for (const value of invalidValues) {
        expect(
          () => store(storage, { [field]: value } as Partial<BoundedTabLimits>),
          `${field}=${String(value)}`,
        ).toThrow(new RegExp(field));
      }
    });
  }

  it('preserves intentional zero budgets where the algorithm supports them', () => {
    const valueHost = new MemoryStorage();
    const zeroValues = store(valueHost, { maxValueBytes: 0, maxTotalBytes: 0 });
    expect(zeroValues.write('key', '')).toMatchObject({
      applied: true,
      persisted: true,
    });
    expect(zeroValues.write('key', 'x')).toEqual({
      applied: false,
      persisted: false,
      reason: 'value-too-large',
      evicted: [],
    });

    const entryHost = new MemoryStorage();
    const noEntries = store(entryHost, { maxEntries: 0 });
    expect(noEntries.write('key', 'x')).toEqual({
      applied: false,
      persisted: false,
      reason: 'capacity',
      evicted: [],
    });

    const tombstoneHost = new MemoryStorage();
    tombstoneHost.denyRemove = true;
    const noTombstones = store(tombstoneHost, { maxTombstones: 0 });
    expect(noTombstones.remove('key')).toMatchObject({
      removed: false,
      persisted: false,
      reason: 'suppression-budget',
    });

    const keyHost = new MemoryStorage();
    const noKeys = store(keyHost, { maxKeyChars: 0 });
    expect(noKeys.write('key', 'x')).toMatchObject({
      applied: false,
      reason: 'invalid-key',
    });

    const metadataHost = new MemoryStorage();
    const noMetadata = store(metadataHost, { maxMetadataBytes: 0 });
    expect(noMetadata.write('key', 'x')).toEqual({
      applied: false,
      persisted: false,
      reason: 'metadata-budget',
      evicted: [],
    });
  });

  it('accepts documented boundaries and rejects zero where capacity is required', () => {
    const maximum = store(new MemoryStorage(), {
      maxValueBytes: Number.MAX_SAFE_INTEGER,
      maxEntries: Number.MAX_SAFE_INTEGER,
      maxTotalBytes: Number.MAX_SAFE_INTEGER,
      maxTombstones: Number.MAX_SAFE_INTEGER,
      maxKeyChars: Number.MAX_SAFE_INTEGER,
      maxMetadataBytes: Number.MAX_SAFE_INTEGER,
      maxGenerations: Number.MAX_SAFE_INTEGER,
      maxNamespaceBytes: Number.MAX_SAFE_INTEGER,
    });
    expect(maximum.limits.maxEntries).toBe(Number.MAX_SAFE_INTEGER);
    expect(maximum.write('key', 'value')).toMatchObject({
      applied: true,
      persisted: true,
    });

    expect(
      store(new MemoryStorage(), { maxGenerations: 1 }).acquireGeneration(
        'key',
      ),
    ).toBe(1);
    expect(() =>
      store(new MemoryStorage(), { maxGenerations: 0 }),
    ).toThrow(/maxGenerations/);
    expect(store(new MemoryStorage(), { maxNamespaceBytes: 1 }, 'n')).toBeInstanceOf(
      BoundedTabStore,
    );
    expect(() =>
      store(new MemoryStorage(), { maxNamespaceBytes: 0 }),
    ).toThrow(/maxNamespaceBytes/);
  });

  it('does not consume namespace capacity when limit validation fails', () => {
    const host = new MemoryStorage();
    const last = `ns-${String(MAX_BOUNDED_TAB_NAMESPACES - 1)}`;
    for (let index = 0; index < MAX_BOUNDED_TAB_NAMESPACES - 1; index += 1) {
      store(host, {}, `ns-${String(index)}`);
    }
    expect(() =>
      store(host, { maxEntries: Number.NaN }, last),
    ).toThrow(/maxEntries/);

    // The refused construction consumed neither the last namespace slot...
    store(host, {}, last);
    expect(() => store(host, {}, 'ns-overflow')).toThrow(
      /namespace admission limit/i,
    );
    // ...nor changed the limits of the namespace it targeted.
    expect(store(host, {}, last).limits.maxEntries).toBe(64);
  });

  it('does not consume namespace text budget when limit validation fails', () => {
    const host = new MemoryStorage();
    const namespace = (suffix: string): string =>
      `${suffix}${'x'.repeat(1_000 - suffix.length)}`;
    // 65 namespaces of 1,000 bytes leave 536 of the 65,536-byte budget.
    for (let index = 0; index < 65; index += 1) {
      store(host, {}, namespace(`t-${String(index)}`));
    }
    expect(() =>
      store(host, { maxValueBytes: Number.NaN }, namespace('t-refused')),
    ).toThrow(/maxValueBytes/);
    // A valid 500-byte namespace still fits; it would not if the refused
    // construction had consumed its 1,000 bytes.
    expect(() => store(host, {}, 'y'.repeat(500))).not.toThrow();
  });

  it('keeps same-realm configuration coherence after a rejected configuration', () => {
    const host = new MemoryStorage();
    const bounded = store(host, { maxEntries: 2, maxTotalBytes: 100 });
    expect(() => store(host, { maxEntries: Number.NaN })).toThrow(/maxEntries/);
    expect(bounded.write('one', 'a')).toMatchObject({
      applied: true,
      persisted: true,
    });
    // The existing realm is unaffected and still refuses a widened bound.
    expect(store(host, { maxEntries: 2, maxTotalBytes: 100 }).limits.maxEntries).toBe(
      2,
    );
    expect(() =>
      store(host, { maxEntries: 3, maxTotalBytes: 100 }),
    ).toThrow(/limits/);
  });
});

describe('BoundedTabStore namespace registry bounds', () => {
  it('bounds the namespaces admitted for one port without evicting suppression state', () => {
    const storage = new MemoryStorage();
    const keeper = store(storage, {}, 'ns-0');
    keeper.write('key', 'value');
    storage.denyRemove = true;
    expect(keeper.remove('key')).toMatchObject({
      removed: true,
      persisted: false,
    });
    storage.denyRemove = false;

    let admitted = 1;
    let refusal: unknown;
    for (let index = 1; index < 1_024; index += 1) {
      try {
        store(storage, {}, `ns-${String(index)}`);
        admitted += 1;
      } catch (error) {
        refusal = error;
        break;
      }
    }
    expect(refusal).toBeInstanceOf(Error);
    expect(String(refusal)).toMatch(/namespace admission limit/i);
    expect(admitted).toBeLessThan(1_024);
    // The already-admitted owner keeps its suppression state: the registry
    // refuses new namespaces instead of evicting live revocation metadata.
    expect(store(storage, {}, 'ns-0').read('key')).toEqual({ found: false });
    expect(storage.values.get('key')).toBe('value');
  });

  it('bounds namespace text and the no-port registry as well', async () => {
    vi.resetModules();
    const mod = await import('./bounded-tab-storage');
    const freshStorage = new MemoryStorage();
    expect(
      () =>
        new mod.BoundedTabStore(freshStorage, {
          namespace: 'x'.repeat(8_192),
        }),
    ).toThrow(/namespace/i);

    let admitted = 0;
    let refusal: unknown;
    for (let index = 0; index < 1_024; index += 1) {
      try {
        new mod.BoundedTabStore(undefined, {
          namespace: `no-port-${String(index)}`,
        });
        admitted += 1;
      } catch (error) {
        refusal = error;
        break;
      }
    }
    expect(refusal).toBeInstanceOf(Error);
    expect(String(refusal)).toMatch(/namespace admission limit/i);
    expect(admitted).toBeLessThan(1_024);
  });
});
