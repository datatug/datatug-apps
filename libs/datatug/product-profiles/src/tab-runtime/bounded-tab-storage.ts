/**
 * One bounded, tab-only string store shared by the board tutorial and the
 * walkthrough state.
 *
 * This module is framework-free: it knows a three-method storage port, never
 * `Storage`, `window`, `localStorage`, Angular or any network transport. The
 * browser acquisition stays with the caller (`TutorialBoardSession.openBrowser`
 * today), so a pure consumer can pass a test double instead. A port may also
 * expose the browser's bounded `length`/`key(i)` enumeration; the store then
 * discovers legacy records that predate its own namespace index.
 *
 * The store is deliberately narrow. It stores opaque strings, bounds each
 * value, the namespace's records/metadata/generations and the number and text
 * of admitted namespaces, and makes every refusal explicit. It never truncates
 * a value and never clears another namespace or another caller's keys.
 *
 * Failure policy (the lessons of the challenge attempt store, without its
 * leases or challenge authority):
 *
 * - A denied read falls back to this tab's memory copy.
 * - A denied/quota write keeps the newer value in memory and never lets the
 *   older durable value win while this tab realm is alive.
 * - A denied removal records a per-record tombstone, so the old durable value
 *   is never read again. Tombstones are never forgotten: when their bound is
 *   exhausted the removal is refused instead of poisoning or clearing another
 *   project, walkthrough or namespace.
 * - Unreadable, oversized or over-bound namespace metadata stops *durable
 *   admission* for that namespace, but it does not hide individual durable
 *   values: reads keep working and new values are kept in memory with an
 *   explicit warning.
 * - A removal loads and validates the namespace's durable accounting before it
 *   mutates anything, so it never replaces another owner's index with an empty
 *   one. When that accounting cannot be trusted, the durable value is removed
 *   but the index is left untouched and the metadata failure is reported.
 * - A memory budget that cannot admit another clean copy still reports the
 *   durable value (read-through), so an unrelated owner never looks like fresh
 *   missing data merely because another record filled the cache.
 * - Constructor limits must be finite safe integers inside their documented
 *   per-field ranges. Invalid configuration is rejected before any namespace
 *   state is created or admitted instead of silently disabling a bound.
 *
 * Stale-writer revocation:
 *
 * - `acquireGeneration` assigns a monotonic logical generation to a key in the
 *   shared realm. `writeIfGeneration` only applies when the generation is
 *   still current. A reset, removal, migration or sibling write advances the
 *   generation, so an older handle is refused instead of restoring superseded
 *   content. The clock is a counter, never a wall clock.
 * - The generation ledger is bounded by `maxGenerations`. Evicting its oldest
 *   entry can only cause a conservative `stale` refusal, never acceptance of
 *   an old write.
 * - The namespace registry itself is bounded; at the bound new admission is
 *   refused rather than evicting a namespace whose tombstones or generations
 *   still protect live handles.
 */

