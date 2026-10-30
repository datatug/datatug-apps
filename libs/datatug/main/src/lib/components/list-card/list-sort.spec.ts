import { describe, expect, it } from 'vitest';
import {
  SORT_BY_NAME,
  SORT_BY_NEWEST,
  applyListDirection,
  compareNames,
  sortDirectionIcon,
} from './list-sort';

describe('list sort helpers', () => {
  it('compares names case-insensitively, then deterministically', () => {
    expect(compareNames('alpha', 'Beta')).toBeLessThan(0);
    expect(compareNames('b', 'A')).toBeGreaterThan(0);
    expect(compareNames('a', 'A')).not.toBe(0);
    expect(compareNames('same', 'same')).toBe(0);
  });

  it('flips a comparison for the descending direction only', () => {
    expect(applyListDirection(-1, 'asc')).toBe(-1);
    expect(applyListDirection(-1, 'desc')).toBe(1);
  });

  it('starts names A-Z and dates newest first', () => {
    expect(SORT_BY_NAME.defaultDirection).toBe('asc');
    expect(SORT_BY_NEWEST.defaultDirection).toBe('desc');
    expect(sortDirectionIcon('asc')).not.toBe(sortDirectionIcon('desc'));
  });
});
