import {
  accessScopeKey,
  accessScopeLabel,
  supportedAccessScope,
} from './data-access-scope';
import { accessObjectScopeFixture } from './data-access.spec-helper';

describe('Access scope presentation', () => {
  it('distinguishes a whole connection from a canonical exact table', () => {
    const all = { connection: 'protection1', requires: [] };
    const exact = accessObjectScopeFixture();
    expect(supportedAccessScope(all, 'protection1')).toBe(true);
    expect(supportedAccessScope(exact, 'protection1')).toBe(true);
    expect(accessScopeLabel(all)).toBe('Entire connection');
    expect(accessScopeLabel(exact)).toBe('Only "main"."Customers"');
    expect(accessScopeKey(all)).not.toBe(accessScopeKey(exact));
  });

  it.each([
    { connection: 'other', requires: [] },
    { connection: 'protection1', requires: ['future.scope'] },
    { connection: 'protection1', requires: [], objects: [] },
    { connection: 'protection1', requires: [], fields: null },
    { ...accessObjectScopeFixture(), requires: [] },
    { ...accessObjectScopeFixture(), requires: ['objects.exact', 'unknown'] },
    {
      ...accessObjectScopeFixture(),
      objects: [
        { namespace: 'main', name: 'Customers' },
        { namespace: 'main', name: 'Customers' },
      ],
    },
    { ...accessObjectScopeFixture(), objects: [{ name: 'Customers' }] },
  ])(
    'refuses unsupported scope instead of labelling it connection-wide',
    (value) => {
      expect(supportedAccessScope(value, 'protection1')).toBe(false);
    },
  );

  it('preserves case, Unicode and unambiguous namespace boundaries', () => {
    const scope = (namespace: string, name: string) => ({
      ...accessObjectScopeFixture(),
      objects: [{ namespace, name }],
    });
    for (const name of [
      'Sales data',
      'é'.repeat(128),
      '😀'.repeat(64),
      '\uFEFF',
    ])
      expect(supportedAccessScope(scope('', name), 'protection1')).toBe(true);
    expect(accessScopeKey(scope('a.b', 'c'))).not.toBe(
      accessScopeKey(scope('a', 'b.c')),
    );
    expect(accessScopeLabel(scope('a.b', 'c'))).not.toBe(
      accessScopeLabel(scope('a', 'b.c')),
    );
    expect(accessScopeKey(scope('main', 'Customers'))).not.toBe(
      accessScopeKey(scope('main', 'customers')),
    );
    for (const name of [
      '',
      ' leading',
      'trailing ',
      'é'.repeat(129),
      '😀'.repeat(65),
      'wild*',
      'wild?',
      '[name]',
      'line\nbreak',
      '\u0085control',
      '\uD800',
    ])
      expect(supportedAccessScope(scope('main', name), 'protection1')).toBe(
        false,
      );
  });
});