/** The only storage surface this module needs. `sessionStorage` satisfies it structurally. */
export interface TabStoragePort {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface BoundedTabLimits {
  /**
   * Largest single value, in UTF-8 bytes. A safe integer in
   * `0..Number.MAX_SAFE_INTEGER`; `0` admits only empty values.
   */
  readonly maxValueBytes: number;
  /**
   * Largest number of records in one namespace. A safe integer in
   * `0..Number.MAX_SAFE_INTEGER`; `0` admits no records.
   */
  readonly maxEntries: number;
  /**
   * Largest total UTF-8 value bytes in one namespace. A safe integer in
   * `0..Number.MAX_SAFE_INTEGER`; `0` admits only empty values.
   */
  readonly maxTotalBytes: number;
  /**
   * Largest number of denied-removal tombstones kept before a removal is
   * refused. A safe integer in `0..Number.MAX_SAFE_INTEGER`; `0` refuses every
   * denied removal.
   */
  readonly maxTombstones: number;
  /**
   * Largest storage-key length, in UTF-16 code units. A safe integer in
   * `0..Number.MAX_SAFE_INTEGER`; `0` admits no keys.
   */
  readonly maxKeyChars: number;
  /**
   * Largest serialized namespace index, in UTF-8 bytes. A safe integer in
   * `0..Number.MAX_SAFE_INTEGER`; `0` admits no index metadata, so writes are
   * refused with `metadata-budget` rather than kept in memory.
   */
  readonly maxMetadataBytes: number;
  /**
   * Largest number of logical write generations retained by one realm. A safe
   * integer in `1..Number.MAX_SAFE_INTEGER`; the ledger always needs one slot.
   */
  readonly maxGenerations: number;
  /**
   * Largest namespace string, in UTF-8 bytes. A safe integer in
   * `1..Number.MAX_SAFE_INTEGER`; an admitted namespace is never empty.
   */
  readonly maxNamespaceBytes: number;
}

export const DEFAULT_BOUNDED_TAB_LIMITS: BoundedTabLimits = Object.freeze({
  maxValueBytes: 16_384,
  maxEntries: 64,
  maxTotalBytes: 256 * 1024,
  maxTombstones: 256,
  maxKeyChars: 1_024,
  maxMetadataBytes: 32 * 1024,
  maxGenerations: 256,
  maxNamespaceBytes: 4_096,
});

/**
 * Hard tab-realm registry bounds. Every distinct namespace keeps its cells,
 * tombstones and generations; it is never evicted to admit a new namespace
 * because dropping revocation metadata could revive a stale durable value.
 */
export const MAX_BOUNDED_TAB_NAMESPACES = 256;
export const MAX_BOUNDED_TAB_NAMESPACE_BYTES = 64 * 1024;
/** Largest number of storage keys inspected by one legacy discovery. */
export const MAX_LEGACY_DISCOVERY_KEYS = 4_096;

export const BOUNDED_TAB_MEMORY_WARNING =
  'This browser will not keep this tab state after a reload (session storage is unavailable, full or denied).';
export const BOUNDED_TAB_METADATA_WARNING =
  'This browser session cannot bound further state safely; new changes are kept in memory only.';
export const BOUNDED_TAB_SUPPRESSION_WARNING =
  'This browser refused a tab-state removal and its safe-removal budget is exhausted; the record was left unchanged.';

export type BoundedTabWriteReason =
  | 'invalid-key'
  | 'value-too-large'
  | 'capacity'
  | 'metadata-budget'
  | 'metadata-untrusted'
  | 'stale';

export type BoundedTabRemoveReason = 'suppression-budget' | 'invalid-key';

export interface BoundedTabWriteResult {
  /** The live in-memory value was updated. */
  readonly applied: boolean;
  /** The value was also written to durable tab storage. */
  readonly persisted: boolean;
  readonly reason?: BoundedTabWriteReason;
  /** Live clean values dropped to stay inside the memory bound. */
  readonly evicted: readonly string[];
  readonly warning?: string;
}

export interface BoundedTabGenerationWriteResult extends BoundedTabWriteResult {
  /** The new logical generation when the write was applied. */
  readonly generation?: number;
}

export interface BoundedTabReadResult {
  readonly found: boolean;
  readonly value?: string;
  /** A stored value larger than the configured bound was not loaded. */
  readonly oversized?: boolean;
  readonly warning?: string;
}

export interface BoundedTabRemoveResult {
  /** The value is gone from this realm (durably, or suppressed from durable reads). */
  readonly removed: boolean;
  readonly persisted: boolean;
  readonly reason?: BoundedTabRemoveReason;
  readonly warning?: string;
}

interface Cell {
  raw: string;
  bytes: number;
  /** A newer value exists only in this realm's memory. */
  dirty: boolean;
  touched: number;
}

interface IndexEntry {
  readonly key: string;
  readonly bytes: number;
}

interface GenerationEntry {
  value: number;
  touched: number;
}

interface Realm {
  readonly limits: BoundedTabLimits;
  readonly cells: Map<string, Cell>;
  readonly tombstones: Set<string>;
  readonly generations: Map<string, GenerationEntry>;
  /** Monotonic clock for logical write generations. */
  generationClock: number;
  generationTouch: number;
  /** Monotonic clock for memory-cell recency. */
  touch: number;
  /** The namespace index was validated and may be used/persisted. */
  metadataTrusted: boolean;
  /** Loaded lazily from durable metadata; `undefined` means not read yet. */
  index?: Map<string, number>;
}

interface PortRegistry {
  readonly realms: Map<string, Realm>;
  bytes: number;
}

const realmsByPort = new WeakMap<object, PortRegistry>();
const realmsWithoutPort: PortRegistry = { realms: new Map(), bytes: 0 };

function registryFor(storage: TabStoragePort | undefined): PortRegistry {
  if (storage === undefined) return realmsWithoutPort;
  let registry = realmsByPort.get(storage);
  if (registry === undefined) {
    registry = { realms: new Map(), bytes: 0 };
    realmsByPort.set(storage, registry);
  }
  return registry;
}

function sameLimits(
  left: BoundedTabLimits,
  right: BoundedTabLimits,
): boolean {
  return (
    left.maxValueBytes === right.maxValueBytes &&
    left.maxEntries === right.maxEntries &&
    left.maxTotalBytes === right.maxTotalBytes &&
    left.maxTombstones === right.maxTombstones &&
    left.maxKeyChars === right.maxKeyChars &&
    left.maxMetadataBytes === right.maxMetadataBytes &&
    left.maxGenerations === right.maxGenerations &&
    left.maxNamespaceBytes === right.maxNamespaceBytes
  );
}

/**
 * Rejects a limit that would make a comparison false or meaningless instead of
 * silently falling back to a permissive default. `Number.isSafeInteger` also
 * excludes `NaN`, both infinities and fractional values.
 */
function checkedLimit(
  field: keyof BoundedTabLimits,
  value: number,
  minimum: number,
): number {
  if (!Number.isSafeInteger(value) || value < minimum)
    throw new Error(
      `Bounded tab storage limit ${field} must be a safe integer between ${String(minimum)} and ${String(Number.MAX_SAFE_INTEGER)}.`,
    );
  return value;
}

function realmFor(
  storage: TabStoragePort | undefined,
  namespace: string,
  limits: BoundedTabLimits,
): Realm {
  const namespaceBytes = utf8ByteLength(namespace);
  if (namespaceBytes > limits.maxNamespaceBytes)
    throw new Error(
      'Bounded tab storage namespace is larger than the admitted namespace bound.',
    );
  const registry = registryFor(storage);
  const existing = registry.realms.get(namespace);
  if (existing !== undefined) {
    if (!sameLimits(existing.limits, limits))
      throw new Error(
        'Bounded tab storage limits for a shared namespace must stay identical.',
      );
    return existing;
  }
  if (
    registry.realms.size >= MAX_BOUNDED_TAB_NAMESPACES ||
    registry.bytes + namespaceBytes > MAX_BOUNDED_TAB_NAMESPACE_BYTES
  )
    throw new Error(
      'Bounded tab storage namespace admission limit reached for this tab.',
    );
  const realm: Realm = {
    limits,
    cells: new Map(),
    tombstones: new Set(),
    generations: new Map(),
    generationClock: 0,
    generationTouch: 0,
    touch: 0,
    metadataTrusted: true,
  };
  registry.realms.set(namespace, realm);
  registry.bytes += namespaceBytes;
  return realm;
}

/** UTF-8 byte length without depending on a DOM/Node `TextEncoder`. */
export function utf8ByteLength(value: string): number {
  let bytes = 0;
  for (let index = 0; index < value.length; index += 1) {
    const unit = value.charCodeAt(index);
    if (unit < 0x80) {
      bytes += 1;
    } else if (unit < 0x800) {
      bytes += 2;
    } else if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        index += 1;
      } else {
        // TextEncoder encodes a lone surrogate as U+FFFD (three bytes).
        bytes += 3;
      }
    } else if (unit >= 0xdc00 && unit <= 0xdfff) {
      bytes += 3;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

function indexStorageKey(namespace: string): string {
  // NUL cannot occur in the JSON-array keys this workspace stores, so the
  // metadata record cannot collide with an owner's value.
  return `${namespace}\u0000index`;
}

/**
 * Every owner key in this module is a JSON array whose first element is the
 * namespace. This is also how legacy board records were written before the
 * index existed, so the quoted first element is a safe discovery prefix.
 */
function namespaceKeyPrefix(namespace: string): string {
  return JSON.stringify([namespace]).slice(0, -1);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isEnumerableStorage(
  storage: TabStoragePort,
): storage is TabStoragePort & {
  readonly length: number;
  key(index: number): string | null;
} {
  try {
    const candidate = storage as TabStoragePort & {
      readonly length?: unknown;
      key?: unknown;
    };
    return (
      typeof candidate.length === 'number' &&
      typeof candidate.key === 'function'
    );
  } catch {
    return false;
  }
}

/**
 * A namespace-scoped bounded store over one tab storage port. Two instances
 * created for the same port and namespace share their live realm (cells,
 * tombstones, generations and metadata trust); different namespaces and
 * different ports never affect each other's bounds or failure state. The
 * caller supplies the already-namespaced storage key, because the board
 * tutorial's key encoding is part of its persisted contract.
 */
export class BoundedTabStore {
  readonly limits: BoundedTabLimits;
  readonly #storage: TabStoragePort | undefined;
  readonly #namespace: string;
  readonly #realm: Realm;

  constructor(
    storage: TabStoragePort | undefined,
    options: {
      readonly namespace: string;
      readonly limits?: Partial<BoundedTabLimits>;
    },
  ) {
    if (!options.namespace)
      throw new Error('A bounded tab store needs a namespace.');
    this.#storage = storage;
    this.#namespace = options.namespace;
    const overrides = options.limits ?? {};
    // Validate every resolved value before `realmFor` creates or joins a realm,
    // so a rejected configuration consumes no namespace slot or text budget.
    this.limits = Object.freeze({
      maxValueBytes: checkedLimit(
        'maxValueBytes',
        overrides.maxValueBytes ?? DEFAULT_BOUNDED_TAB_LIMITS.maxValueBytes,
        0,
      ),
      maxEntries: checkedLimit(
        'maxEntries',
        overrides.maxEntries ?? DEFAULT_BOUNDED_TAB_LIMITS.maxEntries,
        0,
      ),
      maxTotalBytes: checkedLimit(
        'maxTotalBytes',
        overrides.maxTotalBytes ?? DEFAULT_BOUNDED_TAB_LIMITS.maxTotalBytes,
        0,
      ),
      maxTombstones: checkedLimit(
        'maxTombstones',
        overrides.maxTombstones ?? DEFAULT_BOUNDED_TAB_LIMITS.maxTombstones,
        0,
      ),
      maxKeyChars: checkedLimit(
        'maxKeyChars',
        overrides.maxKeyChars ?? DEFAULT_BOUNDED_TAB_LIMITS.maxKeyChars,
        0,
      ),
      maxMetadataBytes: checkedLimit(
        'maxMetadataBytes',
        overrides.maxMetadataBytes ??
          DEFAULT_BOUNDED_TAB_LIMITS.maxMetadataBytes,
        0,
      ),
      maxGenerations: checkedLimit(
        'maxGenerations',
        overrides.maxGenerations ?? DEFAULT_BOUNDED_TAB_LIMITS.maxGenerations,
        1,
      ),
      maxNamespaceBytes: checkedLimit(
        'maxNamespaceBytes',
        overrides.maxNamespaceBytes ??
          DEFAULT_BOUNDED_TAB_LIMITS.maxNamespaceBytes,
        1,
      ),
    });
    this.#realm = realmFor(storage, options.namespace, this.limits);
  }

  /** Namespace metadata was admitted; durable writes may use its index. */
  get metadataTrusted(): boolean {
    return this.#realm.metadataTrusted;
  }

  read(key: string): BoundedTabReadResult {
    if (!this.#validKey(key)) return { found: false };
    const realm = this.#realm;
    const cell = realm.cells.get(key);
    if (realm.tombstones.has(key))
      return this.#storage === undefined
        ? { found: false, warning: BOUNDED_TAB_MEMORY_WARNING }
        : { found: false };
    if (cell?.dirty) {
      this.#touch(key, cell);
      return {
        found: true,
        value: cell.raw,
        warning: BOUNDED_TAB_MEMORY_WARNING,
      };
    }
    if (this.#storage === undefined) {
      this.#touch(key, cell);
      return cell === undefined
        ? { found: false, warning: BOUNDED_TAB_MEMORY_WARNING }
        : {
            found: true,
            value: cell.raw,
            warning: BOUNDED_TAB_MEMORY_WARNING,
          };
    }
    let raw: string | null;
    try {
      raw = this.#storage.getItem(key);
    } catch {
      this.#touch(key, cell);
      return cell === undefined
        ? { found: false, warning: BOUNDED_TAB_MEMORY_WARNING }
        : {
            found: true,
            value: cell.raw,
            warning: BOUNDED_TAB_MEMORY_WARNING,
          };
    }
    if (raw === null) {
      // A healthy durable store that no longer has this key is authoritative:
      // drop a stale memory cell so it cannot come back later.
      if (cell !== undefined) {
        realm.cells.delete(key);
        this.#dropIndexEntry(key);
      }
      return { found: false };
    }
    const bytes = utf8ByteLength(raw);
    if (bytes > this.limits.maxValueBytes) {
      // Never load an unbounded value into memory. The owner sees "missing"
      // and decides whether to clear it, exactly like malformed content.
      return { found: false, oversized: true };
    }
    const reserved = this.#reserveMemory(key, bytes);
    if (reserved === undefined) {
      // The cache is full of newer in-memory-only values. Report the durable
      // value without retaining it: an untouched owner must not look missing.
      this.#touch(key, cell);
      return { found: true, value: raw };
    }
    if (cell === undefined) {
      realm.cells.set(key, { raw, bytes, dirty: false, touched: 0 });
    } else {
      // Another page/legacy writer changed the durable value; it is newer than
      // any clean memory copy. A dirty cell still wins (see above).
      realm.cells.set(key, { raw, bytes, dirty: false, touched: cell.touched });
    }
    this.#touch(key, realm.cells.get(key));
    return { found: true, value: raw };
  }

  write(key: string, value: string): BoundedTabWriteResult {
    return this.#writeInternal(key, value);
  }

  /**
   * Applies a write only when the key's logical generation is still current.
   * A refused stale write leaves both durable and retained state untouched.
   */
  writeIfGeneration(
    key: string,
    value: string,
    expected: number,
  ): BoundedTabGenerationWriteResult {
    const realm = this.#realm;
    const generation = realm.generations.get(key);
    if (generation === undefined || generation.value !== expected)
      return {
        applied: false,
        persisted: false,
        reason: 'stale',
        evicted: [],
      };
    generation.touched = ++realm.generationTouch;
    const result = this.#writeInternal(key, value);
    if (!result.applied) return result;
    return {
      ...result,
      generation: realm.generations.get(key)?.value ?? expected,
    };
  }

  /**
   * Returns the key's current logical generation, admitting a new one when the
   * key has not been seen in this realm yet. Generations are monotonic
   * counters, never wall-clock values.
   */
  acquireGeneration(key: string): number {
    if (!this.#validKey(key)) return 0;
    const realm = this.#realm;
    const existing = realm.generations.get(key);
    if (existing !== undefined) {
      existing.touched = ++realm.generationTouch;
      return existing.value;
    }
    if (realm.generations.size >= this.limits.maxGenerations) {
      let oldestKey: string | undefined;
      let oldestTouch = Number.POSITIVE_INFINITY;
      for (const [candidate, entry] of realm.generations) {
        if (entry.touched < oldestTouch) {
          oldestTouch = entry.touched;
          oldestKey = candidate;
        }
      }
      if (oldestKey !== undefined) realm.generations.delete(oldestKey);
    }
    const value = ++realm.generationClock;
    realm.generations.set(key, {
      value,
      touched: ++realm.generationTouch,
    });
    return value;
  }

  /** Advances a tracked generation so live handles for the key become stale. */
  invalidateGeneration(key: string): void {
    this.#bumpGeneration(key);
  }

  remove(key: string): BoundedTabRemoveResult {
    if (!this.#validKey(key))
      return { removed: false, persisted: false, reason: 'invalid-key' };
    const realm = this.#realm;
    if (realm.tombstones.has(key)) {
      realm.cells.delete(key);
      // Every successful removal, including this repeated confirmation of an
      // existing tombstone, revokes writers that acquired a generation before
      // it. Suppression itself is retained.
      this.#bumpGeneration(key);
      return this.#storage === undefined
        ? {
            removed: true,
            persisted: false,
            warning: BOUNDED_TAB_MEMORY_WARNING,
          }
        : { removed: true, persisted: false };
    }
    if (this.#storage === undefined) {
      realm.cells.delete(key);
      this.#dropIndexEntry(key);
      this.#bumpGeneration(key);
      return {
        removed: true,
        persisted: false,
        warning: BOUNDED_TAB_MEMORY_WARNING,
      };
    }
    // Load and validate the actual durable accounting before mutating it. A
    // fresh realm has no cached index; persisting straight away would replace
    // every other owner's recorded entry with an empty index. When the metadata
    // cannot be trusted this marks the realm untrusted, so the persist below is
    // skipped and the unknown accounting is left untouched.
    this.#loadIndex();
    try {
      this.#storage.removeItem(key);
      realm.cells.delete(key);
      this.#dropIndexEntry(key);
      // A trusted index is rewritten without the removed entry. Untrusted or
      // unreadable metadata is never replaced: the failure is reported instead.
      const metadataPersisted = this.#persistIndex();
      this.#bumpGeneration(key);
      return {
        removed: true,
        persisted: true,
        ...(metadataPersisted
          ? {}
          : { warning: BOUNDED_TAB_METADATA_WARNING }),
      };
    } catch {
      // A denied clear cannot be confirmed. The tombstone is what stops this
      // and every later reader in the realm from trusting the old value. Never
      // forget another suppression to make room: refuse before applying.
      if (realm.tombstones.size >= this.limits.maxTombstones)
        return {
          removed: false,
          persisted: false,
          reason: 'suppression-budget',
          warning: BOUNDED_TAB_SUPPRESSION_WARNING,
        };
      realm.cells.delete(key);
      this.#dropIndexEntry(key);
      realm.tombstones.add(key);
      this.#bumpGeneration(key);
      return {
        removed: true,
        persisted: false,
        warning: BOUNDED_TAB_MEMORY_WARNING,
      };
    }
  }

  #writeInternal(key: string, value: string): BoundedTabWriteResult {
    if (!this.#validKey(key))
      return {
        applied: false,
        persisted: false,
        reason: 'invalid-key',
        evicted: [],
      };
    const bytes = utf8ByteLength(value);
    if (bytes > this.limits.maxValueBytes)
      return {
        applied: false,
        persisted: false,
        reason: 'value-too-large',
        evicted: [],
      };

    const realm = this.#realm;
    if (!realm.metadataTrusted)
      return this.#writeMemoryOnly(key, value, bytes, 'metadata-untrusted');
    const loadedIndex = this.#loadIndex();
    if (loadedIndex === 'untrusted')
      return this.#writeMemoryOnly(key, value, bytes, 'metadata-untrusted');

    const index = loadedIndex;
    const previousBytes = index.get(key);
    if (index.size >= this.limits.maxEntries && previousBytes === undefined)
      return { applied: false, persisted: false, reason: 'capacity', evicted: [] };
    let total = 0;
    for (const entryBytes of index.values()) total += entryBytes;
    if (total - (previousBytes ?? 0) + bytes > this.limits.maxTotalBytes)
      return { applied: false, persisted: false, reason: 'capacity', evicted: [] };

    if (
      this.#indexBytesAfter(index, key, bytes) > this.limits.maxMetadataBytes
    )
      return {
        applied: false,
        persisted: false,
        reason: 'metadata-budget',
        evicted: [],
      };

    const reserved = this.#reserveMemory(key, bytes);
    if (reserved === undefined)
      return { applied: false, persisted: false, reason: 'capacity', evicted: [] };

    const evicted = reserved;
    this.#applyCell(key, value, bytes);
    // A newly applied value supersedes whatever a denied removal suppressed.
    realm.tombstones.delete(key);
    this.#recordIndexEntry(key, bytes);

    if (this.#storage === undefined) {
      this.#bumpGeneration(key);
      return {
        applied: true,
        persisted: false,
        evicted,
        warning: BOUNDED_TAB_MEMORY_WARNING,
      };
    }

    try {
      this.#storage.setItem(key, value);
    } catch {
      // The newer value stays in memory; the old durable value must never be
      // returned while this realm is alive.
      this.#bumpGeneration(key);
      return {
        applied: true,
        persisted: false,
        evicted,
        warning: BOUNDED_TAB_MEMORY_WARNING,
      };
    }
    const cellAfterWrite = realm.cells.get(key);
    if (cellAfterWrite !== undefined) cellAfterWrite.dirty = false;
    realm.tombstones.delete(key);

    if (!this.#persistIndex()) {
      // The value reached durable storage but its namespace metadata did not.
      // Try to undo the value so an unrecorded entry cannot silently widen the
      // next realm's admission; if the undo is also denied, report the durable
      // write honestly and stop further durable admission in this realm.
      let rolledBack = false;
      try {
        this.#storage.removeItem(key);
        rolledBack = true;
      } catch {
        /* The value stays durable; the warning below reports the drift. */
      }
      this.#bumpGeneration(key);
      if (rolledBack) {
        const cellAfterRollback = realm.cells.get(key);
        if (cellAfterRollback !== undefined) cellAfterRollback.dirty = true;
        this.#dropIndexEntry(key);
        return {
          applied: true,
          persisted: false,
          evicted,
          warning: BOUNDED_TAB_METADATA_WARNING,
        };
      }
      return {
        applied: true,
        persisted: true,
        evicted,
        warning: BOUNDED_TAB_METADATA_WARNING,
      };
    }
    this.#bumpGeneration(key);
    return { applied: true, persisted: true, evicted };
  }

  #writeMemoryOnly(
    key: string,
    value: string,
    bytes: number,
    reason: BoundedTabWriteReason,
  ): BoundedTabWriteResult {
    const reserved = this.#reserveMemory(key, bytes);
    if (reserved === undefined)
      return { applied: false, persisted: false, reason: 'capacity', evicted: [] };
    this.#applyCell(key, value, bytes);
    this.#realm.tombstones.delete(key);
    this.#bumpGeneration(key);
    return {
      applied: true,
      persisted: false,
      reason,
      evicted: reserved,
      warning: BOUNDED_TAB_METADATA_WARNING,
    };
  }

  #applyCell(key: string, value: string, bytes: number): void {
    const realm = this.#realm;
    const cell = realm.cells.get(key);
    if (cell !== undefined) {
      cell.raw = value;
      cell.bytes = bytes;
      cell.dirty = true;
      cell.touched = ++realm.touch;
    } else {
      realm.cells.set(key, {
        raw: value,
        bytes,
        dirty: true,
        touched: ++realm.touch,
      });
    }
  }

  #validKey(key: string): boolean {
    return (
      typeof key === 'string' &&
      key.length > 0 &&
      key.length <= this.limits.maxKeyChars &&
      key !== indexStorageKey(this.#namespace)
    );
  }

  #touch(key: string, cell: Cell | undefined): void {
    if (cell !== undefined) cell.touched = ++this.#realm.touch;
  }

  /**
   * Reserves room for one memory cell, evicting only clean copies of already
   * durable values. A dirty cell is never dropped: it is the only copy.
   */
  #reserveMemory(key: string, bytes: number): readonly string[] | undefined {
    const realm = this.#realm;
    const evicted: string[] = [];
    if (!realm.cells.has(key) && realm.cells.size >= this.limits.maxEntries) {
      const victim = this.#oldestClean();
      if (victim === undefined) return undefined;
      evicted.push(victim);
      realm.cells.delete(victim);
    }
    let total = 0;
    for (const cell of realm.cells.values()) total += cell.bytes;
    const existing = realm.cells.get(key);
    while (total - (existing?.bytes ?? 0) + bytes > this.limits.maxTotalBytes) {
      const victim = this.#oldestClean(key);
      if (victim === undefined) return undefined;
      const dropped = realm.cells.get(victim);
      if (dropped === undefined) return undefined;
      evicted.push(victim);
      total -= dropped.bytes;
      realm.cells.delete(victim);
    }
    return evicted;
  }

  #oldestClean(except?: string): string | undefined {
    let oldest: string | undefined;
    let touched = Number.POSITIVE_INFINITY;
    for (const [key, cell] of this.#realm.cells) {
      if (key === except || cell.dirty || cell.touched >= touched) continue;
      oldest = key;
      touched = cell.touched;
    }
    return oldest;
  }

  #loadIndex(): Map<string, number> | 'untrusted' {
    const realm = this.#realm;
    if (realm.index !== undefined) return realm.index;
    if (!realm.metadataTrusted) return 'untrusted';
    if (this.#storage === undefined) {
      realm.index = new Map();
      return realm.index;
    }
    let raw: string | null;
    try {
      raw = this.#storage.getItem(indexStorageKey(this.#namespace));
    } catch {
      realm.metadataTrusted = false;
      return 'untrusted';
    }
    if (
      raw !== null &&
      utf8ByteLength(raw) > this.limits.maxMetadataBytes
    ) {
      realm.metadataTrusted = false;
      return 'untrusted';
    }
    const index = new Map<string, number>();
    if (raw !== null) {
      try {
        const parsed: unknown = JSON.parse(raw);
        if (
          !isRecord(parsed) ||
          Object.keys(parsed).length !== 2 ||
          parsed['version'] !== 1 ||
          !Array.isArray(parsed['entries']) ||
          parsed['entries'].length > this.limits.maxEntries
        ) {
          realm.metadataTrusted = false;
          return 'untrusted';
        }
        let total = 0;
        for (const entry of parsed['entries']) {
          if (
            !Array.isArray(entry) ||
            entry.length !== 2 ||
            typeof entry[0] !== 'string' ||
            !this.#validKey(entry[0]) ||
            !Number.isSafeInteger(entry[1]) ||
            (entry[1] as number) < 0 ||
            (entry[1] as number) > this.limits.maxValueBytes ||
            index.has(entry[0])
          ) {
            realm.metadataTrusted = false;
            return 'untrusted';
          }
          total += entry[1] as number;
          if (total > this.limits.maxTotalBytes) {
            realm.metadataTrusted = false;
            return 'untrusted';
          }
          index.set(entry[0], entry[1] as number);
        }
      } catch {
        realm.metadataTrusted = false;
        return 'untrusted';
      }
    } else {
      const discovered = this.#discoverLegacyIndex();
      if (discovered === 'untrusted') {
        realm.metadataTrusted = false;
        return 'untrusted';
      }
      for (const [key, bytes] of discovered) index.set(key, bytes);
    }
    realm.index = index;
    return index;
  }

