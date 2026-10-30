import { TestBed } from '@angular/core/testing';
import type { TugQLResolved } from '@dalgo/core';
import { FirestoreTugQLRefusedError } from '@dalgo/firestore/tugql';
import { Firestore } from 'firebase/firestore';
import { describe, expect, it, vi } from 'vitest';
import {
  QueryType,
  type IQueryDef,
  type ITextQueryRequest,
} from '../models/definition/query-def';
import {
  BROWSER_FIRESTORE_TUGQL_RUNNER,
  BrowserFirestoreQueryService,
} from './browser-firestore-query.service';
import {
  DatatugContextVariablesService,
  SIGN_IN_TO_VIEW_YOUR_DATA,
  type DatatugContextVariables,
} from './context-variables/datatug-context-variables';
import type {
  QueryConnectionDescriptor,
  QueryDispatchPlan,
  QueryDispatchRequest,
} from './query-dispatch';

const SIGNED_IN: DatatugContextVariables = {
  signedIn: true,
  values: { SneatUserID: 'u1', SneatUserPersonalSpaceID: 'p9' },
  missing: {},
};

function setup(
  variables: DatatugContextVariables = SIGNED_IN,
  rows: readonly Record<string, unknown>[] = [],
) {
  const run = vi.fn(async (_firestore: unknown, resolved: TugQLResolved) => ({
    columns: resolved.query.columns
      ? resolved.query.columns.map((column) => column.as ?? '')
      : [
          '__key__',
          ...new Set(
            rows.flatMap((row) =>
              Object.keys(row).filter((name) => name !== '__key__'),
            ),
          ),
        ],
    rows,
  }));
  const firestore = { app: { options: { projectId: 'sneat-eur3-1' } } };
  TestBed.configureTestingModule({
    providers: [
      { provide: Firestore, useValue: firestore },
      {
        provide: DatatugContextVariablesService,
        useValue: { current: () => Promise.resolve(variables) },
      },
      { provide: BROWSER_FIRESTORE_TUGQL_RUNNER, useValue: run },
    ],
  });
  return {
    service: TestBed.inject(BrowserFirestoreQueryService),
    run,
    firestore,
  };
}

const connection: QueryConnectionDescriptor = {
  id: 'datatug',
  title: 'My DataTug data',
  storage: 'firestore',
  source: 'sneat-eur3-1',
};

function query(
  text: string,
  parameters?: QueryDispatchRequest['parameters'],
): [QueryDispatchPlan, QueryDispatchRequest] {
  const definition: IQueryDef = {
    id: 'my-user-record',
    connectionId: 'datatug',
    request: { queryType: QueryType.TugQL, text } as ITextQueryRequest,
  };
  const projectRef = { storeId: 'github.com', projectId: 'datatug/my-data' };
  return [
    {
      projectRef,
      definition,
      connection,
      target: { kind: 'browser-firestore' },
    },
    {
      projectRef,
      definition,
      queryId: 'my-user-record',
      ...(parameters ? { parameters } : {}),
    },
  ];
}

