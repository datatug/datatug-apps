import { TestBed } from '@angular/core/testing';
import { DefaultUrlSerializer, Router, UrlSegment } from '@angular/router';
import { Observable, of, throwError } from 'rxjs';
import { GithubProjectReaderService } from '../services/repo/github/github-project-reader.service';
import { savedQueryIsMissing } from './project-query-exists.guard';

const GITHUB_PATH =
  '/project/github.com/datatug/demo/tree/HEAD/demo-project-1/-/query/does/not-exist';

describe('savedQueryIsMissing', () => {
  function run(options: {
    url: string;
    state?: unknown;
    hasQuery?: Observable<boolean>;
    id?: string;
    matrixRef?: string;
    foreignMatrixRef?: string;
    reader?: ReturnType<typeof vi.fn>;
  }): Promise<boolean> {
    const tree = new DefaultUrlSerializer().parse(options.url);
    const hasQuery =
      options.reader ?? vi.fn(() => options.hasQuery ?? of(false));
    const projectSegments = tree.root.children['primary']?.segments;
    if (options.matrixRef !== undefined && projectSegments?.[3])
      projectSegments[3].parameters['ref'] = options.matrixRef;
    if (options.foreignMatrixRef !== undefined && projectSegments?.[4])
      projectSegments[4].parameters['ref'] = options.foreignMatrixRef;
    TestBed.configureTestingModule({
      providers: [
        {
          provide: Router,
          useValue: {
            getCurrentNavigation: () => ({
              extractedUrl: tree,
              extras: { state: options.state },
            }),
          },
        },
        { provide: GithubProjectReaderService, useValue: { hasQuery } },
      ],
    });
    const segments = [
      new UrlSegment('query', {}),
      ...(options.id
        ? [new UrlSegment(options.id, {})]
        : [new UrlSegment('does', {}), new UrlSegment('not-exist', {})]),
    ];
    return TestBed.runInInjectionContext(
      () =>
        savedQueryIsMissing(
          {} as never,
          segments,
          {} as never,
        ) as Promise<boolean>,
    );
  }

  beforeEach(() => TestBed.resetTestingModule());

  it('is true for a cold GitHub project address whose tree has no such query', async () => {
    expect(await run({ url: GITHUB_PATH })).toBe(true);
  });

  it('falls through (false) when the query exists', async () => {
    expect(await run({ url: GITHUB_PATH, hasQuery: of(true) })).toBe(false);
  });

  it('falls through when the tree could not be read (rate limit, outage)', async () => {
    expect(
      await run({
        url: GITHUB_PATH,
        hasQuery: throwError(() => new Error('rate limited')),
      }),
    ).toBe(false);
  });

  it('falls through for an in-app navigation that carries state', async () => {
    expect(await run({ url: GITHUB_PATH, state: { action: 'create' } })).toBe(
      false,
    );
  });

  it('falls through for a draft or result editor address', async () => {
    expect(await run({ url: `${GITHUB_PATH}?draft=1` })).toBe(false);
    TestBed.resetTestingModule();
    expect(await run({ url: `${GITHUB_PATH}?result=abc` })).toBe(false);
  });

  it('falls through for a store that is not a short GitHub address', async () => {
    expect(await run({ url: '/project/localhost:8989/demo/-/query/x' })).toBe(
      false,
    );
  });
  it('checks a cold pinned source using the actual repository matrix ref and exact folder query ID', async () => {
    const reader = vi.fn(() => of(true));
    expect(
      await run({
        url: '/project/github.com/o/r/folder/-/query/demodb%2Fcustomers?id=demodb%2Fcustomers',
        id: 'demodb/customers',
        matrixRef: 'release-one',
        reader,
      }),
    ).toBe(false);
    expect(reader).toHaveBeenCalledExactlyOnceWith(
      'r@o@folder@release-one',
      'demodb/customers',
    );
  });

  it('keeps a refused pinned-source read unproved without probing the default branch', async () => {
    const reader = vi.fn(() =>
      throwError(() => new Error('The selected source refused this read.')),
    );
    expect(
      await run({
        url: '/project/github.com/o/r/folder/-/query/demodb%2Fcustomers',
        id: 'demodb/customers',
        matrixRef: 'release-one',
        reader,
      }),
    ).toBe(false);
    expect(reader).toHaveBeenCalledExactlyOnceWith(
      'r@o@folder@release-one',
      'demodb/customers',
    );
  });

  it.each([
    { query: '?ref=unverified' },
    { query: '?ref=one&ref=two' },
    { query: '?ref=other', matrixRef: 'release-one' },
    { query: '', matrixRef: '' },
    { query: '', matrixRef: '../other' },
    { query: '', foreignMatrixRef: 'other' },
  ])(
    'does not read a default or guessed source for an unknown/ambiguous ref %j',
    async ({ query, matrixRef, foreignMatrixRef }) => {
      const reader = vi.fn(() => of(false));
      expect(
        await run({
          url: '/project/github.com/o/r/folder/-/query/x' + query,
          matrixRef,
          foreignMatrixRef,
          reader,
        }),
      ).toBe(false);
      expect(reader).not.toHaveBeenCalled();
    },
  );
});
