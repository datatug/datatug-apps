import { describe, expect, it } from 'vitest';
import { assertSafeAuthLocation } from './auth-location';
describe('pre-auth URL privacy', () => {
  it('admits a clean workspace without mutation', () => {
    const location = Object.freeze({ search: '', hash: '' });
    expect(() => assertSafeAuthLocation('en', location)).not.toThrow();
  });
  it.each([
    { search: '?private=query', hash: '' },
    { search: '', hash: '#s=pending-private-snapshot' },
    { search: '?q=private', hash: '#private' },
  ])(
    'retains unsafe handoff URLs and requires explicit recovery: %j',
    (location) => {
      const before = { ...location };
      expect(() => assertSafeAuthLocation('en', location)).toThrow(
        /Keep the original link/,
      );
      expect(location).toEqual(before);
      expect(() => assertSafeAuthLocation('ru', location)).toThrow(
        /Сохраните исходную ссылку/,
      );
    },
  );
});