describe('BrowserFirestoreQueryService', () => {
  // my-data-project#ac:key-equality-reads-one-document (the app side: @SneatUserID is bound to the uid)
  it('binds SneatUserID and returns the document with __key__ first', async () => {
    const { service, run, firestore } = setup(SIGNED_IN, [
      { __key__: 'u1', title: 'Alex' },
    ]);
    const result = await service.execute(
      ...query('from users\nwhere __key__ = @SneatUserID\n'),
    );
    expect(run).toHaveBeenCalledOnce();
    const [usedFirestore, resolved, options] = run.mock.calls[0] as unknown as [
      unknown,
      TugQLResolved,
      Record<string, unknown>,
    ];
    expect(usedFirestore).toBe(firestore);
    expect(resolved.query.from).toMatchObject({ name: 'users' });
    expect(resolved.query.where).toMatchObject({
      kind: 'comparison',
      operator: '==',
      left: { kind: 'field', field: { field: '__key__' } },
      right: { kind: 'literal', value: 'u1' },
    });
    expect(options).toMatchObject({
      maxFetchedRows: 1000,
      maxResultRows: 1000,
    });
    expect(result.recordset.columns.map((column) => column.name)).toEqual([
      '__key__',
      'title',
    ]);
    expect(result.recordset.rows).toEqual([
      [
        { type: 'string', value: 'u1' },
        { type: 'string', value: 'Alex' },
      ],
    ]);
  });

  // firestore-tugql-pushdown#ac:datatug-app-passes-no-opt-in
  it('never opts in to in-memory evaluation', async () => {
    const { service, run } = setup();
    await service.execute(
      ...query('from users\nwhere __key__ = @SneatUserID\n'),
    );
    expect(run).toHaveBeenCalledOnce();
    const [, , options] = run.mock.calls[0] as unknown as [
      unknown,
      TugQLResolved,
      Record<string, unknown>,
    ];
    expect(options).not.toHaveProperty('allowInMemoryEvaluation');
  });

  it('explains a query the adapter refuses to evaluate in memory', async () => {
    const { service, run } = setup();
    run.mockRejectedValueOnce(
      new FirestoreTugQLRefusedError('in_memory_evaluation', 'where', 'OR'),
    );
    await expect(
      service.execute(...query('from users\nwhere a = 1 or b = 2\n')),
    ).rejects.toThrow(/cannot run as a single Firestore query \(OR\)/u);
  });

  it('explains a query whose LIMIT and OFFSET exceed the row budget', async () => {
    const { service, run } = setup();
    run.mockRejectedValueOnce(
      new FirestoreTugQLRefusedError(
        'query_limit',
        'limit',
        'LIMIT + OFFSET exceeds 1000',
      ),
    );
    await expect(
      service.execute(...query('from users\nlimit 995\noffset 10\n')),
    ).rejects.toThrow(/reads more than 1000 rows/u);
  });

  it('substitutes the personal space into the collection path', async () => {
    const { service, run } = setup();
    await service.execute(
      ...query(
        'from spaces/{SneatUserPersonalSpaceID}/ext/datatug/projects\norder by title\n',
      ),
    );
    const resolved = run.mock.calls[0]?.[1] as TugQLResolved;
    expect(resolved.query.from).toMatchObject({
      schema: 'spaces/p9/ext/datatug',
      name: 'projects',
    });
  });

  it('shows a Firestore timestamp as an ISO date-time', async () => {
    const { service } = setup(SIGNED_IN, [
      {
        __key__: 'u1',
        created: { toDate: () => new Date('2026-10-29T10:00:00Z') },
      },
    ]);
    const result = await service.execute(
      ...query('from users\nwhere __key__ = @SneatUserID\n'),
    );
    expect(result.recordset.rows[0]?.[1]).toEqual({
      type: 'string',
      value: '2026-10-29T10:00:00.000Z',
    });
  });

  // my-data-project#ac:signed-out-visitor
  it('runs nothing for a signed-out visitor', async () => {
    const { service, run } = setup({
      signedIn: false,
      values: {},
      missing: { SneatUserID: SIGN_IN_TO_VIEW_YOUR_DATA },
    });
    await expect(
      service.execute(...query('from users\nwhere __key__ = @SneatUserID\n')),
    ).rejects.toThrow(SIGN_IN_TO_VIEW_YOUR_DATA);
    expect(run).not.toHaveBeenCalled();
  });

  // my-data-project#ac:unsafe-or-missing-value-refused
  it('refuses a query that needs a personal space the account does not have, before any read', async () => {
    const { service, run } = setup({
      signedIn: true,
      values: { SneatUserID: 'u1' },
      missing: {
        SneatUserPersonalSpaceID:
          'SneatUserPersonalSpaceID: your account has no personal space',
      },
    });
    await expect(
      service.execute(
        ...query(
          'from spaces/{SneatUserPersonalSpaceID}/ext/datatug/projects\norder by title\n',
        ),
      ),
    ).rejects.toThrow(
      'SneatUserPersonalSpaceID: your account has no personal space',
    );
    expect(run).not.toHaveBeenCalled();
  });

  it.each(['a/b', '..'])(
    'refuses projectId %s before any read',
    async (value) => {
      const { service, run } = setup();
      const text =
        'parameters (\n  @projectId string required\n)\nfrom spaces/{SneatUserPersonalSpaceID}/ext/datatug/projects/{projectId}/queries\n';
      await expect(
        service.execute(
          ...query(text, { projectId: { type: 'string', value } }),
        ),
      ).rejects.toThrow(/^projectId must be a single path segment/u);
      expect(run).not.toHaveBeenCalled();
    },
  );

  it('refuses a connection that names another Firebase project', async () => {
    const { service, run } = setup();
    const [plan, request] = query('from users\nwhere __key__ = @SneatUserID\n');
    await expect(
      service.execute(
        { ...plan, connection: { ...connection, source: 'someone-else' } },
        request,
      ),
    ).rejects.toThrow(/Firebase project someone-else/u);
    expect(run).not.toHaveBeenCalled();
  });
});