  /**
   * Bounded discovery of owner records written before this store's index
   * existed (notably legacy board sessions). Without enumeration the index
   * stays empty, which only under-counts legacy records; reads never depend on
   * the index. Enumeration that cannot complete within its bound is treated as
   * untrusted rather than silently forgetting known durable entries.
   */
  #discoverLegacyIndex(): Map<string, number> | 'untrusted' {
    const storage = this.#storage;
    if (storage === undefined) return new Map();
    if (!isEnumerableStorage(storage)) return new Map();
    let length: number;
    try {
      length = storage.length;
    } catch {
      return 'untrusted';
    }
    if (
      !Number.isSafeInteger(length) ||
      length < 0 ||
      length > MAX_LEGACY_DISCOVERY_KEYS
    )
      return 'untrusted';
    const prefix = namespaceKeyPrefix(this.#namespace);
    const index = new Map<string, number>();
    let total = 0;
    for (let position = 0; position < length; position += 1) {
      let key: string | null;
      try {
        key = storage.key(position);
      } catch {
        return 'untrusted';
      }
      if (
        typeof key !== 'string' ||
        !key.startsWith(prefix) ||
        key === indexStorageKey(this.#namespace)
      )
        continue;
      if (!this.#validKey(key) || index.has(key)) return 'untrusted';
      let raw: string | null;
      try {
        raw = storage.getItem(key);
      } catch {
        return 'untrusted';
      }
      if (raw === null) continue;
      const bytes = utf8ByteLength(raw);
      if (bytes > this.limits.maxValueBytes) return 'untrusted';
      total += bytes;
      if (
        index.size + 1 > this.limits.maxEntries ||
        total > this.limits.maxTotalBytes
      )
        return 'untrusted';
      index.set(key, bytes);
    }
    return index;
  }

  #recordIndexEntry(key: string, bytes: number): void {
    const realm = this.#realm;
    if (realm.index === undefined) {
      // A direct read is not allowed to make durable metadata trusted; it
      // only keeps the live count for this realm.
      realm.index = new Map();
    }
    realm.index.set(key, bytes);
  }

  #dropIndexEntry(key: string): void {
    this.#realm.index?.delete(key);
  }

