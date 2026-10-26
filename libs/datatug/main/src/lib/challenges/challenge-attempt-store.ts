import type { ChallengeProjectPin } from './challenge-execution';

/**
 * The bounded per-tab anonymous attempt state of one pinned challenge.
 *
 * Only identifiers, exact pins, editor text, assistance and completion are
 * stored. Results, tables, narrative cursors, captured values and any account
 * content never enter storage. `sessionStorage` is the only durable store:
 * closing the tab drops the state, and there is deliberately no cross-tab
 * durable storage path.
 *
 * Write authority is an explicit LOGICAL LEASE, never a timestamp. Every
 * `open()` returns the current state plus an opaque lease that references one
 * live revision cell in the shared tab store. `update()` succeeds only while
 * that exact cell is still the current cell for the key; a successful update
 * merges the active record into the store-owned retained history and renews
 * the lease. A stale update changes nothing.
 *
 * Eviction, clear, authority purge and every competing write revoke the old
 * cell (`live = false` and removal from the index). A cached page keeps its
 * reference to the dead cell, so compacting the index can never make it the
 * first writer again. Dead cells are reclaimed with the caller's reference;
 * there is no tombstone graveyard and no ever-growing metadata floor.
 *
 * A lease for a key that retained nothing yet (a pending lease) is also
 * revocable: it records the shared structural epoch of the tab store, which
 * every retained-cell creation, removal and replacement advances, and which
 * every clear or identity purge advances even when that key or identity had no
 * retained cells. Absence alone is therefore never authority — the epoch must
 * match too, so a clear cannot make an older pending lease valid again.
 *
 * Denied removals are suppressed with a bounded set of tombstones. If the set
 * can no longer stay bounded, the whole page realm turns irreversibly
 * memory-only: durable data is never read or written again, so a pruned
 * tombstone can never re-trust an older raw durable key. At most
 * {@link MAX_ATTEMPTS} in-memory attempts are then retained, together with the
 * explicit non-persistence warning.
 *
 * `startAttempt()` is the only way to create an attempt. It builds the fresh
 * attempt from the CURRENT retained history, so two attempts may share a
 * millisecond and a wall clock that moves backwards cannot authorize or block
 * a write.
 */

export const CHALLENGE_ATTEMPT_STORAGE_VERSION = 1;
export const CHALLENGE_ATTEMPT_MAX_ATTEMPTS = 20;
export const CHALLENGE_ATTEMPT_MAX_BYTES = 1024 * 1024;
export const CHALLENGE_ATTEMPT_MEMORY_WARNING =
  'This browser will not keep challenge progress after a reload (session storage is unavailable or full). The attempt still works on this page.';

export type ChallengeAttemptMode = 'timed' | 'untimed';

export interface ChallengeAttemptPins {
  readonly projectId: string;
  readonly projectPin: ChallengeProjectPin;
  readonly challengeId: string;
  readonly revision: number;
  readonly definitionDigest: string;
}

export interface ChallengeAttemptRecord {
  readonly attemptId: string;
  /** Absent until the learner chooses Start timed / Continue untimed (or timing is off). */
  readonly mode?: ChallengeAttemptMode;
  readonly started: boolean;
  /** `true` when a reload restored this timed attempt and restarted its clock. */
  readonly timingResumed: boolean;
  /** The active SQL part's text; the legacy single-editor field. */
  readonly editorSql: string;
  /**
   * The one shared editor's retained per-SQL-part drafts. Only editor text
   * keyed by a declared part id: never a result, evidence value or narrative.
   * Absent in a legacy record, which restores `editorSql` into the first part.
   */
  readonly sqlDrafts?: Readonly<Record<string, string>>;
  /** Which SQL part the shared editor was showing. */
  readonly activeSqlPartId?: string;
  readonly hintsRevealed: number;
  readonly revealed: boolean;
  readonly retries: number;
  readonly completed: boolean;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface ChallengeAttemptState {
  readonly version: typeof CHALLENGE_ATTEMPT_STORAGE_VERSION;
  readonly identity: string;
  readonly pins: ChallengeAttemptPins;
  readonly activeAttemptId: string;
  readonly attempts: readonly ChallengeAttemptRecord[];
}

declare const challengeAttemptLeaseBrand: unique symbol;

/**
 * Opaque write authority for one loaded key. It names a live revision cell and
 * its revision; callers must not inspect, serialise or manufacture one. A
 * lease is renewed by every successful mutation and dies with its cell.
 */
export interface ChallengeAttemptLease {
  readonly [challengeAttemptLeaseBrand]: 'challenge-attempt-lease';
}

export interface ChallengeAttemptRead {
  readonly state?: ChallengeAttemptState;
  /**
   * Write authority for this key. Present even when there is no retained state
   * yet: `startAttempt()` may then create the first attempt, and becomes stale
   * if another page creates one first.
   */
  readonly lease: ChallengeAttemptLease;
  /** A visible, non-persistence notice when the browser refused storage. */
  readonly warning?: string;
}

export interface ChallengeAttemptWrite {
  /** `false` when the lease was dead or no longer current; nothing changed. */
  readonly applied: boolean;
  /** `true` on a rejected stale/dead lease. */
  readonly stale?: boolean;
  readonly persisted: boolean;
  readonly warning?: string;
  /** A visible notice when older attempts had to be removed to stay bounded. */
  readonly evictionNotice?: string;
  /** The renewed lease, only for an applied mutation. */
  readonly lease?: ChallengeAttemptLease;
  /** The store-owned retained state of this key after the mutation. */
  readonly state?: ChallengeAttemptState;
}

const MAX_ID = 160;
const MAX_PROJECT_ID = 1024;
const MAX_CHALLENGE_ID = 64;
const MAX_PART_ID = 128;
const MAX_SQL_DRAFTS = 64;
const MAX_ATTEMPTS = CHALLENGE_ATTEMPT_MAX_ATTEMPTS;
const MAX_BYTES = CHALLENGE_ATTEMPT_MAX_BYTES;
/**
 * Bound on the supporting tab metadata (tombstones of removals whose durable
 * delete was denied). The retained attempt state itself is bounded by
 * {@link MAX_ATTEMPTS}; write staleness does not live here at all, so letting a
 * tombstone expire can never grant an old caller write authority again. If
 * suppression cannot stay inside this bound, the realm becomes irreversibly
 * memory-only instead of forgetting a denied clear.
 */
const MAX_METADATA_KEYS = 4096;
const ATTEMPT_KEY_PREFIX = 'datatug.challenge.attempt.v1';

const encoder = new TextEncoder();
const GIT_COMMIT = /^[a-f0-9]{40}$/u;
const CONTENT_DIGEST = /^[a-f0-9]{64}$/u;
const CHALLENGE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/u;

/** Raised before any read/write when an identity or pin cannot form a unique key. */
export class ChallengeAttemptKeyError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = 'ChallengeAttemptKeyError';
  }
}

