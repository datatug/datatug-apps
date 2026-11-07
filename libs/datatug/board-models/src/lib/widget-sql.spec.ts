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

  it('opens a query of another project', () => {
    expect(
      resolveRowLink(
        { queryId: '{query}', projectId: '{project}', storeId: 'github.com' },
        { query: 'sales/top', project: 'p1@org' },
      ),
    ).toEqual({ queryId: 'sales/top', projectId: 'p1@org', storeId: 'github.com', parameters: {} });
  });

  it('takes a store from a row only when it is a known one', () => {
    const link = { boardId: 'b', projectId: 'p', storeId: '{store}' };
    for (const store of ['firestore', 'github.com']) {
      expect(resolveRowLink(link, { store })?.storeId).toBe(store);
    }
    for (const store of ['http-evil.example', 'evil.example:443', 'other']) {
      expect(resolveRowLink(link, { store })).toBeUndefined();
    }
    expect(resolveRowLink({ ...link, storeId: 'my-agent' }, {})?.storeId).toBe('my-agent');
  });

  it('treats an unvalidated null as absent rather than throwing', () => {
    expect(resolveRowLink({ boardId: 'b', projectId: null as never }, {})).toEqual({
      boardId: 'b',
      parameters: {},
    });
  });

  it.each([
    [{ queryId: 1 }],
    [{ boardId: 1 }],
    [{ queryId: 'q', projectId: 1 }],
    [{ queryId: 'q', storeId: [] }],
    [{ queryId: 'q', storeId: 1 }],
  ])('gives no link for the unvalidated %j', (link) => {
    expect(resolveRowLink(link as never, {})).toBeUndefined();
  });

  it('gives no link for an unsafe project or query value', () => {
    const link = { queryId: '{query}', projectId: '{project}' };
    expect(resolveRowLink(link, { query: 'q', project: 'a/b' })).toBeUndefined();
    for (const query of ['../x', 'a/../b', 'a//b', '/a', 'a/', '.'])
      expect(resolveRowLink(link, { query, project: 'p' })).toBeUndefined();
  });

  it('needs exactly one of board and query', () => {
    expect(resolveRowLink({}, {})).toBeUndefined();
    expect(resolveRowLink({ boardId: 'b', queryId: 'q' }, {})).toBeUndefined();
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
