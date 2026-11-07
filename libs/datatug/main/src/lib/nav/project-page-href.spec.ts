import { describe, expect, it } from 'vitest';
import {
  projectHomePage,
  projectPageHref,
  projectPageInCurrentSession,
} from './project-page-href';

describe('projectPageHref (G-A1c)', () => {
  it.each([
    // [store id, project id, page, the address]
    [
      'github.com',
      'chinook-demo@datatug@',
      undefined,
      '/project/github.com/datatug/chinook-demo',
    ],
    [
      'github.com',
      'chinook-demo@datatug@',
      'queries',
      '/project/github.com/datatug/chinook-demo/queries',
    ],
    ['github', 'r@o@d', 'entities', '/project/github.com/o/r/d/-/entities'],
    [
      'github.com',
      'r@o@@v1.0.0',
      ['query', 'a/b'],
      '/project/github.com/o/r/query/a%2Fb?ref=v1.0.0',
    ],
    ['localhost:8989', 'p1', undefined, '/store/localhost:8989/project/p1'],
    [
      'localhost:8989',
      'p1',
      'queries',
      '/store/localhost:8989/project/p1/queries',
    ],
    [
      'http://localhost:8989',
      'p1',
      'entities',
      '/store/http-localhost:8989/project/p1/entities',
    ],
    ['firestore', 'p1', 'entities', '/store/firestore/project/p1/entities'],
  ])('%s project %s page %j is at %s', (storeId, projectId, page, address) => {
    expect(projectPageHref({ storeId, projectId }, page)).toBe(address);
  });

  it.each([
    ['no project yet', undefined],
    [
      'a project with no exact address',
      { storeId: 'localhost:8989', projectId: '50%' },
    ],
    ['a project without a store', { storeId: '', projectId: 'p1' }],
  ])('is the root for %s', (_name, ref) => {
    expect(projectPageHref(ref, 'queries')).toBe('/');
  });
});

describe('projectHomePage (first-cloud-project-journey AC projects-listed)', () => {
  const space = { storeId: 'firestore', spaceID: 'S1', projectId: 'p1' };
  it('opens a Space project at its Overview when no page is named', () => {
    expect(projectHomePage(space, undefined)).toBe('overview');
    expect(projectPageHref(space)).toBe(
      '/space/S1/store/firestore/project/p1/overview',
    );
  });
  it('keeps a named page, and the bare address of every other project', () => {
    expect(projectHomePage(space, 'queries')).toBe('queries');
    expect(projectPageHref(space, 'queries')).toBe(
      '/space/S1/store/firestore/project/p1/queries',
    );
    expect(
      projectHomePage({ storeId: 'firestore', projectId: 'p1' }, undefined),
    ).toBeUndefined();
    expect(
      projectHomePage(
        { storeId: 'localhost:8989', projectId: 'p1' },
        undefined,
      ),
    ).toBeUndefined();
  });
});

describe('projectPageInCurrentSession', () => {
  it('keeps Meanings inside the current session', () => {
    const ref = { storeId: 'github.com', projectId: 'r@o@d' };
    const url = '/project/github.com/o/r/d/-/sessions/abc/overview';
    expect(projectPageInCurrentSession(ref, 'meanings', url)).toEqual([
      'sessions',
      'abc',
      'meanings',
    ]);
  });
});

describe('public sample Session navigation', () => {
  const ref = {
    storeId: 'github.com',
    projectId: 'repo@owner@folder/deep@release/context',
  };
  const base = '/project/github.com/owner/repo/folder/deep/-';
  it('leaves the static example namespace without treating examples as a saved Session', () => {
    const url = `${base}/sessions/examples/customer-coverage-investigation?ref=release/context`;
    for (const page of ['overview', 'queries']) {
      expect(projectPageInCurrentSession(ref, page, url)).toBe(page);
      expect(projectPageHref(ref, page, url)).toBe(
        `${base}/${page}?ref=release/context`,
      );
    }
  });
  it('retains a real Session and refuses to carry one across different GitHub refs', () => {
    const url = `${base}/sessions/session-a/overview?ref=release/context`;
    expect(projectPageHref(ref, 'queries', url)).toBe(
      `${base}/sessions/session-a/queries?ref=release/context`,
    );
    const otherRef = { ...ref, projectId: 'repo@owner@folder/deep@other' };
    expect(projectPageHref(otherRef, 'queries', url)).toBe(
      `${base}/queries?ref=other`,
    );
  });
});