/**
 * A collision-free per-authority, per-pin session key. Every field is
 * percent-encoded before joining, so a `:` or `/` inside an id can never move
 * field boundaries; identifiers are rejected, never truncated. Keys are
 * bounded and carry no SQL.
 */
export function challengeAttemptStorageKey(
  identity: string,
  pins: ChallengeAttemptPins,
): string {
  assertIdentifier(identity, MAX_ID, 'identity');
  assertIdentifier(pins.projectId, MAX_PROJECT_ID, 'projectId');
  assertIdentifier(pins.challengeId, MAX_CHALLENGE_ID, 'challengeId');
  if (!CHALLENGE_ID.test(pins.challengeId)) {
    throw new ChallengeAttemptKeyError(
      `challengeId "${pins.challengeId}" is not a lowercase challenge slug`,
    );
  }
  if (
    !Number.isSafeInteger(pins.revision) ||
    pins.revision < 1 ||
    pins.revision > 1_000_000
  ) {
    throw new ChallengeAttemptKeyError(
      'revision must be a positive safe integer',
    );
  }
  if (!/^[a-f0-9]{64}$/u.test(pins.definitionDigest)) {
    throw new ChallengeAttemptKeyError(
      'definitionDigest must be exactly 64 lowercase hexadecimal characters',
    );
  }
  if (pins.projectPin.kind === 'git-commit') {
    if (!GIT_COMMIT.test(pins.projectPin.commit)) {
      throw new ChallengeAttemptKeyError(
        'a git-commit pin must be exactly 40 lowercase hexadecimal characters',
      );
    }
  } else if (
    pins.projectPin.kind !== 'content-digest' ||
    !CONTENT_DIGEST.test(pins.projectPin.digest)
  ) {
    throw new ChallengeAttemptKeyError(
      'a content-digest pin must be exactly 64 lowercase hexadecimal characters',
    );
  }
  const pin =
    pins.projectPin.kind === 'git-commit'
      ? `commit-${pins.projectPin.commit}`
      : `digest-${pins.projectPin.digest}`;
  return [
    ATTEMPT_KEY_PREFIX,
    encoded(identity),
    encoded(pins.projectId),
    encoded(pins.challengeId),
    String(pins.revision),
    pins.definitionDigest,
    pin,
  ].join('/');
}

function assertIdentifier(value: string, max: number, field: string): void {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value !== value.trim() ||
    value.length > max
  ) {
    throw new ChallengeAttemptKeyError(
      `${field} must be a non-empty string of at most ${String(max)} characters`,
    );
  }
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) {
      throw new ChallengeAttemptKeyError(
        `${field} must not contain control characters`,
      );
    }
  }
}

function encoded(value: string): string {
  try {
    return encodeURIComponent(value);
  } catch {
    throw new ChallengeAttemptKeyError('identity contains an invalid character');
  }
}

function samePins(a: ChallengeAttemptPins, b: ChallengeAttemptPins): boolean {
  return (
    a.projectId === b.projectId &&
    a.challengeId === b.challengeId &&
    a.revision === b.revision &&
    a.definitionDigest === b.definitionDigest &&
    a.projectPin.kind === b.projectPin.kind &&
    (a.projectPin.kind === 'git-commit'
      ? a.projectPin.commit === (b.projectPin as { commit?: string }).commit
      : a.projectPin.digest === (b.projectPin as { digest?: string }).digest)
  );
}

/**
 * One live revision of a key's retained state. The object identity is the
 * write authority: a lease names this cell and the revision it saw. Any
 * mutation bumps the revision (or revokes the cell), so every older lease is
 * dead and can never write again, even after the key has left the index and a
 * fresh cell occupies the same key.
 */
