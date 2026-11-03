import { formatTimeUtc, remainingLabel } from './perimeter.models';

describe('perimeter models helpers', () => {
  it('formats and rejects times', () => {
    expect(formatTimeUtc('2026-11-03T05:07:00Z')).toBe('05:07 UTC');
    expect(formatTimeUtc('nope')).toBeNull();
    expect(formatTimeUtc(null)).toBeNull();
  });
  it('returns null remaining time for missing or bad input', () => {
    expect(remainingLabel(null, '2026-11-03T00:00:00Z')).toBeNull();
    expect(remainingLabel('x', '2026-11-03T00:00:00Z')).toBeNull();
    expect(remainingLabel('2026-11-03T00:00:00Z', 'x')).toBeNull();
  });
});
