import {
  forgetProjectCount,
  HOME_PROJECT_MEMORY_KEY,
  rememberedProjectCount,
  rememberProjectCount,
} from './home-memory';

describe('home-memory', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('round-trips a count for its user', () => {
    rememberProjectCount('u1', 3);
    expect(rememberedProjectCount('u1')).toBe(3);
  });

  it('ignores a count remembered for another user', () => {
    rememberProjectCount('u1', 3);
    expect(rememberedProjectCount('u2')).toBe(0);
  });

  it('uses the remembered count while the user is not yet known', () => {
    rememberProjectCount('u1', 3);
    expect(rememberedProjectCount()).toBe(3);
  });

  it('caps the count at 8 rows', () => {
    rememberProjectCount('u1', 50);
    expect(rememberedProjectCount('u1')).toBe(8);
  });

  it.each([
    ['not JSON', 'abc'],
    ['a bare integer (no owner)', '3'],
    ['an empty owner', '{"uid":"","count":3}'],
    ['no owner', '{"count":3}'],
    ['a negative count', '{"uid":"u1","count":-1}'],
    ['a fractional count', '{"uid":"u1","count":2.5}'],
    ['a non-number count', '{"uid":"u1","count":"3"}'],
    ['null', 'null'],
  ])('reads %s as nothing remembered', (_name, raw) => {
    localStorage.setItem(HOME_PROJECT_MEMORY_KEY, raw);
    expect(rememberedProjectCount('u1')).toBe(0);
    expect(rememberedProjectCount()).toBe(0);
  });

  it('does not overwrite a remembered count with 0 (a failed user-document read reports 0)', () => {
    rememberProjectCount('u1', 3);
    rememberProjectCount('u1', 0);
    expect(rememberedProjectCount('u1')).toBe(3);
  });

  it('does not store without a user', () => {
    rememberProjectCount('', 3);
    expect(localStorage.getItem(HOME_PROJECT_MEMORY_KEY)).toBeNull();
  });

  it('forgets', () => {
    rememberProjectCount('u1', 3);
    forgetProjectCount();
    expect(rememberedProjectCount('u1')).toBe(0);
  });

  it('never throws when storage is blocked', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(rememberedProjectCount('u1')).toBe(0);
    expect(() => rememberProjectCount('u1', 3)).not.toThrow();
    expect(() => forgetProjectCount()).not.toThrow();
  });
});
