import { describe, expect, it } from 'vitest';
import { SAMPLE_SNAPSHOT } from './sample';
import { exportSnapshot } from '@datatug/querydock';
import {
  fragmentValues,
  incomingSnapshotFragment,
  queryContentFingerprint,
  queryFromFragment,
  sourceAddress,
  withFragmentValue,
} from './query-fragment';
describe('snippet query fragment', () => {
  it('resolves stable IDs and one-based positions without selecting unknown or ambiguous values', () => {
    expect(queryFromFragment('#q=count', SAMPLE_SNAPSHOT)).toBe('count');
    expect(queryFromFragment('#q=2', SAMPLE_SNAPSHOT)).toBe('count');
    for (const hash of [
      '',
      '#q=',
      '#q=0',
      '#q=99',
      '#q=count&q=vessels',
      '#q=%ff',
      '#q=missing',
    ])
      expect(queryFromFragment(hash, SAMPLE_SNAPSHOT)).toBeUndefined();
    const numbered = {
      ...SAMPLE_SNAPSHOT,
      queries: [
        { ...SAMPLE_SNAPSHOT.queries[0], id: '2' },
        { ...SAMPLE_SNAPSHOT.queries[1], id: 'other' },
      ],
      activeQueryId: '2',
    };
    expect(queryFromFragment('#q=2', numbered)).toBe('2');
  });
  it('updates only q and preserves other fragment fields byte-for-byte', () => {
    expect(
      withFragmentValue('#keep=a%20b&x=1&x=2&q=vessels&flag', 'q', 'count'),
    ).toBe('#keep=a%20b&x=1&x=2&flag&q=count');
    expect(withFragmentValue('#q=count&keep=a%20b', 'q')).toBe('#keep=a%20b');
    expect(
      sourceAddress('https://querydock.run/sql/?a=1#s=abc&q=count&keep=x'),
    ).toBe('https://querydock.run/sql/?a=1#s=abc');
    expect(fragmentValues('#%71=count', 'q')).toEqual(['count']);
  });
  it('isolates s for the unchanged strict codec and removes only s after persistence', () => {
    expect(incomingSnapshotFragment('#keep=a%20b&q=count&s=abcd')).toBe(
      '#s=abcd',
    );
    expect(incomingSnapshotFragment('#q=count')).toBeUndefined();
    expect(() => incomingSnapshotFragment('#s=one&s=two')).toThrow();
    expect(withFragmentValue('#keep=a%20b&q=count&s=abcd', 's')).toBe(
      '#keep=a%20b&q=count',
    );
  });
  it('ignores only active selection for source-address detachment, retaining canonical snapshot semantics', () => {
    const selected = { ...SAMPLE_SNAPSHOT, activeQueryId: 'count' };
    expect(queryContentFingerprint(selected)).toBe(
      queryContentFingerprint(SAMPLE_SNAPSHOT),
    );
    expect(exportSnapshot(selected)).not.toBe(exportSnapshot(SAMPLE_SNAPSHOT));
    expect(
      queryContentFingerprint({
        ...selected,
        seed: { format: 'sql', sql: '' },
      }),
    ).not.toBe(queryContentFingerprint(SAMPLE_SNAPSHOT));
    expect(
      queryContentFingerprint({
        ...selected,
        queries: selected.queries.slice(1),
      }),
    ).not.toBe(queryContentFingerprint(SAMPLE_SNAPSHOT));
  });
});