interface RevisionCell {
  readonly key: string;
  live: boolean;
  revision: number;
  raw: string;
}

interface LeaseRecord {
  readonly key: string;
  readonly cell?: RevisionCell;
  readonly revision: number;
  /**
   * The structural epoch this lease was issued in. Only a pending lease checks
   * it; a cell lease is fenced by the cell object and its revision.
   */
  readonly epoch: number;
  readonly pending: boolean;
}

/** Leases are opaque tokens; the record is held weakly so it dies with the caller. */
const leaseRecords = new WeakMap<object, LeaseRecord>();

interface TabState {
  /** The one live cell per retained key. Empty keys are never kept here. */
  readonly cells: Map<string, RevisionCell>;
  /** Keys whose in-memory value is newer than (or replaces) the durable value. */
  readonly dirty: Set<string>;
  /** Keys whose durable removal failed; durable content must never be read again. */
  readonly tombstones: Set<string>;
  /**
   * Monotonic structural epoch. Advanced by every retained-cell creation,
   * removal or replacement, and by every clear/identity purge even when nothing
   * was retained. A pending lease is valid only in the epoch it was issued in.
   */
  epoch: number;
  /**
   * Irreversible page-realm mode. Set once tombstones can no longer stay
   * bounded: durable reads/writes stop for every key, so older raw durable keys
   * whose suppression was dropped are never trusted again.
   */
  memoryOnly: boolean;
}

const tabStates = new WeakMap<Storage, TabState>();
const memoryOnlyTabState: TabState = {
  cells: new Map(),
  dirty: new Set(),
  tombstones: new Set(),
  epoch: 0,
  memoryOnly: false,
};

function tabStateFor(storage: Storage | undefined): TabState {
  if (storage === undefined) return memoryOnlyTabState;
  let state = tabStates.get(storage);
  if (state === undefined) {
    state = {
      cells: new Map(),
      dirty: new Set(),
      tombstones: new Set(),
      epoch: 0,
      memoryOnly: false,
    };
    tabStates.set(storage, state);
  }
  return state;
}

/**
 * Reads and writes one challenge's bounded state. Every refusal is explicit:
 * `undefined` storage, a thrown `getItem`/`setItem` (denial, quota) or an
 * oversized value falls back to per-tab memory and returns a warning the page
 * must show. A rejected/corrupt stored value is never trusted as progress.
 */
export class ChallengeAttemptStore {
  readonly #storage: Storage | undefined;
  readonly #tab: TabState;
  readonly #now: () => number;

  public constructor(
    storage: Storage | undefined = safeSessionStorage(),
    now: () => number = () => Date.now(),
  ) {
    this.#storage = storage;
    this.#tab = tabStateFor(storage);
    this.#now = now;
  }

  /**
   * Returns the current retained state and write authority for one key. The
   * lease is issued even for an empty key so the caller can start the first
   * attempt; a competing page's first attempt makes that lease stale.
   */
  public open(identity: string, pins: ChallengeAttemptPins): ChallengeAttemptRead {
    let key: string;
    try {
      key = challengeAttemptStorageKey(identity, pins);
    } catch (error) {
      return {
        warning: keyErrorMessage(error),
        lease: this.#issuePending('invalid'),
      };
    }
    const raw = this.#readRaw(key);
    if (raw.value === undefined) {
      return {
        ...(raw.warning === undefined ? {} : { warning: raw.warning }),
        lease: this.#issuePending(key),
      };
    }
    try {
      const parsed = parseAttemptState(raw.value);
      if (parsed === undefined) {
        this.#removeEntry(key);
        return {
          warning: CHALLENGE_ATTEMPT_MEMORY_WARNING,
          lease: this.#issuePending(key),
        };
      }
      if (parsed.identity !== identity || !samePins(parsed.pins, pins)) {
        // A copied or foreign value is not this caller's state and is never a
        // restore source. Remove it rather than letting it shadow this key.
        this.#removeEntry(key);
        return {
          ...(raw.warning === undefined ? {} : { warning: raw.warning }),
          lease: this.#issuePending(key),
        };
      }
      const cell = this.#ensureCell(key, raw.value);
      return {
        state: parsed,
        ...(raw.warning === undefined ? {} : { warning: raw.warning }),
        lease: this.#issueLease(cell),
      };
    } catch {
      this.#removeEntry(key);
      return {
        warning: CHALLENGE_ATTEMPT_MEMORY_WARNING,
        lease: this.#issuePending(key),
      };
    }
  }

  /**
   * Merges one active attempt update into the store-owned retained history.
   * Succeeds only for the live current lease; any other lease is stale and
   * changes nothing. The old attempt is located by id, never by timestamp.
   */
  public update(
    identity: string,
    pins: ChallengeAttemptPins,
    lease: ChallengeAttemptLease,
    attempt: ChallengeAttemptRecord,
  ): ChallengeAttemptWrite {
    const key = this.#keyOrUndefined(identity, pins);
    if (key === undefined) return staleWrite();
    const raw = this.#readRaw(key);
    if (raw.value === undefined) return staleWrite();
    const current = this.#resolveLease(key, lease);
    if (current === undefined || current === 'pending') return staleWrite();
    const parsed = this.#parseOwn(raw.value, identity, pins);
    if (parsed === undefined) return staleWrite();
    const attempts = dedupeAttempts(parsed.attempts, this.#now());
    const index = attempts.findIndex(
      (item) => item.attemptId === attempt.attemptId,
    );
    if (index < 0) {
      // The attempt this lease saw is no longer retained. Never re-add it.
      return staleWrite();
    }
    attempts[index] = boundAttempt(attempt, this.#now());
    return this.#commit(key, {
      ...parsed,
      attempts,
    });
  }

