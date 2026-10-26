/**
 * One bounded, tab-only string store shared by the board tutorial and the
 * walkthrough state.
 *
 * This module is framework-free: it knows a three-method storage port, never
 * `Storage`, `window`, `localStorage`, Angular or any network transport. The
 * browser acquisition stays with the caller (`TutorialBoardSession.openBrowser`
 * today), so a pure consumer can pass a test double instead.
 *
 * The store is deliberately narrow. It stores opaque strings, bounds each
 * value and the namespace's records/metadata, and makes every refusal explicit.
 * It never truncates a value and never clears another namespace or another
 * caller's keys.
 *
 * Failure policy (the lessons of the challenge attempt store, without its
 * leases or challenge authority):
 *
 * - A denied read falls back to this tab's memory copy.
 * - A denied/quota write keeps the newer value in memory and never lets the
 *   older durable value win while this tab realm is alive.
 * - A denied removal records a bounded tombstone, so the old durable value is
 *   never read again. If the tombstone set cannot stay bounded, this namespace
 *   becomes irreversibly memory-only: durable values are neither read nor
 *   written for the rest of the realm, so a dropped tombstone cannot resurrect
 *   one. Other namespaces on the same port are unaffected.
 * - An oversized or unreadable bounded index also makes this namespace
 *   memory-only rather than trusting metadata whose bounds cannot be checked.
 */

