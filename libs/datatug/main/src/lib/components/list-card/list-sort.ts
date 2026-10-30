import {
  arrowDownOutline,
  arrowUpOutline,
  calendarOutline,
  textOutline,
} from 'ionicons/icons';

export type ListSortDirection = 'asc' | 'desc';

/** One way of ordering a list card's rows. */
export interface ListSortOption {
  readonly id: string;
  /** Segment label when the card offers more than one ordering. */
  readonly label: string;
  /** Icon shown next to the segment label. */
  readonly icon?: string;
  /** Direction toggle wording for each direction, e.g. "A–Z" / "Z–A". */
  readonly ascLabel: string;
  readonly descLabel: string;
  /** The direction a freshly chosen option starts in. */
  readonly defaultDirection: ListSortDirection;
}

export const SORT_BY_NAME: ListSortOption = {
  id: 'name',
  label: 'Name',
  icon: textOutline,
  ascLabel: 'A–Z',
  descLabel: 'Z–A',
  defaultDirection: 'asc',
};

export const SORT_BY_NEWEST: ListSortOption = {
  id: 'newest',
  label: 'Date',
  icon: calendarOutline,
  ascLabel: 'Oldest first',
  descLabel: 'Newest first',
  defaultDirection: 'desc',
};

export const sortDirectionIcon = (direction: ListSortDirection): string =>
  direction === 'asc' ? arrowUpOutline : arrowDownOutline;

/** Multiplies a comparison by the direction (`asc` keeps it, `desc` flips it). */
export function applyListDirection(
  comparison: number,
  direction: ListSortDirection,
): number {
  return direction === 'asc' ? comparison : -comparison;
}

/** Case-insensitive, locale-aware text comparison, for name orderings. */
export function compareNames(a: string, b: string): number {
  return (
    a.localeCompare(b, undefined, { sensitivity: 'base' }) || a.localeCompare(b)
  );
}