  /**
   * Creates a fresh attempt from the CURRENT retained history. Untimestamped
   * authority: a same-millisecond retry, a Reset after clear and a clock that
   * moved backwards are all valid when the lease is live and current.
   */
  public startAttempt(
    identity: string,
    pins: ChallengeAttemptPins,
    lease: ChallengeAttemptLease,
    attempt: ChallengeAttemptRecord,
  ): ChallengeAttemptWrite {
    const key = this.#keyOrUndefined(identity, pins);
    if (key === undefined) return staleWrite();
    const raw = this.#readRaw(key);
    const current = this.#resolveLease(key, lease);
    if (current === undefined) return staleWrite();
    let base: ChallengeAttemptState;
    if (current === 'pending') {
      // Another page may have created the first attempt since `open()`.
      if (raw.value !== undefined) return staleWrite();
      base = {
        version: CHALLENGE_ATTEMPT_STORAGE_VERSION,
        identity,
        pins,
        activeAttemptId: '',
        attempts: [],
      };
    } else {
      if (raw.value === undefined) return staleWrite();
      const parsed = this.#parseOwn(raw.value, identity, pins);
      if (parsed === undefined) return staleWrite();
      base = parsed;
    }
    const attempts = [
      boundAttempt(attempt, this.#now()),
      ...dedupeAttempts(base.attempts, this.#now()),
    ];
    return this.#commit(key, {
      version: CHALLENGE_ATTEMPT_STORAGE_VERSION,
      identity,
      pins,
      activeAttemptId: attempt.attemptId,
      attempts,
    });
  }

  public clear(identity: string, pins: ChallengeAttemptPins): void {
    const key = this.#keyOrUndefined(identity, pins);
    if (key === undefined) return;
    this.#removeEntry(key);
  }

  /**
   * Removes every retained attempt of one app identity (all challenges and
   * pins). A GitHub credential can be replaced or refused while the Firebase
   * uid stays the same; a previously opened private training attempt must not
   * survive under the same persisted key. Cached page/store instances share
   * the cells, tombstones and dirty set, so their dead leases cannot write the
   * cleared attempt back.
   */
  public clearIdentity(identity: string): void {
    let prefix: string;
    try {
      prefix = `${ATTEMPT_KEY_PREFIX}/${encoded(identity)}/`;
    } catch {
      return;
    }
    // The purge is structural even when this identity retained nothing (or has
    // no retained cells at all): every pending lease that predates it must die
    // so an old empty-key open cannot authorize a first write afterwards.
    this.#bumpEpoch();
    for (const key of this.#allKeys()) {
      if (key.startsWith(prefix)) this.#removeEntry(key);
    }
  }

