import { TestBed } from '@angular/core/testing';
import { Firestore } from 'firebase/firestore';
import { Subject, of, throwError } from 'rxjs';
import { ProjectQueryApiService } from '../project/project-query-api.service';
import { IProjectSummary } from '../../models/definition/project';
import {
  DatatugStoreFirestoreService,
  FIRESTORE_PROJECTS_COLLECTION,
} from './datatug-store.service.firestore';

const { docMock, docDataMock, docSnapshotsMock } = vi.hoisted(() => ({
  docMock: vi.fn<(...args: unknown[]) => { path: string }>(() => ({
    path: 'stub',
  })),
  docDataMock: vi.fn(),
  docSnapshotsMock: vi.fn(),
}));

vi.mock('firebase/firestore', async (importOriginal) => ({
  ...(await importOriginal<typeof import('firebase/firestore')>()),
  doc: (...args: unknown[]) => docMock(...args),
}));

vi.mock('./firestore-observables', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./firestore-observables')>()),
  docData: (...args: unknown[]) => docDataMock(...args),
  docSnapshots: (...args: unknown[]) => docSnapshotsMock(...args),
}));

describe('DatatugStoreFirestoreService.getProjectSummary', () => {
  let service: DatatugStoreFirestoreService;

  beforeEach(() => {
    docMock.mockClear();
    docDataMock.mockClear();
    TestBed.configureTestingModule({
      providers: [
        DatatugStoreFirestoreService,
        { provide: Firestore, useValue: {} },
      ],
    });
    service = TestBed.inject(DatatugStoreFirestoreService);
  });

  it('watches the cloud project record and adds the project id', () => {
    // A Subject, not of(...): the summary must arrive after the caller has
    // subscribed, the way Firestore emits.
    const project$ = new Subject<IProjectSummary | undefined>();
    docDataMock.mockReturnValue(project$.asObservable());

    const received: (IProjectSummary | undefined)[] = [];
    service
      .getProjectSummary('X91FirPb')
      .subscribe((summary) => received.push(summary));

    expect(docMock).toHaveBeenCalledWith(
      expect.anything(),
      FIRESTORE_PROJECTS_COLLECTION,
      'X91FirPb',
    );

    project$.next({ title: 'Project 1' } as IProjectSummary);

    // The record itself has no `id` field (the document id is the project id),
    // so the summary carries it — pages and caches key off it.
    expect(received).toEqual([{ title: 'Project 1', id: 'X91FirPb' }]);
  });

  it('reads nested items only from the global extension project', () => {
    docSnapshotsMock.mockReturnValue(of({ exists: () => false }));
    const values: unknown[] = [];
    service
      .watchProjectItem('same', '/queries/~')
      .subscribe((v) => values.push(v));
    expect(docMock.mock.calls).toEqual([
      [expect.anything(), 'ext/datatug/projects/same/queries/~'],
    ]);
    expect(values).toEqual([null]);
    expect(docDataMock).not.toHaveBeenCalled();
  });

  it('emits undefined for a project record that does not exist', () => {
    docDataMock.mockReturnValue(of(undefined));

    const received: (IProjectSummary | undefined)[] = [];
    service
      .getProjectSummary('missing')
      .subscribe((summary) => received.push(summary));

    expect(received).toEqual([undefined]);
  });

  it('rejects an empty project id without touching Firestore', () => {
    let error: unknown;
    service.getProjectSummary('').subscribe({ error: (err) => (error = err) });

    expect(error).toBe('projectId is a required parameter');
    expect(docMock).not.toHaveBeenCalled();
  });
});

describe('Space-owned project metadata uses backend authority', () => {
  let service: DatatugStoreFirestoreService;
  let summary: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    docMock.mockClear();
    docDataMock.mockClear();
    summary = vi.fn(() =>
      of({ title: 'Shared', access: 'protected', dedicatedSpace: true }),
    );
    TestBed.configureTestingModule({
      providers: [
        DatatugStoreFirestoreService,
        { provide: Firestore, useValue: {} },
        { provide: ProjectQueryApiService, useValue: { summary } },
      ],
    });
    service = TestBed.inject(DatatugStoreFirestoreService);
  });
  it('routes every Space/project identity to the current API without touching raw documents', () => {
    const values: unknown[] = [];
    for (const spaceID of ['S1', 'S2'])
      service
        .getSharedProjectSummary({
          storeId: 'firestore',
          spaceID,
          projectId: 'same',
        })
        .subscribe((value) => values.push(value));
    expect(summary.mock.calls).toEqual([
      [{ storeId: 'firestore', spaceID: 'S1', projectId: 'same' }],
      [{ storeId: 'firestore', spaceID: 'S2', projectId: 'same' }],
    ]);
    expect(values).toEqual([
      {
        id: 'same',
        title: 'Shared',
        access: 'protected',
        dedicatedSpace: true,
      },
      {
        id: 'same',
        title: 'Shared',
        access: 'protected',
        dedicatedSpace: true,
      },
    ]);
    expect(docMock).not.toHaveBeenCalled();
    expect(docDataMock).not.toHaveBeenCalled();
  });
  it('propagates backend denial without a raw or private-record fallback', () => {
    summary.mockReturnValueOnce(throwError(() => new Error('denied')));
    let error: unknown;
    service
      .getSharedProjectSummary({
        storeId: 'firestore',
        spaceID: 'S1',
        projectId: 'p',
      })
      .subscribe({ error: (value) => (error = value) });
    expect(error).toEqual(new Error('denied'));
    expect(docMock).not.toHaveBeenCalled();
    expect(docDataMock).not.toHaveBeenCalled();
  });
  it.each(['', '../S1', 'x/y'])(
    'rejects invalid Space %s before any request',
    (spaceID) => {
      service
        .getSharedProjectSummary({
          storeId: 'firestore',
          spaceID,
          projectId: 'p',
        })
        .subscribe({ error: () => undefined });
      expect(summary).not.toHaveBeenCalled();
      expect(docMock).not.toHaveBeenCalled();
    },
  );
});
