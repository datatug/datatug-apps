import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';

import {
  NewProjectService,
  safeNewProjectReturnUrl,
} from './new-project.service';
import { provideMockErrorLogger } from '../../testing/error-logger.spec-helper';

describe('NewProjectService', () => {
  let service: NewProjectService;
  const navigate = vi.fn(() => Promise.resolve(true));

  beforeEach(() => {
    navigate.mockClear();
    TestBed.configureTestingModule({
      providers: [
        NewProjectService,
        { provide: Router, useValue: { url: '/store/firestore', navigate } },
        provideMockErrorLogger(),
      ],
    });
    service = TestBed.inject(NewProjectService);
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });

  it('navigates to a route with only the optional store and a safe return path', () => {
    service.navigateToNewProjectPage('github', '/store/github.com?code=secret');
    expect(navigate).toHaveBeenCalledWith(['/new-project'], {
      queryParams: { store: 'github', returnUrl: '/store/github.com' },
    });
  });

  it('carries the immutable copy source and demo return path into setup', () => {
    const source = {
      kind: 'github-project' as const,
      repositoryID: 42,
      owner: 'datatug',
      name: 'demo',
      folder: 'demo-project-1',
      branch: 'main',
      commit: 'a'.repeat(40),
      tree: 'b'.repeat(40),
    };
    service.navigateToNewProjectPage(
      'github',
      '/demo/sqlite/chinook',
      undefined,
      source,
    );
    expect(navigate).toHaveBeenCalledWith(['/new-project'], {
      queryParams: {
        store: 'github',
        source: JSON.stringify(source),
        returnUrl: '/demo/sqlite/chinook',
      },
    });
  });

  it('carries consumed Business checkout context into project creation as request intent', () => {
    service.navigateToNewProjectPage('github', '/', {
      billingIntent: 'space_business',
      spaceID: 'space-a',
    });
    expect(navigate).toHaveBeenCalledWith(['/new-project'], {
      queryParams: {
        store: 'github',
        billingIntent: 'space_business',
        spaceID: 'space-a',
        returnUrl: '/',
      },
    });
  });

  it.each([
    ['https://evil.example', '/'],
    ['//evil.example/path', '/'],
    ['/new-project?returnUrl=/new-project', '/'],
    ['/store/firestore?code=secret#fragment', '/store/firestore'],
  ])('validates return URL %s to %s', (value, expected) => {
    expect(safeNewProjectReturnUrl(value)).toBe(expected);
  });
});

describe('saved-query copy return identity', () => {
  const path =
    '/project/github.com/datatug/datatug-demo-project/demo-project-1/-/query/artists%2Fartists_with_albums';
  const id = 'artists/artists_with_albums';
  it.each(['text', 'builder'])(
    'preserves the saved query and valid %s editor across both sanitizer passes',
    (editor) => {
      const actual = safeNewProjectReturnUrl(
        path + '?id=' + encodeURIComponent(id) + '&editor=' + editor,
      );
      expect(actual).toBe(
        path + '?id=artists%2Fartists_with_albums&editor=' + editor,
      );
      expect(safeNewProjectReturnUrl(actual)).toBe(actual);
    },
  );
  it('preserves validated GitHub revision and hosted transport context without carrying execution controls', () => {
    const actual = safeNewProjectReturnUrl(
      path +
        '?id=' +
        encodeURIComponent(id) +
        '&ref=feature%2Fread&projectApi=cloud&branch=work&editor=text&env=DEV&runtime=browser&run=1&autoRun=true&result=private&demoDraft=private&code=secret&state=secret&token=secret&returnUrl=https://evil.example#fragment',
    );
    expect(actual).toBe(
      path +
        '?id=artists%2Fartists_with_albums&ref=feature%2Fread&projectApi=cloud&branch=work&editor=text',
    );
    expect(safeNewProjectReturnUrl(actual)).toBe(actual);
  });
  it('preserves the actual native and Space query route contracts', () => {
    expect(
      safeNewProjectReturnUrl(
        '/store/local/project/mine/query/team%2Freport?id=team%2Freport&projectApi=local&branch=main&editor=text',
      ),
    ).toBe(
      '/store/local/project/mine/query/team%2Freport?id=team%2Freport&projectApi=local&branch=main&editor=text',
    );
    expect(
      safeNewProjectReturnUrl(
        '/space/s1/store/firestore/project/p1/query/folder%2Fquery?id=folder%2Fquery&editor=text',
      ),
    ).toBe(
      '/space/s1/store/firestore/project/p1/query/folder%2Fquery?id=folder%2Fquery&editor=text',
    );
  });
  it('uses the existing project page contract rather than narrowing supported query names', () => {
    const route =
      '/store/local/project/mine/query/' +
      encodeURIComponent('folder/café report');
    expect(
      safeNewProjectReturnUrl(
        route + '?id=' + encodeURIComponent('folder/café report'),
      ),
    ).toBe(route + '?id=folder%2Fcaf%C3%A9+report');
  });
  it.each([
    '?id=',
    '?id=artists%2Fartists_with_albums&id=artists%2Fartists_with_albums',
    '?id=different',
    '?id=..%2Fsecret',
    '?id=artists%2F%00',
    '?id=artists%2Fartists_with_albums&ref=a&ref=b',
    '?id=artists%2Fartists_with_albums&projectApi=cloud',
    '?id=artists%2Fartists_with_albums&projectApi=local&branch=main',
    '?id=artists%2Fartists_with_albums&projectApi=cloud&branch=a&branch=b',
    '?id=artists%2Fartists_with_albums&branch=work',
  ])('refuses ambiguous or invalid saved-query scope %s', (query) => {
    expect(safeNewProjectReturnUrl(path + query)).toBe('/');
  });
  it('drops invalid editor choices and unknown selectors while retaining only valid saved identity', () => {
    expect(
      safeNewProjectReturnUrl(
        path +
          '?id=' +
          encodeURIComponent(id) +
          '&editor=unsafe&runtime=project&unknown=value',
      ),
    ).toBe(path + '?id=artists%2Fartists_with_albums');
  });
  it.each([
    '/\\evil.example/query/q?id=q',
    '//evil.example/query/q?id=q',
    '/new-project/query/q?id=q',
    '/new-project?returnUrl=' + encodeURIComponent(path),
  ])('retains the external and recursive return guards for %s', (value) => {
    expect(safeNewProjectReturnUrl(value)).toBe('/');
  });
});