  #keyOrUndefined(
    identity: string,
    pins: ChallengeAttemptPins,
  ): string | undefined {
    try {
      return challengeAttemptStorageKey(identity, pins);
    } catch {
      return undefined;
    }
  }

  #parseOwn(
    raw: string,
    identity: string,
    pins: ChallengeAttemptPins,
  ): ChallengeAttemptState | undefined {
    const parsed = parseAttemptState(raw);
    if (parsed === undefined) return undefined;
    return parsed.identity === identity && samePins(parsed.pins, pins)
      ? parsed
      : undefined;
  }

  #ensureCell(key: string, raw: string): RevisionCell {
    let cell = this.#tab.cells.get(key);
    if (cell === undefined) {
      cell = { key, live: true, revision: 1, raw };
      this.#tab.cells.set(key, cell);
      this.#bumpEpoch();
    } else if (cell.raw !== raw) {
      cell.raw = raw;
      cell.revision += 1;
      this.#bumpEpoch();
    }
    return cell;
  }

  #renewCell(key: string, raw: string): RevisionCell {
    const cell = this.#tab.cells.get(key);
    if (cell === undefined) {
      const created: RevisionCell = { key, live: true, revision: 1, raw };
      this.#tab.cells.set(key, created);
      this.#bumpEpoch();
      return created;
    }
    cell.raw = raw;
    cell.revision += 1;
    cell.live = true;
    return cell;
  }

  #issueLease(cell: RevisionCell): ChallengeAttemptLease {
    const token = Object.freeze({}) as unknown as ChallengeAttemptLease;
    leaseRecords.set(token, {
      key: cell.key,
      cell,
      revision: cell.revision,
      epoch: this.#tab.epoch,
      pending: false,
    });
    return token;
  }

  #issuePending(key: string): ChallengeAttemptLease {
    const token = Object.freeze({}) as unknown as ChallengeAttemptLease;
    leaseRecords.set(token, {
      key,
      revision: 0,
      epoch: this.#tab.epoch,
      pending: true,
    });
    return token;
  }

  #resolveLease(
    key: string,
    lease: ChallengeAttemptLease | undefined,
  ): RevisionCell | 'pending' | undefined {
    if (lease === undefined) return undefined;
    const record = leaseRecords.get(lease as unknown as object);
    if (record === undefined || record.key !== key) return undefined;
    if (record.pending) {
      // Absence alone is not authority. The key must also be structurally
      // unchanged since this lease was issued, so a competing first write that
      // is later cleared or evicted cannot make an old pending lease valid.
      return record.epoch === this.#tab.epoch && !this.#tab.cells.has(key)
        ? 'pending'
        : undefined;
    }
    const cell = record.cell;
    if (
      cell === undefined ||
      !cell.live ||
      this.#tab.cells.get(key) !== cell ||
      cell.revision !== record.revision
    ) {
      return undefined;
    }
    return cell;
  }

  #bumpEpoch(): void {
    this.#tab.epoch += 1;
  }

  /**
   * Bounds the current key together with every other retained key in this tab,
   * then persists the current cell and any other cell the eviction trimmed.
   * The current cell is renewed, so every lease issued before this write dies.
   */
  #commit(key: string, state: ChallengeAttemptState): ChallengeAttemptWrite {
    const now = this.#now();
    const attempts = dedupeAttempts(state.attempts, now);
    const others = this.#otherStates(key, now);
    const current: WorkingState = {
      key,
      state,
      attempts,
      activeId: resolveActiveId(state.activeAttemptId, attempts),
    };
    const evicted = new Set<string>();
    const trimmed = new Set<string>();

    // 20 retained attempts is a TAB-WIDE bound: every challenge in this tab
    // shares it. The current write keeps its own active attempt; the oldest
    // non-active attempts anywhere else go first, and the notice is explicit.
    let total =
      attempts.length +
      others.reduce((sum, entry) => sum + entry.attempts.length, 0);
    while (total > MAX_ATTEMPTS) {
      const oldest = oldestEvictable([current, ...others], evicted, key);
      if (oldest === undefined) break;
      const removed = removeAttempt(oldest.entry, oldest.index);
      total -= 1;
      if (removed !== undefined) evicted.add(removed.attemptId);
      trimmed.add(oldest.entry.key);
    }

    // Above the per-challenge byte ceiling, evict the oldest non-active history
    // first. The live editor text is never truncated: if the active draft alone
    // is too large it stays complete in memory with an explicit warning.
    let byteEvicted = false;
    let raw = serializeState(current);
    let bytes = encoder.encode(raw).byteLength;
    while (bytes > MAX_BYTES) {
      const oldest = oldestEvictable([current], evicted, key);
      if (oldest === undefined) break;
      const removed = removeAttempt(current, oldest.index);
      if (removed !== undefined) evicted.add(removed.attemptId);
      byteEvicted = true;
      raw = serializeState(current);
      bytes = encoder.encode(raw).byteLength;
    }

    for (const entry of others) {
      if (trimmed.has(entry.key)) this.#persistWorking(entry);
    }

    const evictionNotice =
      evicted.size > 0
        ? byteEvicted
          ? `Only the attempts that fit this tab's ${String(MAX_BYTES)}-byte limit are kept; the oldest history was removed.`
          : `Only the ${String(MAX_ATTEMPTS)} most recent attempts are kept on this tab; older attempts were removed.`
        : undefined;

    if (current.attempts.length === 0) {
      this.#removeEntry(key);
      return {
        applied: true,
        persisted: true,
        ...(evictionNotice === undefined ? {} : { evictionNotice }),
      };
    }

    const cell = this.#renewCell(key, raw);
    if (!this.#tab.memoryOnly) this.#tab.tombstones.delete(key);
    if (bytes > MAX_BYTES) {
      // Preserve the full live SQL in memory only; never persist a truncation.
      this.#tab.dirty.add(key);
      return {
        applied: true,
        persisted: false,
        warning: `This challenge's live SQL is larger than the ${String(MAX_BYTES)}-byte tab limit. It is kept complete on this page only and will not survive a reload.`,
        ...(evictionNotice === undefined ? {} : { evictionNotice }),
        lease: this.#issueLease(cell),
        state: stateForEntry(current),
      };
    }
    const written = this.#persistCell(cell);
    return {
      applied: true,
      persisted: written.persisted,
      ...(written.warning === undefined ? {} : { warning: written.warning }),
      ...(evictionNotice === undefined ? {} : { evictionNotice }),
      lease: this.#issueLease(cell),
      state: stateForEntry(current),
    };
  }

  #otherStates(currentKey: string, now: number): WorkingState[] {
    const entries: WorkingState[] = [];
    for (const key of this.#keys()) {
      if (key === currentKey) continue;
      const raw = this.#readRaw(key);
      if (raw.value === undefined) continue;
      const parsed = parseAttemptState(raw.value);
      if (parsed === undefined) {
        // A corrupt or empty entry is not progress. Remove it instead of
        // carrying an unusable serialized value in shared memory forever.
        this.#removeEntry(key);
        continue;
      }
      const attempts = dedupeAttempts(parsed.attempts, now);
      if (attempts.length === 0) {
        this.#removeEntry(key);
        continue;
      }
      entries.push({
        key,
        state: parsed,
        attempts,
        activeId: resolveActiveId(parsed.activeAttemptId, attempts),
      });
    }
    return entries;
  }

  /** Persists a trimmed non-current entry; dereferences (revokes) it when empty. */
  #persistWorking(entry: WorkingState): void {
    if (entry.attempts.length === 0) {
      // Fully evicted: remove the entry and revoke its cell instead of keeping
      // an empty serialized state or a reusable revision.
      this.#removeEntry(entry.key);
      return;
    }
    const raw = serializeState(entry);
    const bytes = encoder.encode(raw).byteLength;
    const cell = this.#renewCell(entry.key, raw);
    if (bytes > MAX_BYTES) {
      // Never truncate: keep the complete value in memory for this tab.
      this.#tab.dirty.add(entry.key);
      return;
    }
    const written = this.#persistCell(cell);
    if (!written.persisted) this.#tab.dirty.add(entry.key);
  }

  /** Drops one entry from memory and storage; a denied remove leaves a tombstone. */
  #removeEntry(key: string): void {
    this.#bumpEpoch();
    const cell = this.#tab.cells.get(key);
    if (cell !== undefined) {
      // The cached caller keeps its lease, but the cell is dead forever.
      cell.live = false;
      this.#tab.cells.delete(key);
    }
    this.#tab.dirty.delete(key);
    if (this.#tab.memoryOnly || this.#storage === undefined) {
      this.#suppress(key);
      return;
    }
    try {
      this.#storage.removeItem(key);
      this.#tab.tombstones.delete(key);
    } catch {
      // A denied clear cannot be confirmed. The tombstone is what stops any
      // later read (or another cached page) from resurrecting the old value.
      this.#suppress(key);
    }
  }

  /**
   * Records that one key's durable value must never be read again. Suppression
   * stays bounded: when the set is full the whole realm becomes irreversibly
   * memory-only instead of dropping a tombstone and re-trusting older raw
   * durable data. In memory-only mode every read is already blocked, so the
   * frozen set needs no further entries.
   */
  #suppress(key: string): void {
    if (this.#tab.memoryOnly) return;
    if (this.#tab.tombstones.has(key)) return;
    if (this.#tab.tombstones.size >= MAX_METADATA_KEYS) {
      this.#tab.memoryOnly = true;
      return;
    }
    this.#tab.tombstones.add(key);
  }

  #allKeys(): string[] {
    const keys = new Set<string>(this.#tab.cells.keys());
    if (!this.#tab.memoryOnly && this.#storage !== undefined) {
      try {
        for (let index = 0; index < this.#storage.length; index += 1) {
          const key = this.#storage.key(index);
          if (key !== null) keys.add(key);
        }
      } catch {
        // A denied enumeration still leaves the shared cell index readable.
      }
    }
    return [...keys].filter((key) => key.startsWith(`${ATTEMPT_KEY_PREFIX}/`));
  }

  #keys(): string[] {
    return this.#allKeys().filter((key) => !this.#tab.tombstones.has(key));
  }

  #readRaw(key: string): { readonly value?: string; readonly warning?: string } {
    const cell = this.#tab.cells.get(key);
    if (this.#tab.memoryOnly) {
      // Suppression can no longer be proven for every cleared key, so no raw
      // durable value is trusted in this realm again. Retained memory only, and
      // the visible non-persistence warning even for a suppressed key.
      return cell === undefined
        ? { warning: CHALLENGE_ATTEMPT_MEMORY_WARNING }
        : { value: cell.raw, warning: CHALLENGE_ATTEMPT_MEMORY_WARNING };
    }
    if (this.#tab.tombstones.has(key)) return {};
    if (cell !== undefined && this.#tab.dirty.has(key)) {
      return { value: cell.raw, warning: CHALLENGE_ATTEMPT_MEMORY_WARNING };
    }
    try {
      if (this.#storage === undefined) {
        return cell === undefined
          ? {}
          : { value: cell.raw, warning: CHALLENGE_ATTEMPT_MEMORY_WARNING };
      }
      const value = this.#storage.getItem(key);
      if (value === null) {
        // A healthy storage that no longer holds the key is authoritative:
        // revoke any in-memory cell so an old lease can never write again.
        if (cell !== undefined) {
          cell.live = false;
          this.#tab.cells.delete(key);
          this.#tab.dirty.delete(key);
          this.#bumpEpoch();
        }
        return {};
      }
      if (cell !== undefined && cell.raw !== value) {
        // A write reached storage without going through this tab state (for
        // example a legacy value). Republish it and stale every older lease.
        cell.raw = value;
        cell.revision += 1;
        this.#bumpEpoch();
      }
      return { value };
    } catch {
      return cell === undefined
        ? { warning: CHALLENGE_ATTEMPT_MEMORY_WARNING }
        : { value: cell.raw, warning: CHALLENGE_ATTEMPT_MEMORY_WARNING };
    }
  }

  #persistCell(cell: RevisionCell): {
    readonly persisted: boolean;
    readonly warning?: string;
  } {
    try {
      if (this.#tab.memoryOnly || this.#storage === undefined) {
        this.#tab.dirty.add(cell.key);
        return { persisted: false, warning: CHALLENGE_ATTEMPT_MEMORY_WARNING };
      }
      this.#storage.setItem(cell.key, cell.raw);
      this.#tab.dirty.delete(cell.key);
      return { persisted: true };
    } catch {
      // Memory is authoritative until a current successful write: a stale
      // durable value must never win over the newer in-memory attempt.
      this.#tab.dirty.add(cell.key);
      return { persisted: false, warning: CHALLENGE_ATTEMPT_MEMORY_WARNING };
    }
  }
}