/** The only storage surface this module needs. `sessionStorage` satisfies it structurally. */
export interface TabStoragePort {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface BoundedTabLimits {
  /** Largest single value, in UTF-8 bytes. Larger values are refused, never truncated. */
  readonly maxValueBytes: number;
  /** Largest number of records in one namespace. */
  readonly maxEntries: number;
  /** Largest total UTF-8 value bytes in one namespace. */
  readonly maxTotalBytes: number;
  /** Largest number of denied-removal tombstones kept before memory-only mode. */
  readonly maxTombstones: number;
  /** Largest storage-key length, in UTF-16 code units. */
  readonly maxKeyChars: number;
  /** Largest serialized namespace index, in UTF-8 bytes. */
  readonly maxMetadataBytes: number;
}

export const DEFAULT_BOUNDED_TAB_LIMITS: BoundedTabLimits = Object.freeze({
  maxValueBytes: 16_384,
  maxEntries: 64,
  maxTotalBytes: 256 * 1024,
  maxTombstones: 256,
  maxKeyChars: 1_024,
  maxMetadataBytes: 32 * 1024,
});

export const BOUNDED_TAB_MEMORY_WARNING =
  'This browser will not keep this tab state after a reload (session storage is unavailable, full or denied).';

export type BoundedTabWriteReason =
  | 'invalid-key'
  | 'value-too-large'
  | 'capacity'
  | 'metadata-budget';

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

interface Realm {
  readonly cells: Map<string, Cell>;
  readonly tombstones: Set<string>;
  memoryOnly: boolean;
  touch: number;
  /** Loaded lazily from durable metadata; `undefined` means not read yet. */
  index?: Map<string, number>;
  indexReadable: boolean;
}

const realmsByPort = new WeakMap<object, Map<string, Realm>>();
const realmsWithoutPort = new Map<string, Realm>();

function realmFor(
  storage: TabStoragePort | undefined,
  namespace: string,
): Realm {
  let byNamespace: Map<string, Realm>;
  if (storage === undefined) {
    byNamespace = realmsWithoutPort;
  } else {
    let existing = realmsByPort.get(storage);
    if (existing === undefined) {
      existing = new Map();
      realmsByPort.set(storage, existing);
    }
    byNamespace = existing;
  }
  let realm = byNamespace.get(namespace);
  if (realm === undefined) {
    realm = {
      cells: new Map(),
      tombstones: new Set(),
      memoryOnly: false,
      touch: 0,
      indexReadable: true,
    };
    byNamespace.set(namespace, realm);
  }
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/**
 * A namespace-scoped bounded store over one tab storage port. Two instances
 * created for the same port and namespace share their live realm (cells,
 * tombstones and memory-only mode); different namespaces and different ports
 * never affect each other's bounds or failure state. The caller supplies the
 * already-namespaced storage key, because the board tutorial's key encoding is
 * part of its persisted contract.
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
    this.limits = Object.freeze({
      ...DEFAULT_BOUNDED_TAB_LIMITS,
      ...options.limits,
    });
    this.#realm = realmFor(storage, options.namespace);
  }

  /** Namespace-wide irreversibility: durable state is no longer read or written. */
  get memoryOnly(): boolean {
    return this.#realm.memoryOnly;
  }

  read(key: string): BoundedTabReadResult {
    if (!this.#validKey(key)) return { found: false };
    const realm = this.#realm;
    const cell = realm.cells.get(key);
    if (realm.memoryOnly) {
      this.#touch(key, cell);
      return cell === undefined
        ? { found: false, warning: BOUNDED_TAB_MEMORY_WARNING }
        : {
            found: true,
            value: cell.raw,
            warning: BOUNDED_TAB_MEMORY_WARNING,
          };
    }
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
    if (this.#reserveMemory(key, bytes) === undefined) {
      return { found: false, warning: BOUNDED_TAB_MEMORY_WARNING };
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
    if (!this.#validKey(key))
      return { applied: false, persisted: false, reason: 'invalid-key', evicted: [] };
    const bytes = utf8ByteLength(value);
    if (bytes > this.limits.maxValueBytes)
      return {
        applied: false,
        persisted: false,
        reason: 'value-too-large',
        evicted: [],
      };

    const realm = this.#realm;
    const loadedIndex = this.#loadIndex();
    // Unreadable metadata has already made this namespace memory-only; the
    // write still succeeds in memory, with the visible non-persistence warning.
    const index =
      loadedIndex === 'unreadable' ? new Map<string, number>() : loadedIndex;

    const previousBytes = index.get(key);
    if (index.size >= this.limits.maxEntries && previousBytes === undefined)
      return { applied: false, persisted: false, reason: 'capacity', evicted: [] };
    let total = 0;
    for (const entryBytes of index.values()) total += entryBytes;
    if (total - (previousBytes ?? 0) + bytes > this.limits.maxTotalBytes)
      return { applied: false, persisted: false, reason: 'capacity', evicted: [] };

    const indexBytes =
      this.#indexBytesAfter(index, key, bytes) > this.limits.maxMetadataBytes;
    if (indexBytes)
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
    // A newly applied value supersedes whatever a denied removal suppressed.
    realm.tombstones.delete(key);
    this.#recordIndexEntry(key, bytes);

    if (realm.memoryOnly || this.#storage === undefined)
      return {
        applied: true,
        persisted: false,
        evicted,
        warning: BOUNDED_TAB_MEMORY_WARNING,
      };

    try {
      this.#storage.setItem(key, value);
    } catch {
      // The newer value stays in memory; the old durable value must never be
      // returned while this realm is alive.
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
      // The value is durable but its namespace metadata cannot be trusted, so
      // this namespace stops reading/writing durable state for this realm.
      return {
        applied: true,
        persisted: true,
        evicted,
        warning: BOUNDED_TAB_MEMORY_WARNING,
      };
    }
    return { applied: true, persisted: true, evicted };
  }

  remove(key: string): BoundedTabRemoveResult {
    if (!this.#validKey(key))
      return { removed: false, persisted: false };
    const realm = this.#realm;
    realm.cells.delete(key);
    const index = this.#loadIndex();
    this.#dropIndexEntry(key);
    if (index === 'unreadable' || realm.memoryOnly || this.#storage === undefined) {
      this.#suppress(key);
      return { removed: true, persisted: false, warning: BOUNDED_TAB_MEMORY_WARNING };
    }
    try {
      this.#storage.removeItem(key);
      realm.tombstones.delete(key);
      this.#persistIndex();
      return { removed: true, persisted: true };
    } catch {
      // A denied clear cannot be confirmed. The tombstone is what stops this
      // and every later reader in the realm from trusting the old value.
      this.#suppress(key);
      return { removed: true, persisted: false, warning: BOUNDED_TAB_MEMORY_WARNING };
    }
  }

  #validKey(key: string): boolean {
    return (
      typeof key === 'string' &&
      key.length > 0 &&
      key.length <= this.limits.maxKeyChars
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

  #loadIndex(): Map<string, number> | 'unreadable' {
    const realm = this.#realm;
    if (realm.index !== undefined) return realm.index;
    if (realm.memoryOnly || this.#storage === undefined) {
      realm.index = new Map();
      return realm.index;
    }
    let raw: string | null;
    try {
      raw = this.#storage.getItem(indexStorageKey(this.#namespace));
    } catch {
      this.#enterMemoryOnly();
      return 'unreadable';
    }
    const index = new Map<string, number>();
    if (raw !== null) {
      if (utf8ByteLength(raw) > this.limits.maxMetadataBytes) {
        this.#enterMemoryOnly();
        return 'unreadable';
      }
      try {
        const parsed: unknown = JSON.parse(raw);
        if (
          !isRecord(parsed) ||
          parsed['version'] !== 1 ||
          !Array.isArray(parsed['entries'])
        ) {
          this.#enterMemoryOnly();
          return 'unreadable';
        }
        for (const entry of parsed['entries']) {
          if (
            !Array.isArray(entry) ||
            entry.length !== 2 ||
            typeof entry[0] !== 'string' ||
            !Number.isSafeInteger(entry[1]) ||
            (entry[1] as number) < 0 ||
            (entry[1] as number) > this.limits.maxValueBytes ||
            index.has(entry[0])
          ) {
            this.#enterMemoryOnly();
            return 'unreadable';
          }
          index.set(entry[0], entry[1] as number);
        }
      } catch {
        this.#enterMemoryOnly();
        return 'unreadable';
      }
    }
    realm.index = index;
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
    if (realm.memoryOnly || this.#storage === undefined) return false;
    const index = realm.index ?? new Map<string, number>();
    const raw = JSON.stringify({
      version: 1,
      entries: [...index].map(([key, bytes]) => [key, bytes]),
    });
    if (utf8ByteLength(raw) > this.limits.maxMetadataBytes) {
      this.#enterMemoryOnly();
      return false;
    }
    try {
      this.#storage.setItem(indexStorageKey(this.#namespace), raw);
      return true;
    } catch {
      this.#enterMemoryOnly();
      return false;
    }
  }

  #suppress(key: string): void {
    const realm = this.#realm;
    if (realm.memoryOnly) return;
    if (realm.tombstones.has(key)) return;
    if (realm.tombstones.size >= this.limits.maxTombstones) {
      this.#enterMemoryOnly();
      return;
    }
    realm.tombstones.add(key);
  }

  /**
   * Irreversible for this namespace in this realm: no durable value is ever
   * trusted again, because a suppression that could not be kept would allow an
   * older durable value to win. Memory cells are kept and other namespaces are
   * untouched.
   */
  #enterMemoryOnly(): void {
    this.#realm.memoryOnly = true;
  }
}
