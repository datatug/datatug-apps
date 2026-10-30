import { TestBed } from '@angular/core/testing';
import { Firestore } from 'firebase/firestore';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  QueryType,
  type IQueryDef,
  type ITextQueryRequest,
} from '../models/definition/query-def';
import { BrowserFirestoreQueryService } from './browser-firestore-query.service';
import { DatatugContextVariablesService } from './context-variables/datatug-context-variables';

// The real read-only runner (@dalgo/firestore/tugql) over a recorded Firestore SDK.
const sdk = vi.hoisted(() => ({
  doc: vi.fn((_firestore: unknown, path: string) => ({
    path,
    id: path.split('/').pop(),
  })),
  getDoc: vi.fn(async (ref: { path: string; id: string }) => ({
    id: ref.id,
    exists: () => true,
    data: () => ({ title: 'Alex' }),
  })),
  getDocs: vi.fn(async () => ({ docs: [] })),
}));

vi.mock('firebase/firestore', async (importOriginal) => ({
  ...(await importOriginal<typeof import('firebase/firestore')>()),
  ...sdk,
}));

describe('browser-firestore key equality', () => {
  afterEach(() => vi.clearAllMocks());

  // my-data-project#ac:key-equality-reads-one-document
  it('reads exactly the one users/{uid} document, with no collection query', async () => {
    const firestore = { app: { options: { projectId: 'sneat-eur3-1' } } };
    TestBed.configureTestingModule({
      providers: [
        { provide: Firestore, useValue: firestore },
        {
          provide: DatatugContextVariablesService,
          useValue: {
            current: () =>
              Promise.resolve({
                signedIn: true,
                values: { SneatUserID: 'u1', SneatUserPersonalSpaceID: 'p9' },
                missing: {},
              }),
          },
        },
      ],
    });
    const definition: IQueryDef = {
      id: 'my-user-record',
      connectionId: 'datatug',
      request: {
        queryType: QueryType.TugQL,
        text: 'from users\nwhere __key__ = @SneatUserID\n',
      } as ITextQueryRequest,
    };
    const projectRef = { storeId: 'github.com', projectId: 'datatug/my-data' };
    const result = await TestBed.inject(BrowserFirestoreQueryService).execute(
      {
        projectRef,
        definition,
        connection: { id: 'datatug', storage: 'firestore' },
        target: { kind: 'browser-firestore' },
      },
      { projectRef, definition },
    );
    expect(sdk.getDoc).toHaveBeenCalledOnce();
    expect(sdk.doc).toHaveBeenCalledWith(firestore, 'users/u1');
    expect(sdk.getDocs).not.toHaveBeenCalled();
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
});