function staleWrite(): ChallengeAttemptWrite {
  // A stale update changes nothing: no removal, no eviction, no persistence.
  return { applied: false, stale: true, persisted: false };
}

interface WorkingState {
  readonly key: string;
  readonly state: ChallengeAttemptState;
  attempts: ChallengeAttemptRecord[];
  activeId: string;
}

function serializeState(entry: WorkingState): string {
  return JSON.stringify(stateForEntry(entry));
}

function stateForEntry(entry: WorkingState): ChallengeAttemptState {
  return {
    ...entry.state,
    activeAttemptId: entry.activeId,
    attempts: entry.attempts,
  };
}

function dedupeAttempts(
  attempts: readonly ChallengeAttemptRecord[],
  now: number,
): ChallengeAttemptRecord[] {
  const seen = new Set<string>();
  const result: ChallengeAttemptRecord[] = [];
  for (const attempt of attempts) {
    const boundedAttempt = boundAttempt(attempt, now);
    if (seen.has(boundedAttempt.attemptId)) continue;
    seen.add(boundedAttempt.attemptId);
    result.push(boundedAttempt);
  }
  return result;
}

function resolveActiveId(
  requested: string,
  attempts: readonly ChallengeAttemptRecord[],
): string {
  if (attempts.some((attempt) => attempt.attemptId === requested))
    return requested;
  return attempts[0]?.attemptId ?? '';
}