  #indexBytesAfter(
    index: Map<string, number>,
    key: string,
    bytes: number,
  ): number {
    const entries: IndexEntry[] = [];
    for (const [entryKey, entryBytes] of index) {
      entries.push({
        key: entryKey,
        bytes: entryKey === key ? bytes : entryBytes,
      });
    }
    if (!index.has(key)) entries.push({ key, bytes });
    return utf8ByteLength(
      JSON.stringify({
        version: 1,
        entries: entries.map((entry) => [entry.key, entry.bytes]),
      }),
    );
  }

  #persistIndex(): boolean {
    const realm = this.#realm;
    if (!realm.metadataTrusted) return false;
    if (this.#storage === undefined) return false;
    const index = realm.index ?? new Map<string, number>();
    const raw = JSON.stringify({
      version: 1,
      entries: [...index].map(([key, bytes]) => [key, bytes]),
    });
    if (utf8ByteLength(raw) > this.limits.maxMetadataBytes) {
      realm.metadataTrusted = false;
      return false;
    }
    try {
      this.#storage.setItem(indexStorageKey(this.#namespace), raw);
      return true;
    } catch {
      realm.metadataTrusted = false;
      return false;
    }
  }

  #bumpGeneration(key: string): void {
    const generation = this.#realm.generations.get(key);
    if (generation === undefined) return;
    generation.value = ++this.#realm.generationClock;
    generation.touched = ++this.#realm.generationTouch;
  }
}
