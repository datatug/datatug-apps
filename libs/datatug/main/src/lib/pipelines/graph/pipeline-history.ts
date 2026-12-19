/**
 * Undo/redo for the designer: a bounded list of immutable snapshots. Consecutive edits with the same `mergeKey`
 * inside the merge window (typing into one field, nudging one node with the arrow keys) collapse into one step,
 * so one undo takes back the whole gesture.
 */
export interface HistoryOptions {
  readonly limit?: number;
  readonly mergeWindowMs?: number;
  readonly now?: () => number;
}

export class History<T> {
  private past: T[] = [];
  private future: T[] = [];
  private lastKey: string | undefined;
  private lastAt = 0;
  private readonly limit: number;
  private readonly mergeWindowMs: number;
  private readonly now: () => number;

  constructor(
    private current: T,
    options: HistoryOptions = {},
  ) {
    this.limit = options.limit ?? 200;
    this.mergeWindowMs = options.mergeWindowMs ?? 1000;
    this.now = options.now ?? (() => Date.now());
  }

  get value(): T {
    return this.current;
  }

  get canUndo(): boolean {
    return this.past.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }

  get depth(): number {
    return this.past.length;
  }

  /** Records `next` as the present. Returns false when it is the same snapshot (nothing recorded). */
  push(next: T, mergeKey?: string): boolean {
    if (next === this.current) return false;
    const at = this.now();
    const merge =
      mergeKey !== undefined &&
      mergeKey === this.lastKey &&
      at - this.lastAt <= this.mergeWindowMs &&
      this.past.length > 0;
    if (!merge) {
      this.past.push(this.current);
      if (this.past.length > this.limit) this.past.shift();
    }
    this.current = next;
    this.future = [];
    this.lastKey = mergeKey;
    this.lastAt = at;
    return true;
  }

  undo(): T | undefined {
    const previous = this.past.pop();
    if (previous === undefined) return undefined;
    this.future.push(this.current);
    this.current = previous;
    this.lastKey = undefined;
    return previous;
  }

  redo(): T | undefined {
    const next = this.future.pop();
    if (next === undefined) return undefined;
    this.past.push(this.current);
    this.current = next;
    this.lastKey = undefined;
    return next;
  }

  /** Starts over from `value` (a load or a reload): nothing to undo. */
  reset(value: T): void {
    this.current = value;
    this.past = [];
    this.future = [];
    this.lastKey = undefined;
  }
}
