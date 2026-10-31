import {
  editBoardDefinition,
  parseHostedBoardDefinition,
  validateHostedBoardDefinition,
  validateHostedWidget,
  validateProjectCard,
} from './board-definition-edit';
import { Board } from './board';
const board = (): Board => ({
  id: 'board',
  title: 'Shipping',
  rows: [
    {
      cards: [
        {
          id: 'tabs',
          title: 'Evidence',
          widget: {
            name: 'tabs',
            data: {
              tabs: [
                {
                  id: 'receipt',
                  title: 'Receipt',
                  widget: {
                    name: 'SQL',
                    data: {
                      sql: {
                        queryId: 'shipping/receipt',
                        parameters: [{ id: 'order_id', value: 11045 }],
                      },
                    },
                  },
                },
              ],
            },
          },
        },
        {
          id: 'query',
          title: 'Assignment',
          widget: {
            name: 'SQL',
            data: {
              sql: {
                queryId: 'shipping/assignment',
                parameters: [{ id: 'order_id', value: 11045 }],
              },
            },
          },
        },
      ],
    },
  ],
});
describe('canonical durable board definition edits', () => {
  it('preserves untouched nested definitions and edits only canonical saved-query bindings', () => {
    const original = board();
    const before = JSON.stringify(original);
    let next = editBoardDefinition(
      original,
      { type: 'title', title: 'Reviewed shipping' },
      [],
    );
    next = editBoardDefinition(
      next,
      {
        type: 'add-query',
        cardId: 'new',
        queryId: 'shipping/readiness',
        title: 'Readiness',
      },
      ['shipping/readiness'],
    );
    next = editBoardDefinition(
      next,
      {
        type: 'bind-query',
        cardId: 'new',
        parameterId: 'order_id',
        value: 11062,
      },
      [],
    );
    expect(next.rows?.[0].cards?.[0]).toEqual(original.rows?.[0].cards?.[0]);
    expect(JSON.stringify(original)).toBe(before);
    expect(
      (next.rows?.[1].cards?.[0].widget?.data as { sql: unknown }).sql,
    ).toEqual({
      queryId: 'shipping/readiness',
      parameters: [{ id: 'order_id', value: 11062 }],
    });
    next = editBoardDefinition(
      next,
      { type: 'remove-card', cardId: 'new' },
      [],
    );
    expect(next.rows?.flatMap((row) => row.cards ?? []).length).toBe(2);
  });
  it('turns an inline card into a project card reference', () => {
    const next = editBoardDefinition(
      board(),
      {
        type: 'set-card-ref',
        cardId: 'tabs',
        ref: { cardId: 'evidence', parameters: [{ id: 'p', boardParameterId: 'p' }] },
      },
      [],
    );
    const cell = next.rows?.[0].cards?.[0];
    expect(cell?.widget).toBeUndefined();
    expect(cell?.ref?.cardId).toBe('evidence');
    expect(() =>
      editBoardDefinition(
        board(),
        { type: 'set-card-ref', cardId: 'tabs', ref: { cardId: 'bad id' } },
        [],
      ),
    ).toThrow();
    expect(() =>
      editBoardDefinition(
        board(),
        { type: 'set-card-ref', cardId: 'nope', ref: { cardId: 'x' } },
        [],
      ),
    ).toThrow();
  });
  it('refuses source text, unsupported graph fields and unlisted saved queries without loss', () => {
    expect(() =>
      validateHostedBoardDefinition({ id: 'missing-title' } as Board),
    ).toThrow('incomplete');
    const value = board();
    expect(() =>
      editBoardDefinition(
        value,
        { type: 'add-query', cardId: 'a', title: 'a', queryId: 'foreign' },
        [],
      ),
    ).toThrow('currently available');
    const raw = board();
    const rawData = raw.rows?.[0].cards?.[1].widget?.data as
      | { sql: object }
      | undefined;
    if (!rawData) throw new Error('Expected saved-query fixture.');
    rawData.sql = {
      queryId: 'q',
      text: 'SELECT secret',
    };
    expect(() => validateHostedBoardDefinition(raw)).toThrow('inline SQL');
    const unknown = board() as Board & { privateRows: unknown[] };
    unknown.privateRows = [1];
    expect(() => validateHostedBoardDefinition(unknown)).toThrow('Unsupported');
  });
  it('rejects inline lookups and object payloads before the session definition journal', () => {
    const value = board();
    value.parameters = [
      {
        id: 'order',
        type: 'integer',
        lookup: { db: 'private', sql: 'SELECT secret', keyFields: ['id'] },
      },
    ];
    expect(() => validateHostedBoardDefinition(value)).toThrow(
      'inline lookups',
    );
    value.parameters = [
      { id: 'order', type: 'custom', defaultValue: { rows: ['protected'] } },
    ];
    expect(() => validateHostedBoardDefinition(value)).toThrow(
      'parameter definition',
    );
    expect(() =>
      editBoardDefinition(
        board(),
        {
          type: 'bind-query',
          cardId: 'query',
          parameterId: 'order_id',
          value: { rows: ['protected'] },
        },
        [],
      ),
    ).toThrow('parameter binding');
  });
  it('rejects unsafe literals before new saves and raw unsafe binding tokens before parsing', () => {
    expect(() =>
      editBoardDefinition(
        board(),
        {
          type: 'bind-query',
          cardId: 'query',
          parameterId: 'order_id',
          value: Number.MAX_SAFE_INTEGER + 1,
        },
        [],
      ),
    ).toThrow('numeric precision');
    expect(() =>
      parseHostedBoardDefinition(
        '{"id":"b","title":"b","rows":[{"cards":[{"id":"c","title":"c","widget":{"name":"SQL","data":{"sql":{"queryId":"q","parameters":[{"id":"p","value":9007199254740993}]}}}}]}]}',
      ),
    ).toThrow('numeric precision');
    expect(() =>
      parseHostedBoardDefinition('{"id":"b","title":"unterminated'),
    ).toThrow();
    expect(() =>
      parseHostedBoardDefinition(' '.repeat(256 * 1024 + 1)),
    ).toThrow('read limit');
    const result = parseHostedBoardDefinition(
      '{"id":"b","title":"b","parameters":[{"id":"fraction","type":"number","defaultValue":1e-7}]}',
    );
    expect(result.parameters?.[0].defaultValue).toBe(1e-7);
  });
  it('changes query identity without carrying unrelated old bindings', () => {
    const next = editBoardDefinition(
      board(),
      { type: 'set-query', cardId: 'query', queryId: 'shipping/receipt' },
      ['shipping/receipt'],
    );
    expect(
      (
        next.rows?.[0].cards?.[1].widget?.data as {
          sql: { parameters: unknown[] };
        }
      ).sql.parameters,
    ).toEqual([]);
  });
});