interface Eviction {
  readonly entry: WorkingState;
  readonly index: number;
  readonly attemptId: string;
}

/** Oldest non-active attempt; another key's active draft is the last resort. */
function oldestEvictable(
  entries: readonly WorkingState[],
  alreadyEvicted: ReadonlySet<string>,
  currentKey: string,
): Eviction | undefined {
  let candidate: Eviction | undefined;
  let foreignActive: Eviction | undefined;
  for (const entry of entries) {
    for (let index = 0; index < entry.attempts.length; index += 1) {
      const attempt = entry.attempts[index];
      if (alreadyEvicted.has(attempt.attemptId)) continue;
      const active = attempt.attemptId === entry.activeId;
      const eviction = { entry, index, attemptId: attempt.attemptId };
      if (!active) {
        if (
          candidate === undefined ||
          attempt.createdAt <
            candidate.entry.attempts[candidate.index].createdAt ||
          (attempt.createdAt ===
            candidate.entry.attempts[candidate.index].createdAt &&
            entry.key < candidate.entry.key)
        ) {
          candidate = eviction;
        }
      } else if (entry.key !== currentKey) {
        if (
          foreignActive === undefined ||
          attempt.createdAt <
            foreignActive.entry.attempts[foreignActive.index].createdAt
        ) {
          foreignActive = eviction;
        }
      }
    }
  }
  return candidate ?? foreignActive;
}

function removeAttempt(
  entry: WorkingState,
  index: number,
): ChallengeAttemptRecord | undefined {
  const [removed] = entry.attempts.splice(index, 1);
  if (removed !== undefined && removed.attemptId === entry.activeId) {
    entry.activeId = entry.attempts[0]?.attemptId ?? '';
  }
  return removed;
}

function boundAttempt(
  attempt: ChallengeAttemptRecord,
  now: number,
): ChallengeAttemptRecord {
  const drafts = boundedSqlDrafts(attempt.sqlDrafts);
  const active =
    typeof attempt.activeSqlPartId === 'string' &&
    drafts !== undefined &&
    Object.prototype.hasOwnProperty.call(drafts, attempt.activeSqlPartId)
      ? attempt.activeSqlPartId
      : undefined;
  return {
    attemptId: attempt.attemptId,
    ...(attempt.mode === 'timed' || attempt.mode === 'untimed'
      ? { mode: attempt.mode }
      : {}),
    started: attempt.started === true,
    timingResumed: attempt.timingResumed === true,
    editorSql: typeof attempt.editorSql === 'string' ? attempt.editorSql : '',
    ...(drafts === undefined ? {} : { sqlDrafts: drafts }),
    ...(active === undefined ? {} : { activeSqlPartId: active }),
    hintsRevealed: clampInt(attempt.hintsRevealed, 0, 1_000),
    revealed: attempt.revealed === true,
    retries: clampInt(attempt.retries, 0, 1_000),
    completed: attempt.completed === true,
    createdAt: finite(attempt.createdAt, now),
    updatedAt: finite(attempt.updatedAt, now),
  };
}

