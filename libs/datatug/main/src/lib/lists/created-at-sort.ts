import {
  ListSortDirection,
  SORT_BY_NAME,
  SORT_BY_NEWEST,
  applyListDirection,
  compareNames,
} from '../components/list-card/list-sort';

/** Epoch milliseconds of an optional `createdAt` text; undefined when absent or not a date. */
export function createdAtTime(value: unknown): number | undefined {
  if (typeof value !== 'string' || !value) return undefined;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : undefined;
}

export interface SortableByNameAndDate {
  readonly name: string;
  readonly createdAt?: string | undefined;
}

/**
 * Orders list rows by name (A-Z) or by `createdAt` ("Newest"; `direction` 'desc' is newest first). Undated rows go
 * last in either direction of the date ordering, and ties fall back to A-Z.
 */
export function sortByNameOrCreatedAt<T extends SortableByNameAndDate>(
  rows: readonly T[],
  sortId: string,
  direction: ListSortDirection,
): T[] {
  const byName = sortId !== SORT_BY_NEWEST.id;
  return [...rows].sort((a, b) => {
    const name = compareNames(a.name, b.name);
    if (byName) return applyListDirection(name, direction);
    const aTime = createdAtTime(a.createdAt);
    const bTime = createdAtTime(b.createdAt);
    if ((aTime === undefined) !== (bTime === undefined)) {
      return aTime === undefined ? 1 : -1;
    }
    if (aTime !== undefined && bTime !== undefined && aTime !== bTime) {
      return applyListDirection(aTime - bTime, direction);
    }
    return name;
  });
}

export { SORT_BY_NAME, SORT_BY_NEWEST };