describe('row links', () => {
  const widget = (rowLink: unknown) => ({ name: 'SQL', data: { sql: { queryId: 'q', rowLink } } });
  const good = { boardId: '{storage}-project', parameters: [{ id: 'projectId', column: '__key__' }] };

  it('a project card keeps one', () => {
    expect(
      validateProjectCard({ id: 'c', title: 'C', widget: widget(good) }).widget,
    ).toEqual(widget(good));
  });

  it('a project card keeps a link to a query of another project', () => {
    const link = { queryId: '{query}', projectId: '{project}', storeId: 'github.com' };
    expect(validateProjectCard({ id: 'c', title: 'C', widget: widget(link) }).widget).toEqual(widget(link));
  });

  it('a hosted board widget refuses one', () => {
    expect(() => validateHostedWidget(widget(good) as never, 0)).toThrow();
  });

  it.each([
    [{}],
    [{ boardId: 'b', extra: 1 }],
    [{ boardId: 'b', queryId: 'q' }],
    [{ queryId: 'q', projectId: '' }],
    [{ queryId: 'q', storeId: '' }],
    [{ queryId: 'q', storeId: 1 }],
    [{ queryId: 1 }],
    [{ boardId: null, queryId: 'q' }],
    [{ boardId: 'b', queryId: null }],
    [{ boardId: 'b', projectId: null }],
    [{ boardId: 'b', storeId: null }],
    [{ boardId: '', queryId: 'q' }],
    [{ boardId: 'b', queryId: '' }],
    [{ boardId: 'b', parameters: {} }],
    [{ boardId: 'b', parameters: [{ column: 'c' }] }],
    [{ boardId: 'b', parameters: [{ id: 'p' }] }],
    [{ boardId: 'b', parameters: [{ id: 'p', value: '' }] }],
    [{ boardId: 'b', parameters: [{ id: 'env', value: 'x' }] }],
    [{ boardId: 'b', parameters: [{ id: 'p', column: 'c', value: 'v' }] }],
  ])('a project card refuses %j', (rowLink) => {
    expect(() => validateProjectCard({ id: 'c', title: 'C', widget: widget(rowLink) })).toThrow(
      /row link/u,
    );
  });
});
