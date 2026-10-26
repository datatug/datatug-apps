import { describe, expect, it, vi } from 'vitest';
import {
  CHALLENGE_ATTEMPT_MAX_ATTEMPTS,
  CHALLENGE_ATTEMPT_MEMORY_WARNING,
  ChallengeAttemptKeyError,
  ChallengeAttemptStore,
  challengeAttemptStorageKey,
  type ChallengeAttemptLease,
  type ChallengeAttemptPins,
  type ChallengeAttemptRecord,
} from './challenge-attempt-store';

const pins: ChallengeAttemptPins = {
  projectId: 'datatug-demo-project@datatug@demo-project-1',
  projectPin: { kind: 'git-commit', commit: 'a'.repeat(40) },
  challengeId: 'delete-duplicates',
  revision: 1,
  definitionDigest: 'd'.repeat(64),
};

const IDENTITY = 'user:one';

function attempt(
  id: string,
  patch: Partial<ChallengeAttemptRecord> = {},
): ChallengeAttemptRecord {
  return {
    attemptId: id,
    started: true,
    timingResumed: false,
    editorSql: `select ${id}`,
    hintsRevealed: 0,
    revealed: false,
    retries: 0,
    completed: false,
    createdAt: 1,
    updatedAt: 1,
    ...patch,
  };
}

function start(
  store: ChallengeAttemptStore,
  record: ChallengeAttemptRecord,
  keyPins: ChallengeAttemptPins = pins,
  identity = IDENTITY,
) {
  const opened = store.open(identity, keyPins);
  return store.startAttempt(identity, keyPins, opened.lease, record);
}

function requireLease(
  lease: ChallengeAttemptLease | undefined,
): ChallengeAttemptLease {
  expect(lease).toBeDefined();
  if (!lease) throw new Error('Expected a lease from the preceding attempt write.');
  return lease;
}

function state(store: ChallengeAttemptStore, keyPins: ChallengeAttemptPins = pins) {
  return store.open(IDENTITY, keyPins).state;
}

class MemoryStorage implements Storage {
  readonly values = new Map<string, string>();
  public throwOnRead = false;
  public throwOnWrite = false;
  public throwOnRemove = false;
  public get length(): number {
    return this.values.size;
  }
  public clear(): void {
    this.values.clear();
  }
  public getItem(key: string): string | null {
    if (this.throwOnRead) throw new Error('denied');
    return this.values.get(key) ?? null;
  }
  public key(index: number): string | null {
    return [...this.values.keys()][index] ?? null;
  }
  public removeItem(key: string): void {
    if (this.throwOnRemove) throw new Error('denied');
    this.values.delete(key);
  }
  public setItem(key: string, value: string): void {
    if (this.throwOnWrite) throw new Error('quota');
    this.values.set(key, value);
  }
}