/** Only editor text keyed by a bounded, control-free declared-part id. */
function boundedSqlDrafts(
  drafts: unknown,
): Readonly<Record<string, string>> | undefined {
  if (typeof drafts !== 'object' || drafts === null || Array.isArray(drafts))
    return undefined;
  const result: Record<string, string> = {};
  let count = 0;
  for (const [id, text] of Object.entries(drafts)) {
    if (count >= MAX_SQL_DRAFTS) break;
    if (
      typeof id !== 'string' ||
      id.length === 0 ||
      id.length > MAX_PART_ID ||
      id !== id.trim() ||
      typeof text !== 'string'
    )
      continue;
    let safe = true;
    for (let index = 0; index < id.length; index += 1) {
      const code = id.charCodeAt(index);
      if (code < 0x20 || code === 0x7f) {
        safe = false;
        break;
      }
    }
    if (!safe) continue;
    result[id] = text;
    count += 1;
  }
  return count === 0 ? undefined : result;
}

function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value
    : fallback;
}

function clampInt(value: unknown, min: number, max: number): number {
  return typeof value === 'number' && Number.isSafeInteger(value)
    ? Math.min(Math.max(value, min), max)
    : min;
}

function keyErrorMessage(error: unknown): string {
  return error instanceof Error
    ? `Challenge progress cannot be stored for this address: ${error.message}`
    : 'Challenge progress cannot be stored for this address.';
}

function parseAttemptState(raw: string): ChallengeAttemptState | undefined {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return undefined;
  const state = value as Record<string, unknown>;
  if (state['version'] !== CHALLENGE_ATTEMPT_STORAGE_VERSION)
    return undefined;
  if (
    typeof state['identity'] !== 'string' ||
    typeof state['activeAttemptId'] !== 'string' ||
    !Array.isArray(state['attempts']) ||
    state['attempts'].length > MAX_ATTEMPTS
  )
    return undefined;
  const pins = parsePins(state['pins']);
  if (pins === undefined) return undefined;
  const attempts: ChallengeAttemptRecord[] = [];
  for (const item of state['attempts']) {
    if (typeof item !== 'object' || item === null || Array.isArray(item))
      return undefined;
    const attempt = item as Record<string, unknown>;
    if (typeof attempt['attemptId'] !== 'string') return undefined;
    if (typeof attempt['editorSql'] !== 'string') return undefined;
    const drafts = boundedSqlDrafts(attempt['sqlDrafts']);
    const activeSqlPartId =
      typeof attempt['activeSqlPartId'] === 'string' &&
      drafts !== undefined &&
      Object.prototype.hasOwnProperty.call(
        drafts,
        attempt['activeSqlPartId'],
      )
        ? attempt['activeSqlPartId']
        : undefined;
    attempts.push({
      attemptId: attempt['attemptId'],
      ...(attempt['mode'] === 'timed' || attempt['mode'] === 'untimed'
        ? { mode: attempt['mode'] }
        : {}),
      started: attempt['started'] === true,
      timingResumed: attempt['timingResumed'] === true,
      editorSql: attempt['editorSql'],
      ...(drafts === undefined ? {} : { sqlDrafts: drafts }),
      ...(activeSqlPartId === undefined ? {} : { activeSqlPartId }),
      hintsRevealed: clampInt(attempt['hintsRevealed'], 0, 1_000),
      revealed: attempt['revealed'] === true,
      retries: clampInt(attempt['retries'], 0, 1_000),
      completed: attempt['completed'] === true,
      createdAt: finite(attempt['createdAt'], 0),
      updatedAt: finite(attempt['updatedAt'], 0),
    });
  }
  if (
    attempts.length === 0 ||
    !attempts.some((attempt) => attempt.attemptId === state['activeAttemptId'])
  )
    return undefined;
  return {
    version: CHALLENGE_ATTEMPT_STORAGE_VERSION,
    identity: state['identity'],
    pins,
    activeAttemptId: state['activeAttemptId'],
    attempts,
  };
}

function parsePins(value: unknown): ChallengeAttemptPins | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return undefined;
  const pins = value as Record<string, unknown>;
  if (
    typeof pins['projectId'] !== 'string' ||
    typeof pins['challengeId'] !== 'string' ||
    typeof pins['revision'] !== 'number' ||
    !Number.isSafeInteger(pins['revision']) ||
    typeof pins['definitionDigest'] !== 'string'
  )
    return undefined;
  const pin = pins['projectPin'];
  if (typeof pin !== 'object' || pin === null || Array.isArray(pin))
    return undefined;
  const projectPin = pin as Record<string, unknown>;
  if (
    projectPin['kind'] === 'git-commit' &&
    typeof projectPin['commit'] === 'string' &&
    GIT_COMMIT.test(projectPin['commit'])
  ) {
    return {
      projectId: pins['projectId'],
      projectPin: { kind: 'git-commit', commit: projectPin['commit'] },
      challengeId: pins['challengeId'],
      revision: pins['revision'],
      definitionDigest: pins['definitionDigest'],
    };
  }
  if (
    projectPin['kind'] === 'content-digest' &&
    typeof projectPin['digest'] === 'string' &&
    CONTENT_DIGEST.test(projectPin['digest'])
  ) {
    return {
      projectId: pins['projectId'],
      projectPin: { kind: 'content-digest', digest: projectPin['digest'] },
      challengeId: pins['challengeId'],
      revision: pins['revision'],
      definitionDigest: pins['definitionDigest'],
    };
  }
  return undefined;
}

function safeSessionStorage(): Storage | undefined {
  try {
    return globalThis.sessionStorage;
  } catch {
    return undefined;
  }
}
