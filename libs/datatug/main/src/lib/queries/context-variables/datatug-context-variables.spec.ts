import { TestBed } from '@angular/core/testing';
import { parseTugQL, resolveTugQL, type TugQLTree } from '@dalgo/core';
import { SneatUserService, type ISneatUserState } from '@sneat/auth-core';
import type { IUserRecord } from '@sneat/auth-models';
import { Subject } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  QueryType,
  type IQueryDef,
  type ITextQueryRequest,
} from '../../models/definition/query-def';
import { toProjectQueryWire } from '../project-query-contract';
import {
  assertNoReservedParameters,
  contextVariablesOf,
  DatatugContextVariablesService,
  missingContextVariableReason,
  personalSpaceId,
  ReservedParameterError,
  SIGN_IN_TO_VIEW_YOUR_DATA,
  usedContextVariables,
  USER_RECORD_UNREADABLE,
} from './datatug-context-variables';

const MY_PROJECTS =
  'from spaces/{SneatUserPersonalSpaceID}/ext/datatug/projects\norder by title\n';
const QUERIES_OF_A_PROJECT =
  'parameters (\n  @projectId string required\n)\nfrom spaces/{SneatUserPersonalSpaceID}/ext/datatug/projects/{projectId}/queries\n';
const MY_USER_RECORD = 'from users\nwhere __key__ = @SneatUserID\n';

function tree(source: string): TugQLTree {
  const parsed = parseTugQL(source);
  expect(parsed.diagnostics).toEqual([]);
  return parsed.document.tree as TugQLTree;
}

function signedIn(spaces: IUserRecord['spaces']): ISneatUserState {
  return {
    status: 'authenticated',
    user: { uid: 'u1' } as ISneatUserState['user'],
    record: { spaces } as IUserRecord,
    userRecordStatus: 'ready',
  };
}

const space = (type: string) =>
  ({ type, title: type, roles: [], userContactID: 'c' }) as never;

describe('personalSpaceId', () => {
  it('is the key of the single personal space', () => {
    expect(
      personalSpaceId({ fam1: space('family'), p9: space('personal') }),
    ).toEqual({ value: 'p9' });
  });
  it('gives the no-personal-space reason when there is none', () => {
    expect(personalSpaceId({ fam1: space('family') })).toEqual({
      reason: 'SneatUserPersonalSpaceID: your account has no personal space',
    });
    expect(personalSpaceId(undefined)).toEqual({
      reason: 'SneatUserPersonalSpaceID: your account has no personal space',
    });
  });
  it('gives no value when there are several', () => {
    expect(
      personalSpaceId({ a: space('personal'), b: space('personal') }),
    ).toEqual({
      reason:
        'SneatUserPersonalSpaceID: your account has more than one personal space',
    });
  });
});

describe('contextVariablesOf', () => {
  it('binds the uid and the personal space of a signed-in user', () => {
    expect(
      contextVariablesOf(
        signedIn({ fam1: space('family'), p9: space('personal') }),
      ),
    ).toEqual({
      signedIn: true,
      values: { SneatUserID: 'u1', SneatUserPersonalSpaceID: 'p9' },
      missing: {},
    });
  });
  it('asks a signed-out visitor to sign in', () => {
    const variables = contextVariablesOf({ status: 'notAuthenticated' });
    expect(variables.signedIn).toBe(false);
    expect(variables.values).toEqual({});
    expect(variables.missing.SneatUserID).toBe(SIGN_IN_TO_VIEW_YOUR_DATA);
  });
});

describe('DatatugContextVariablesService', () => {
  it('waits for the user record before answering', async () => {
    const userState = new Subject<ISneatUserState>();
    TestBed.configureTestingModule({
      providers: [{ provide: SneatUserService, useValue: { userState } }],
    });
    const pending = TestBed.inject(DatatugContextVariablesService).current();
    userState.next({ status: 'authenticating' });
    userState.next({
      status: 'authenticated',
      user: { uid: 'u1' } as ISneatUserState['user'],
      userRecordStatus: 'loading',
    });
    userState.next(signedIn({ p9: space('personal') }));
    await expect(pending).resolves.toEqual({
      signedIn: true,
      values: { SneatUserID: 'u1', SneatUserPersonalSpaceID: 'p9' },
      missing: {},
    });
  });
});

describe('DatatugContextVariablesService timeout', () => {
  afterEach(() => vi.useRealTimers());

  it('names the unreadable user record when the user state never settles', async () => {
    vi.useFakeTimers();
    const userState = new Subject<ISneatUserState>();
    TestBed.configureTestingModule({
      providers: [{ provide: SneatUserService, useValue: { userState } }],
    });
    const pending = TestBed.inject(DatatugContextVariablesService).current();
    const settled = expect(pending).rejects.toThrow(USER_RECORD_UNREADABLE);
    userState.next({ status: 'authenticated', user: { uid: 'u1' } as ISneatUserState['user'], userRecordStatus: 'loading' });
    await vi.advanceTimersByTimeAsync(10_000);
    await settled;
  });
});

