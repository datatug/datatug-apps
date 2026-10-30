import { describe, expect, it } from 'vitest';
import { matchesListFilter } from './list-filter';

describe('matchesListFilter', () => {
  it('matches everything for an empty or blank filter', () => {
    expect(matchesListFilter('', 'Alpha')).toBe(true);
    expect(matchesListFilter('   ', undefined)).toBe(true);
  });

  it('matches case-insensitively across fields and requires every term', () => {
    expect(matchesListFilter('CHINOOK', 'Chinook customers')).toBe(true);
    expect(matchesListFilter('chinook sql', 'Chinook customers', 'SQL')).toBe(
      true,
    );
    expect(matchesListFilter('chinook http', 'Chinook customers', 'SQL')).toBe(
      false,
    );
    expect(matchesListFilter('x', null, undefined)).toBe(false);
  });
});
