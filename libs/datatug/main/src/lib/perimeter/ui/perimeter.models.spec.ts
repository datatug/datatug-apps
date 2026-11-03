import {
  formatTimeUtc,
  isStale,
  lookup,
  remainingLabel,
  storedGrantDisplayState,
} from './perimeter.models';

describe('perimeter models helpers', () => {
  it('formats and rejects times', () => {
    expect(formatTimeUtc('2026-11-03T05:07:00Z')).toBe('05:07 UTC');
    expect(formatTimeUtc('nope')).toBeNull();
    expect(formatTimeUtc(null)).toBeNull();
  });
  it('adds the date only when another UTC day than the reference', () => {
    const ref = '2026-11-03T21:00:00Z';
    expect(formatTimeUtc('2026-11-03T23:59:00Z', ref)).toBe('23:59 UTC');
    expect(formatTimeUtc('2026-11-04T00:00:00Z', ref)).toBe(
      '2026-11-04 00:00 UTC',
    );
    expect(formatTimeUtc('2026-11-04T00:00:00Z', 'bad')).toBe('00:00 UTC');
  });
  it('returns null remaining time for missing or bad input', () => {
    expect(remainingLabel(null, '2026-11-03T00:00:00Z')).toBeNull();
    expect(remainingLabel('x', '2026-11-03T00:00:00Z')).toBeNull();
    expect(remainingLabel('2026-11-03T00:00:00Z', 'x')).toBeNull();
  });
  it('lookup only matches own properties', () => {
    const t = { a: 1 };
    expect(lookup(t, 'a')).toBe(1);
    for (const k of ['__proto__', 'toString', 'constructor', 'nope']) {
      expect(lookup(t, k)).toBeUndefined();
    }
    expect(lookup(t, undefined)).toBeUndefined();
  });
  it('fails closed: stale when the lease or now is missing or unparseable, or lease <= now', () => {
    expect(isStale('2026-11-03T21:01:00Z', '2026-11-03T21:00:00Z')).toBe(false);
    expect(isStale('2026-11-03T21:00:00Z', '2026-11-03T21:00:00Z')).toBe(true);
    expect(isStale('2026-11-03T21:00:00Z', '2026-11-03T21:00:01Z')).toBe(true);
    expect(isStale('x', '2026-11-03T21:00:00Z')).toBe(true);
    expect(isStale('2026-11-03T21:00:00Z', 'x')).toBe(true);
    expect(isStale(null, null)).toBe(true);
  });
  it('derives a stored grant state from the server time, failing closed', () => {
    const now = '2026-11-03T21:00:00Z';
    expect(
      storedGrantDisplayState('approved', '2026-11-03T20:00:00Z', now),
    ).toBe('expired');
    expect(storedGrantDisplayState('approved', now, now)).toBe('expired');
    expect(
      storedGrantDisplayState('approved', '2026-11-03T21:00:01Z', now),
    ).toBe('approved');
    expect(
      storedGrantDisplayState('approved', '2026-11-03T22:00:00Z', 'bad'),
    ).toBe('unknown');
    expect(storedGrantDisplayState('approved', 'bad', now)).toBe('unknown');
    expect(storedGrantDisplayState('revoked', 'bad', 'bad')).toBe('revoked');
  });
});
