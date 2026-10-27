import { describe, expect, it } from 'vitest';
import { pinnedReference } from './pinned-reference';
const path = '/fiddle/querydock/abcdefghijklmnop/2',
  digest = 'a'.repeat(64);
describe('immutable DataTug reference route', () => {
  it('requires sha256-only and preserves a specific safe revision', () => {
    expect(
      pinnedReference({ pathname: path, search: `?sha256=${digest}` }),
    ).toEqual({ id: 'abcdefghijklmnop', revision: 2, digest });
    expect(
      pinnedReference({
        pathname: '/fiddle/import',
        search: '?url=https://evil.test',
      }),
    ).toBeNull();
  });
  it('rejects missing, duplicate, alias and arbitrary-authority keys and unsafe revision forms', () => {
    for (const search of [
      '',
      `?digest=${digest}`,
      `?sha256=${digest}&sha256=${digest}`,
      `?sha256=${digest}&url=https://evil.test`,
      `?sha256=${digest}&token=secret`,
      `?sha256=${digest.toUpperCase()}`,
    ])
      expect(() => pinnedReference({ pathname: path, search })).toThrow(
        'Invalid pinned reference',
      );
    for (const revision of ['0', '01', '-1', '1e2', '9007199254740992'])
      expect(() =>
        pinnedReference({
          pathname: `/fiddle/querydock/abcdefghijklmnop/${revision}`,
          search: `?sha256=${digest}`,
        }),
      ).toThrow();
  });
});