describe('ChallengeAttemptStore', () => {
  it('round-trips bounded editor, assistance and completion into session storage only', () => {
    const storage = new MemoryStorage();
    const store = new ChallengeAttemptStore(storage, () => 5);
    const written = start(
      store,
      attempt('a', { hintsRevealed: 2, revealed: true, completed: true }),
    );
    expect(written.applied).toBe(true);
    expect(written.persisted).toBe(true);
    expect(written.lease).toBeDefined();
    const read = new ChallengeAttemptStore(storage, () => 6).open(
      IDENTITY,
      pins,
    );
    expect(read.warning).toBeUndefined();
    expect(read.lease).toBeDefined();
    expect(read.state?.attempts[0]).toMatchObject({
      attemptId: 'a',
      hintsRevealed: 2,
      revealed: true,
      completed: true,
      editorSql: 'select a',
    });
    expect([...storage.values.keys()][0]).toContain(
      'datatug.challenge.attempt.v1/user%3Aone/',
    );
    expect(storage.values.size).toBe(1);
  });

  it('scopes the key and stored value by authority and exact pin', () => {
    const storage = new MemoryStorage();
    const store = new ChallengeAttemptStore(storage);
    start(store, attempt('a'));
    const one = challengeAttemptStorageKey('user:one', pins);
    const two = challengeAttemptStorageKey('user:two', pins);
    expect(one).not.toBe(two);
    expect(store.open('user:two', pins).state).toBeUndefined();
    const otherPin = { ...pins, revision: 2 };
    expect(store.open('user:one', otherPin).state).toBeUndefined();
    expect(
      store.open('user:one', { ...pins, definitionDigest: 'e'.repeat(64) })
        .state,
    ).toBeUndefined();
  });

  it('builds a collision-free key from the full encoded tuple and rejects oversized ids', () => {
    const first = challengeAttemptStorageKey('a:b/c', {
      ...pins,
      projectId: 'p@q@f',
      challengeId: 'delete-duplicates',
    });
    const second = challengeAttemptStorageKey('a', {
      ...pins,
      projectId: 'b/c@p@q@f',
      challengeId: 'delete-duplicates',
    });
    expect(first).not.toBe(second);
    expect(first).toContain('a%3Ab%2Fc');
    expect(first).toContain('p%40q%40f');
    expect(() =>
      challengeAttemptStorageKey('x'.repeat(161), pins),
    ).toThrow(ChallengeAttemptKeyError);
    expect(() =>
      challengeAttemptStorageKey('user:one', {
        ...pins,
        challengeId: 'x'.repeat(65),
      }),
    ).toThrow(ChallengeAttemptKeyError);
    expect(() =>
      challengeAttemptStorageKey('user:one', {
        ...pins,
        revision: Number.MAX_SAFE_INTEGER + 2,
      }),
    ).toThrow(ChallengeAttemptKeyError);
  });

  it('does not trust or restore another identity copied into the same key', () => {
    const storage = new MemoryStorage();
    const key = challengeAttemptStorageKey('user:two', pins);
    storage.setItem(
      key,
      JSON.stringify({
        version: 1,
        identity: 'user:one',
        pins,
        activeAttemptId: 'a',
        attempts: [attempt('a')],
      }),
    );
    const read = new ChallengeAttemptStore(storage).open('user:two', pins);
    expect(read.state).toBeUndefined();
    expect(read.warning).toBeUndefined();
    expect(read.lease).toBeDefined();
  });

  it('returns the latest memory state together with the warning when a read is denied', () => {
    const storage = new MemoryStorage();
    const store = new ChallengeAttemptStore(storage);
    start(store, attempt('a'));
    storage.throwOnRead = true;
    const read = store.open(IDENTITY, pins);
    expect(read.warning).toBe(CHALLENGE_ATTEMPT_MEMORY_WARNING);
    expect(read.state?.attempts[0].attemptId).toBe('a');
  });

  it('keeps memory authoritative after a quota failure so older durable state never wins', () => {
    const storage = new MemoryStorage();
    const store = new ChallengeAttemptStore(storage);
    const first = start(store, attempt('a', { editorSql: 'older' }));
    storage.throwOnWrite = true;
    const written = store.update(IDENTITY, pins, requireLease(first.lease), {
      ...attempt('a', { editorSql: 'newer' }),
    });
    expect(written.applied).toBe(true);
    expect(written.persisted).toBe(false);
    expect(written.warning).toBe(CHALLENGE_ATTEMPT_MEMORY_WARNING);
    const read = new ChallengeAttemptStore(storage).open(IDENTITY, pins);
    expect(read.state?.attempts[0].editorSql).toBe('newer');
    expect(read.warning).toBe(CHALLENGE_ATTEMPT_MEMORY_WARNING);
  });

  it('enforces the 20-attempt bound across every challenge in the tab', () => {
    const storage = new MemoryStorage();
    const store = new ChallengeAttemptStore(storage);
    const otherPins: ChallengeAttemptPins = {
      ...pins,
      challengeId: 'other-challenge',
      definitionDigest: 'e'.repeat(64),
    };
    for (let index = 0; index < 12; index += 1) {
      start(store, attempt(`a${String(index)}`, { createdAt: index }));
    }
    let second;
    for (let index = 0; index < 12; index += 1) {
      second = start(
        store,
        attempt(`b${String(index)}`, { createdAt: 100 + index }),
        otherPins,
      );
    }
    expect(second?.evictionNotice).toContain('20 most recent');
    const a = state(store, pins);
    const b = state(store, otherPins);
    expect((a?.attempts.length ?? 0) + (b?.attempts.length ?? 0)).toBe(
      CHALLENGE_ATTEMPT_MAX_ATTEMPTS,
    );
    expect(a?.attempts.some((item) => item.attemptId === 'a0')).toBe(false);
    expect(b?.attempts.some((item) => item.attemptId === 'b11')).toBe(true);
  });

  it('keeps the active attempt even when its timestamp is the oldest', () => {
    const storage = new MemoryStorage();
    const store = new ChallengeAttemptStore(storage);
    for (let index = 21; index >= 0; index -= 1) {
      start(store, attempt(`a${String(index)}`, { createdAt: index }));
    }
    const read = state(store);
    expect(read?.attempts.some((item) => item.attemptId === 'a0')).toBe(true);
    expect(read?.activeAttemptId).toBe('a0');
    expect(read?.attempts.length).toBe(CHALLENGE_ATTEMPT_MAX_ATTEMPTS);
  });

  it('evicts the oldest non-active history before refusing the 1 MiB challenge bound', () => {
    const storage = new MemoryStorage();
    const store = new ChallengeAttemptStore(storage);
    let written;
    for (let index = 0; index < 20; index += 1) {
      written = start(
        store,
        attempt(`a${String(index)}`, {
          editorSql: 'x'.repeat(60 * 1024),
          createdAt: index,
        }),
      );
    }
    expect(written?.persisted).toBe(true);
    expect(written?.evictionNotice).toContain('1048576-byte limit');
    const read = state(store);
    expect(read?.attempts.length).toBeLessThan(20);
    expect(read?.attempts.some((item) => item.attemptId === 'a19')).toBe(true);
    expect(read?.attempts[0].editorSql).toHaveLength(60 * 1024);
  });

  it('keeps an oversized live draft complete in memory with an explicit warning', () => {
    const storage = new MemoryStorage();
    const store = new ChallengeAttemptStore(storage);
    const editorSql = 'x'.repeat(1024 * 1024 + 100);
    const written = start(store, attempt('a', { editorSql }));
    expect(written.persisted).toBe(false);
    expect(written.warning).toContain('kept complete on this page only');
    expect(storage.values.size).toBe(0);
    const read = new ChallengeAttemptStore(storage).open(IDENTITY, pins);
    expect(read.state?.attempts[0].editorSql).toBe(editorSql);
    expect(read.warning).toBe(CHALLENGE_ATTEMPT_MEMORY_WARNING);
  });

  it('never silently truncates multibyte editor text', () => {
    const storage = new MemoryStorage();
    const store = new ChallengeAttemptStore(storage);
    const editorSql = 'é'.repeat(40 * 1024);
    start(store, attempt('a', { editorSql }));
    const read = state(store)?.attempts[0];
    expect(read?.editorSql).toBe(editorSql);
    expect(
      new TextEncoder().encode(read?.editorSql ?? '').byteLength,
    ).toBeGreaterThan(read?.editorSql?.length ?? 0);
  });

  it('uses a tombstone so a failed clear cannot resurrect stored data from another instance', () => {
    const storage = new MemoryStorage();
    const first = new ChallengeAttemptStore(storage);
    start(first, attempt('a'));
    storage.throwOnRemove = true;
    first.clear(IDENTITY, pins);
    expect(first.open(IDENTITY, pins).state).toBeUndefined();
    expect(new ChallengeAttemptStore(storage).open(IDENTITY, pins).state).toBeUndefined();
    storage.throwOnRemove = false;
    const written = start(first, attempt('b', { createdAt: 10 }));
    expect(written.applied).toBe(true);
    expect(state(first)?.attempts[0].attemptId).toBe('b');
  });

  it('shares one cell index between cached page instances so an eviction cannot return', () => {
    const storage = new MemoryStorage();
    const first = new ChallengeAttemptStore(storage);
    const second = new ChallengeAttemptStore(storage);
    for (let index = 0; index <= 20; index += 1) {
      start(first, attempt(`a${String(index)}`, { createdAt: index }));
    }
    expect(state(second)?.attempts).toHaveLength(CHALLENGE_ATTEMPT_MAX_ATTEMPTS);
    expect(
      state(second)?.attempts.some((item) => item.attemptId === 'a0'),
    ).toBe(false);
  });

  it('never lets a cached page write an evicted attempt back', () => {
    const storage = new MemoryStorage();
    const cachedA = new ChallengeAttemptStore(storage);
    const otherPins: ChallengeAttemptPins = {
      ...pins,
      challengeId: 'other-challenge',
      definitionDigest: 'e'.repeat(64),
    };
    let leaseA;
    for (let index = 0; index < 12; index += 1) {
      leaseA = start(
        cachedA,
        attempt(`a${String(index)}`, { createdAt: index }),
      ).lease;
    }
    let foreign;
    for (let index = 0; index < 12; index += 1) {
      foreign = start(
        cachedA,
        attempt(`b${String(index)}`, { createdAt: 100 + index }),
        otherPins,
      );
    }
    expect(foreign?.applied).toBe(true);
    // The foreign write evicted some A history and renewed A's cell, so the A
    // page's lease is dead. A stale repersist changes nothing.
    const stale = cachedA.update(IDENTITY, pins, requireLease(leaseA), {
      ...attempt('a11', { editorSql: 'resurrected', createdAt: 11 }),
    });
    expect(stale.applied).toBe(false);
    const reread = state(cachedA);
    expect(reread?.attempts.some((item) => item.attemptId === 'a0')).toBe(false);
    expect(reread?.attempts.length).toBeLessThan(12);
  });

  it('rejects a competing lease after the first writer renews the cell', () => {
    const storage = new MemoryStorage();
    const store = new ChallengeAttemptStore(storage);
    const opened = store.open(IDENTITY, pins);
    const winner = store.startAttempt(IDENTITY, pins, opened.lease, attempt('a'));
    expect(winner.applied).toBe(true);
    const loser = store.startAttempt(
      IDENTITY,
      pins,
      opened.lease,
      attempt('b'),
    );
    expect(loser).toMatchObject({ applied: false, stale: true });
    expect(state(store)?.attempts.map((item) => item.attemptId)).toEqual(['a']);
  });

  it('rejects a competing first attempt when two pages opened an empty key', () => {
    const storage = new MemoryStorage();
    const store = new ChallengeAttemptStore(storage);
    const first = store.open(IDENTITY, pins);
    const second = store.open(IDENTITY, pins);
    expect(
      store.startAttempt(IDENTITY, pins, first.lease, attempt('a')).applied,
    ).toBe(true);
    expect(
      store.startAttempt(IDENTITY, pins, second.lease, attempt('b')),
    ).toMatchObject({ applied: false, stale: true });
    expect(state(store)?.attempts.map((item) => item.attemptId)).toEqual(['a']);
  });

  it('revokes an empty-key pending lease after a competing first attempt is cleared', () => {
    const storage = new MemoryStorage();
    const cached = new ChallengeAttemptStore(storage);
    const opened = cached.open(IDENTITY, pins);
    const competing = new ChallengeAttemptStore(storage);
    const first = competing.open(IDENTITY, pins);
    expect(
      competing.startAttempt(IDENTITY, pins, first.lease, attempt('first'))
        .applied,
    ).toBe(true);
    competing.clear(IDENTITY, pins);
    // Absence after the clear is not authority for the older pending lease.
    expect(
      cached.startAttempt(IDENTITY, pins, opened.lease, attempt('stale')),
    ).toMatchObject({ applied: false, stale: true });
    expect(cached.open(IDENTITY, pins).state).toBeUndefined();
  });

  it('revokes an empty-key pending lease after the competing first attempt is evicted', () => {
    const storage = new MemoryStorage();
    const cached = new ChallengeAttemptStore(storage);
    const opened = cached.open(IDENTITY, pins);
    const writer = new ChallengeAttemptStore(storage);
    expect(
      writer.startAttempt(
        IDENTITY,
        pins,
        writer.open(IDENTITY, pins).lease,
        attempt('first', { createdAt: 1 }),
      ).applied,
    ).toBe(true);
    // The tab-wide attempt bound evicts this key's only attempt (finding 26
    // shape), so the key retains nothing again.
    for (let index = 0; index < CHALLENGE_ATTEMPT_MAX_ATTEMPTS; index += 1) {
      start(
        writer,
        attempt(`o${String(index)}`, { createdAt: 100 + index }),
        { ...pins, challengeId: `other-${String(index)}` },
      );
    }
    expect(state(writer)).toBeUndefined();
    expect(
      cached.startAttempt(IDENTITY, pins, opened.lease, attempt('stale')),
    ).toMatchObject({ applied: false, stale: true });
  });

  it('revokes an empty-key pending lease on clear and authority purge with no retained cells', () => {
    const storage = new MemoryStorage();
    const store = new ChallengeAttemptStore(storage);
    const beforeClear = store.open(IDENTITY, pins);
    store.clear(IDENTITY, pins);
    expect(
      store.startAttempt(IDENTITY, pins, beforeClear.lease, attempt('a')),
    ).toMatchObject({ applied: false, stale: true });

    const ghostPins: ChallengeAttemptPins = {
      ...pins,
      challengeId: 'ghost-challenge',
      definitionDigest: 'e'.repeat(64),
    };
    const ghost = store.open('user:ghost', ghostPins);
    // This identity retained no cells at all.
    store.clearIdentity('user:ghost');
    expect(
      store.startAttempt('user:ghost', ghostPins, ghost.lease, attempt('b')),
    ).toMatchObject({ applied: false, stale: true });

    // An unrelated structural change conservatively revokes the old lease; a
    // fresh open is always valid authority for the first write.
    const unrelated = store.open(IDENTITY, pins);
    store.clearIdentity('user:someone-else');
    expect(
      store.startAttempt(IDENTITY, pins, unrelated.lease, attempt('c')),
    ).toMatchObject({ applied: false, stale: true });
    const fresh = store.open(IDENTITY, pins);
    const written = store.startAttempt(
      IDENTITY,
      pins,
      fresh.lease,
      attempt('d'),
    );
    expect(written.applied).toBe(true);
    expect(written.state?.attempts.map((item) => item.attemptId)).toEqual(['d']);
  });

  it('round-trips bounded per-part editor drafts and the active part only', () => {
    const storage = new MemoryStorage();
    const store = new ChallengeAttemptStore(storage);
    start(
      store,
      attempt('a', {
        editorSql: 'SELECT 2;',
        sqlDrafts: { first: 'SELECT 1;', second: 'SELECT 2;' },
        activeSqlPartId: 'second',
      }),
    );
    const read = new ChallengeAttemptStore(storage, () => 6).open(
      IDENTITY,
      pins,
    ).state?.attempts[0];
    expect(read?.sqlDrafts).toEqual({ first: 'SELECT 1;', second: 'SELECT 2;' });
    expect(read?.activeSqlPartId).toBe('second');

    const lease = new ChallengeAttemptStore(storage).open(IDENTITY, pins).lease;
    new ChallengeAttemptStore(storage).update(IDENTITY, pins, lease, {
      ...attempt('a', {
        editorSql: 'SELECT 2;',
        sqlDrafts: { second: 'SELECT 2;', 'bad\npart': 'SELECT 3;' },
        activeSqlPartId: 'unknown',
      }),
    });
    const bounded = state(store)?.attempts[0];
    expect(bounded?.sqlDrafts).toEqual({ second: 'SELECT 2;' });
    expect(bounded?.activeSqlPartId).toBeUndefined();
  });

  it('finding 26: an old lease cannot remove fresher state retained under the same key', () => {
    const storage = new MemoryStorage();
    const cached = new ChallengeAttemptStore(storage);
    const old = start(
      cached,
      attempt('old', { editorSql: 'SELECT old;', createdAt: 1 }),
    );
    const oldLease = requireLease(old.lease);
    // Each of 20 other challenges keeps one active attempt. Adding the 20th
    // leaves no non-active candidate, so the oldest foreign active (this key's
    // only attempt) is evicted and its entry is removed.
    for (let index = 0; index < CHALLENGE_ATTEMPT_MAX_ATTEMPTS; index += 1) {
      const nextPins: ChallengeAttemptPins = {
        ...pins,
        challengeId: `other-${String(index)}`,
        definitionDigest: 'e'.repeat(64),
      };
      start(
        cached,
        attempt(`b${String(index)}`, { createdAt: 100 + index }),
        nextPins,
      );
    }
    expect(state(cached)).toBeUndefined();
    // A fresh page creates fresh state under the same key.
    const fresh = start(
      new ChallengeAttemptStore(storage),
      attempt('fresh', { editorSql: 'SELECT fresh;', createdAt: 500 }),
    );
    expect(fresh.applied).toBe(true);
    // The old cached page repersists with its dead lease.
    const stale = cached.update(IDENTITY, pins, oldLease, {
      ...attempt('old', { editorSql: 'SELECT stale;', createdAt: 1 }),
    });
    expect(stale).toMatchObject({ applied: false, stale: true });
    const reread = state(new ChallengeAttemptStore(storage));
    expect(reread?.attempts[0].editorSql).toBe('SELECT fresh;');
    expect(reread?.attempts.some((item) => item.attemptId === 'old')).toBe(false);
  });

  it('finding 27: same-millisecond retries, Reset after clear and clock rollback are authoritative when the lease is live', () => {
    const storage = new MemoryStorage();
    const store = new ChallengeAttemptStore(storage, () => 1_000);
    const first = start(store, attempt('a1', { createdAt: 1_000 }));
    expect(first.applied).toBe(true);
    const reset = start(store, attempt('a2', { createdAt: 1_000 }));
    expect(reset.applied).toBe(true);
    expect(state(store)?.attempts.map((item) => item.attemptId)).toEqual([
      'a2',
      'a1',
    ]);
    expect(state(store)?.activeAttemptId).toBe('a2');

    // A wall clock that moves backwards is not write authority either.
    const rewound = new ChallengeAttemptStore(storage, () => 1);
    const opened = rewound.open(IDENTITY, pins);
    const afterRollback = rewound.startAttempt(
      IDENTITY,
      pins,
      opened.lease,
      attempt('a3', { createdAt: 0 }),
    );
    expect(afterRollback.applied).toBe(true);
    expect(state(rewound)?.activeAttemptId).toBe('a3');

    // Clear, then create a new attempt in the same millisecond: the fresh open
    // lease is valid and the new attempt starts from current (empty) history.
    rewound.clear(IDENTITY, pins);
    const cleared = rewound.open(IDENTITY, pins);
    expect(cleared.state).toBeUndefined();
    const fresh = rewound.startAttempt(
      IDENTITY,
      pins,
      cleared.lease,
      attempt('a4', { createdAt: 0 }),
    );
    expect(fresh.applied).toBe(true);
    expect(state(rewound)?.attempts.map((item) => item.attemptId)).toEqual([
      'a4',
    ]);
  });

  it('finding 28: an old lease stays dead after metadata compaction beyond the former 4096-key window', () => {
    const storage = new MemoryStorage();
    const cached = new ChallengeAttemptStore(storage);
    const old = start(
      cached,
      attempt('old', { editorSql: 'SELECT old;', createdAt: 1 }),
    );
    const oldLease = requireLease(old.lease);
    // More distinct keys than the former 4096-entry removal-floor map. No
    // removal floor is kept now: the dead cell itself is the authority.
    for (let index = 0; index < 4_200; index += 1) {
      const nextPins: ChallengeAttemptPins = {
        ...pins,
        challengeId: `bulk-${String(index)}`,
      };
      start(
        new ChallengeAttemptStore(storage),
        attempt(`k${String(index)}`, { createdAt: 1_000 + index }),
        nextPins,
      );
    }
    // The key is long gone; a fresh page owns it now.
    const fresh = start(
      new ChallengeAttemptStore(storage),
      attempt('fresh', { editorSql: 'SELECT fresh;', createdAt: 9_000 }),
    );
    expect(fresh.applied).toBe(true);
    const stale = cached.update(IDENTITY, pins, oldLease, {
      ...attempt('old', { editorSql: 'SELECT resurrected;', createdAt: 1 }),
    });
    expect(stale).toMatchObject({ applied: false, stale: true });
    expect(state(new ChallengeAttemptStore(storage))?.attempts[0].editorSql).toBe(
      'SELECT fresh;',
    );
  });

  it('never trusts older raw durable keys once denied-clear suppression is not bounded', () => {
    const storage = new MemoryStorage();
    const earliest = challengeAttemptStorageKey(IDENTITY, pins);
    storage.setItem(
      earliest,
      JSON.stringify({
        version: 1,
        identity: IDENTITY,
        pins,
        activeAttemptId: 'old',
        attempts: [attempt('old', { editorSql: 'SELECT private-old;' })],
      }),
    );
    storage.throwOnRemove = true;
    const store = new ChallengeAttemptStore(storage);
    store.clear(IDENTITY, pins);
    for (let index = 0; index < 4_096; index += 1) {
      store.clear(IDENTITY, {
        ...pins,
        challengeId: `purged-${String(index)}`,
      });
    }
    // More than 4096 denied clears: the earliest tombstone is far outside any
    // bounded window, yet its raw durable value is still present.
    expect(storage.values.has(earliest)).toBe(true);
    storage.throwOnRemove = false;
    const read = new ChallengeAttemptStore(storage).open(IDENTITY, pins);
    expect(read.state).toBeUndefined();
    expect(read.warning).toBe(CHALLENGE_ATTEMPT_MEMORY_WARNING);
    const written = new ChallengeAttemptStore(storage).startAttempt(
      IDENTITY,
      pins,
      read.lease,
      attempt('new', { editorSql: 'SELECT new;', createdAt: 2 }),
    );
    expect(written).toMatchObject({
      applied: true,
      persisted: false,
      warning: CHALLENGE_ATTEMPT_MEMORY_WARNING,
    });
    // Available storage afterwards never silently re-enables durable reads:
    // the old raw value is neither rewritten nor restored.
    expect(storage.values.get(earliest)).toContain('SELECT private-old;');
    expect(storage.values.get(earliest)).not.toContain('SELECT new;');
    const later = new ChallengeAttemptStore(storage).open(IDENTITY, pins);
    expect(later.warning).toBe(CHALLENGE_ATTEMPT_MEMORY_WARNING);
    expect(later.state?.attempts.map((item) => item.attemptId)).toEqual(['new']);
  });

  it('keeps retained memory progress bounded and warned in a poisoned realm', () => {
    const storage = new MemoryStorage();
    const store = new ChallengeAttemptStore(storage);
    const kept = start(store, attempt('kept', { editorSql: 'SELECT kept;' }));
    expect(kept.persisted).toBe(true);
    storage.throwOnRemove = true;
    const clearer = new ChallengeAttemptStore(storage);
    for (let index = 0; index < 4_097; index += 1) {
      clearer.clear(IDENTITY, {
        ...pins,
        challengeId: `purged-${String(index)}`,
      });
    }
    const read = store.open(IDENTITY, pins);
    expect(read.warning).toBe(CHALLENGE_ATTEMPT_MEMORY_WARNING);
    expect(read.state?.attempts[0].editorSql).toBe('SELECT kept;');
    const updated = store.update(IDENTITY, pins, read.lease, {
      ...attempt('kept', { editorSql: 'SELECT kept-newer;' }),
    });
    expect(updated).toMatchObject({
      applied: true,
      persisted: false,
      warning: CHALLENGE_ATTEMPT_MEMORY_WARNING,
    });
    let last = updated;
    for (let index = 0; index < 24; index += 1) {
      last = store.startAttempt(
        IDENTITY,
        pins,
        requireLease(last.lease),
        attempt(`m${String(index)}`, { createdAt: 100 + index }),
      );
      expect(last.applied).toBe(true);
      expect(last.persisted).toBe(false);
    }
    expect(last.state?.attempts.length).toBeLessThanOrEqual(
      CHALLENGE_ATTEMPT_MAX_ATTEMPTS,
    );
    expect(last.state?.attempts[0].attemptId).toBe('m23');
  });

  it('removes empty entries across hundreds of keys and keeps multiple cached instances honest under failures', () => {
    const storage = new MemoryStorage();
    const store = new ChallengeAttemptStore(storage);
    const keys: ChallengeAttemptPins[] = [];
    for (let index = 0; index < 300; index += 1) {
      const nextPins: ChallengeAttemptPins = {
        ...pins,
        challengeId: `bulk-${String(index)}`,
      };
      keys.push(nextPins);
      start(
        store,
        attempt(`k${String(index)}`, { createdAt: index + 1 }),
        nextPins,
      );
    }
    // The tab-wide attempt bound, not an accumulating empty-entry map, decides
    // how many serialized states remain.
    expect(storage.values.size).toBeLessThanOrEqual(
      CHALLENGE_ATTEMPT_MAX_ATTEMPTS,
    );
    for (const raw of storage.values.values()) {
      const parsed = JSON.parse(raw) as { readonly attempts: readonly unknown[] };
      expect(parsed.attempts.length).toBeGreaterThan(0);
      expect(raw).not.toContain('"attempts":[]');
    }
    // A quota failure keeps the newest state in shared memory for other cached
    // store instances without persisting a partial or empty entry.
    storage.throwOnWrite = true;
    const written = start(store, attempt('fresh', { createdAt: 100_000 }));
    expect(written.persisted).toBe(false);
    expect(
      state(new ChallengeAttemptStore(storage))?.attempts[0].attemptId,
    ).toBe('fresh');
    storage.throwOnWrite = false;
    // A denied clear still makes every old entry unreadable from any instance.
    storage.throwOnRemove = true;
    store.clearIdentity(IDENTITY);
    for (const keyPins of keys) {
      expect(new ChallengeAttemptStore(storage).open(IDENTITY, keyPins).state).toBeUndefined();
    }
    storage.throwOnRemove = false;
    // A new attempt written after the clear/authority change is accepted, not
    // blocked by the tombstone or mistaken for evicted history.
    const after = start(store, attempt('after', { createdAt: 200_000 }));
    expect(after.applied).toBe(true);
    expect(state(store)?.attempts[0].attemptId).toBe('after');
  });

  it('falls back to memory with a warning when storage is unavailable', () => {
    vi.stubGlobal('sessionStorage', undefined);
    try {
      const store = new ChallengeAttemptStore();
      start(store, attempt('a'));
      const read = store.open(IDENTITY, pins);
      expect(read.warning).toBe(CHALLENGE_ATTEMPT_MEMORY_WARNING);
      expect(read.state?.attempts[0].attemptId).toBe('a');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('never uses localStorage', () => {
    const getItem = vi.fn();
    const setItem = vi.fn();
    vi.stubGlobal('localStorage', {
      getItem,
      setItem,
      removeItem: vi.fn(),
      clear: vi.fn(),
    });
    try {
      const store = new ChallengeAttemptStore(new MemoryStorage());
      start(store, attempt('a'));
      store.open(IDENTITY, pins);
      expect(getItem).not.toHaveBeenCalled();
      expect(setItem).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
