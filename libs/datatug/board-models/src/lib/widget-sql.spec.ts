import { describe, expect, it } from 'vitest';
import { resolveRowLink } from './widget-sql';

describe('resolveRowLink', () => {
  const link = {
    boardId: '{storage}-project',
    parameters: [
      { id: 'projectId', column: '__key__' },
      { id: 'from', value: 'my-data' },
    ],
  };

  it('fills the board id and parameters from the row', () => {
    expect(resolveRowLink(link, { __key__: 'p1', storage: 'github.com' })).toEqual({
      boardId: 'github.com-project',
      parameters: { projectId: 'p1', from: 'my-data' },
    });
    expect(resolveRowLink({ boardId: 'b' }, {})).toEqual({ boardId: 'b', parameters: {} });
  });

  it('gives no link when a value is missing or null', () => {
    expect(resolveRowLink(link, { __key__: 'p1' })).toBeUndefined();
    expect(resolveRowLink(link, { __key__: null, storage: 'firestore' })).toBeUndefined();
    expect(resolveRowLink({ boardId: 'b', parameters: [{ id: 'p' }] }, {})).toBeUndefined();
  });

  it('gives no link when the filled-in board id is not safe', () => {
    for (const storage of ['a/b', '..', '.x'])
      expect(resolveRowLink({ boardId: '{storage}' }, { storage })).toBeUndefined();
  });
});
