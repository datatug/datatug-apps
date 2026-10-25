import { describe, expect, it } from 'vitest';
import { createdAtTime, sortByNameOrCreatedAt } from './created-at-sort';

const rows = [
  { name: 'Beta', createdAt: '2026-02-01T00:00:00Z' },
  { name: 'alpha' },
  { name: 'Gamma', createdAt: '2026-03-01T00:00:00Z' },
  { name: 'Delta', createdAt: 'not a date' },
];
const names = (list: { name: string }[]) => list.map((r) => r.name);

describe('sortByNameOrCreatedAt', () => {
  it('sorts A-Z and Z-A, ignoring case', () => {
    expect(names(sortByNameOrCreatedAt(rows, 'name', 'asc'))).toEqual(['alpha', 'Beta', 'Delta', 'Gamma']);
    expect(names(sortByNameOrCreatedAt(rows, 'name', 'desc'))).toEqual(['Gamma', 'Delta', 'Beta', 'alpha']);
  });
  it('sorts newest first and oldest first with undated rows last either way', () => {
    expect(names(sortByNameOrCreatedAt(rows, 'newest', 'desc'))).toEqual(['Gamma', 'Beta', 'alpha', 'Delta']);
    expect(names(sortByNameOrCreatedAt(rows, 'newest', 'asc'))).toEqual(['Beta', 'Gamma', 'alpha', 'Delta']);
  });
  it('reads only valid dates', () => {
    expect(createdAtTime(undefined)).toBeUndefined();
    expect(createdAtTime('x')).toBeUndefined();
    expect(createdAtTime('2026-01-01T00:00:00Z')).toBe(Date.parse('2026-01-01T00:00:00Z'));
  });
});
