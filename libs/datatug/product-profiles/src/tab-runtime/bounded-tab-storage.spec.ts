import { describe, expect, it } from 'vitest';
import {
  BOUNDED_TAB_MEMORY_WARNING,
  BoundedTabStore,
  utf8ByteLength,
  type BoundedTabLimits,
  type TabStoragePort,
} from './bounded-tab-storage';

const NAMESPACE = 'datatug-test/1';

class MemoryStorage implements TabStoragePort {
  readonly values = new Map<string, string>();
  denyRead = false;
  denyWrite = false;
  denyRemove = false;

  getItem(key: string): string | null {
    if (this.denyRead) throw new Error('read denied');
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    if (this.denyWrite) throw new Error('write denied');
    this.values.set(key, value);
  }
  removeItem(key: string): void {
    if (this.denyRemove) throw new Error('remove denied');
    this.values.delete(key);
  }
}

function store(
  storage: TabStoragePort | undefined,
  limits: Partial<BoundedTabLimits> = {},
  namespace = NAMESPACE,
): BoundedTabStore {
  return new BoundedTabStore(storage, { namespace, limits });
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
    expect(bounded.write('key', 'memory')).toMatchObject({
      applied: true,
      persisted: false,
      warning: BOUNDED_TAB_MEMORY_WARNING,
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

  it('turns a namespace memory-only when denied-removal tombstones would exceed the bound', () => {
    const storage = new MemoryStorage();
    storage.denyRemove = true;
    const bounded = store(storage, { maxTombstones: 1 });
    bounded.write('first', 'one');
    bounded.write('second', 'two');
    bounded.write('keep', 'safe');
    bounded.remove('first');
    expect(bounded.memoryOnly).toBe(false);
    bounded.remove('second');
    expect(bounded.memoryOnly).toBe(true);
    expect(storage.values.get('first')).toBe('one');
    expect(storage.values.get('second')).toBe('two');
    // Another record's already-loaded value is retained, not cleared by the
    // namespace's memory-only mode.
    expect(bounded.read('keep')).toMatchObject({
      found: true,
      value: 'safe',
      warning: BOUNDED_TAB_MEMORY_WARNING,
    });
    expect(bounded.read('first')).toEqual({
      found: false,
      warning: BOUNDED_TAB_MEMORY_WARNING,
    });
    bounded.write('third', 'three');
    expect(bounded.read('third')).toMatchObject({
      found: true,
      value: 'three',
      warning: BOUNDED_TAB_MEMORY_WARNING,
    });
    expect(storage.values.has('third')).toBe(false);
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

  it('turns memory-only when the durable index is unreadable instead of trusting stale state', () => {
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
      evicted: [],
      warning: BOUNDED_TAB_MEMORY_WARNING,
    });
    expect(bounded.memoryOnly).toBe(true);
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
    expect(bounded.memoryOnly).toBe(false);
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
    expect(bounded.remove('12345')).toEqual({ removed: false, persisted: false });
  });
});