describe('usedContextVariables and string literals', () => {
  it('ignores a string literal that looks like a variable', () => {
    expect(usedContextVariables(tree("from users\nwhere title = '{SneatUserID}'\n"))).toEqual([]);
    expect(usedContextVariables(tree("from users\nwhere title = '@SneatUserID'\n"))).toEqual([]);
  });
});

describe('missingContextVariableReason', () => {
  it('finds context variables used as values and as path segments', () => {
    expect(usedContextVariables(tree(MY_USER_RECORD))).toEqual(['SneatUserID']);
    expect(usedContextVariables(tree(MY_PROJECTS))).toEqual([
      'SneatUserPersonalSpaceID',
    ]);
  });

  // my-data-project#ac:unsafe-or-missing-value-refused (second case)
  it('refuses a query that uses the personal space of an account without one', () => {
    const variables = contextVariablesOf(signedIn({ fam1: space('family') }));
    expect(missingContextVariableReason(tree(MY_PROJECTS), variables)).toBe(
      'SneatUserPersonalSpaceID: your account has no personal space',
    );
    expect(
      missingContextVariableReason(tree(MY_USER_RECORD), variables),
    ).toBeUndefined();
  });
});

describe('resolveTugQL with the web app context variables', () => {
  const resolve = (
    source: string,
    bindings: { name: string; set: boolean; value?: unknown }[] = [],
  ) =>
    resolveTugQL(parseTugQL(source).document, {
      authorizedSchemas: [],
      relationships: [],
      pinnedImports: [],
      schemaless: true,
      bindings,
      contextVariables: { SneatUserID: 'u1', SneatUserPersonalSpaceID: 'p9' },
    });

  // my-data-project#ac:personal-space-substituted
  it('substitutes the personal space into the collection path', () => {
    const variables = contextVariablesOf(
      signedIn({ fam1: space('family'), p9: space('personal') }),
    );
    const result = resolveTugQL(parseTugQL(MY_PROJECTS).document, {
      authorizedSchemas: [],
      relationships: [],
      pinnedImports: [],
      schemaless: true,
      contextVariables: variables.values as Record<string, string>,
    });
    expect(result.diagnostics).toEqual([]);
    expect(result.resolved?.query.from).toMatchObject({
      schema: 'spaces/p9/ext/datatug',
      name: 'projects',
    });
    expect(result.resolved?.query.orderBy?.[0]).toMatchObject({
      field: { field: 'title' },
    });
  });

  // my-data-project#ac:unsafe-or-missing-value-refused (first case)
  it.each(['a/b', '..'])('refuses projectId %s as a path segment', (value) => {
    const result = resolve(QUERIES_OF_A_PROJECT, [
      { name: 'projectId', set: true, value },
    ]);
    expect(result.resolved).toBeUndefined();
    expect(result.diagnostics[0]?.message).toMatch(
      /^projectId must be a single path segment/u,
    );
  });
});

describe('reserved parameter names', () => {
  const definition = (
    text: string,
    parameters?: IQueryDef['parameters'],
  ): IQueryDef => ({
    id: 'q',
    request: { queryType: QueryType.TugQL, text } as ITextQueryRequest,
    ...(parameters ? { parameters } : {}),
  });

  // my-data-project#ac:reserved-names
  it('fails a query that declares SneatUserID as a TugQL parameter', () => {
    const query = definition(
      'parameters (\n  @SneatUserID string required\n)\nfrom users\nwhere __key__ = @SneatUserID\n',
    );
    expect(() => assertNoReservedParameters(query)).toThrow(
      ReservedParameterError,
    );
    expect(() => assertNoReservedParameters(query)).toThrow(
      /SneatUserID is a reserved name/u,
    );
    expect(() => toProjectQueryWire(query, 'q')).toThrow(
      /SneatUserID is a reserved name/u,
    );
  });

  it('fails a query whose DataTug parameter list uses a reserved name', () => {
    const query = definition('from users\n', [
      { id: 'SneatUserPersonalSpaceID', type: 'string' } as never,
    ]);
    expect(() => toProjectQueryWire(query, 'q')).toThrow(
      /SneatUserPersonalSpaceID is a reserved name/u,
    );
  });

  it('accepts a query that only uses the context variables', () => {
    expect(() =>
      assertNoReservedParameters(definition(MY_USER_RECORD)),
    ).not.toThrow();
  });
});
